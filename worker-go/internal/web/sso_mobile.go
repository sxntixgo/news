package web

// Phone-app single sign-on. The browser leg is oidc.go's ordinary authorization
// code flow; what changes for a phone is the handoff at its end: instead of a
// session cookie (which a native app has no jar for), the callback issues a
// one-time code and redirects to the app's custom scheme, and the app trades
// that code — plus the PKCE verifier it chose before opening the browser — for
// a session token at /api/v1/auth/sso/exchange. Intercepting the redirect thus
// redeems nothing without also knowing the verifier: sso_codes stores only
// sha256(code) (migration c8e5a2d94f17), and redemption re-hashes the verifier
// against the challenge sealed into the flow cookie. The redirect target is a
// fixed constant — never built from anything the request supplied.

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sxntixgo/gokit/accounts"
	gokitoidc "github.com/sxntixgo/gokit/oidc"
)

const (
	// ssoAppRedirect is the phone app's registered redirect URI. Hard-coded on
	// purpose: an attacker who can reach the callback at all must not be able to
	// aim the browser — with a fresh one-time code in its query — anywhere else.
	ssoAppRedirect = "betternews://auth"
	// ssoCodeTTL is how long an unredeemed code survives. It only ever travels
	// through the browser's URL bar for a redirect hop.
	ssoCodeTTL = 2 * time.Minute
)

// ── the phone flow cookie ──────────────────────────────────────────────────────

// sealedMobileFlow is gokit's Flow plus what makes this attempt a phone sign-in:
// the client kind and the app's PKCE challenge. The web flow keeps gokit's own
// SealFlow format untouched; this parallel format under the same cookie name is
// opened first at the callback, and anything it rejects falls back to the web
// seal — so neither flow can forge the other (the sealed client must say
// "mobile"), and no unexported gokit internals are depended on.
type sealedMobileFlow struct {
	gokitoidc.Flow
	Client    string `json:"client"`
	Challenge string `json:"challenge"` // sha256(verifier), base64url — what the app hashed
}

// mobileFlowSign signs a sealed body under the flow key with its own context
// string, so a web-sealed cookie can never verify here even by construction.
func mobileFlowSign(key []byte, body string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte("news-sso-mobile-flow|" + body))
	return mac.Sum(nil)
}

func sealMobileFlow(key []byte, f gokitoidc.Flow, challenge string) (string, error) {
	data, err := json.Marshal(sealedMobileFlow{Flow: f, Client: "mobile", Challenge: challenge})
	if err != nil {
		return "", err
	}
	body := base64.RawURLEncoding.EncodeToString(data)
	return body + "." + base64.RawURLEncoding.EncodeToString(mobileFlowSign(key, body)), nil
}

func openMobileFlow(key []byte, v string) (sealedMobileFlow, error) {
	var mf sealedMobileFlow
	parts := strings.Split(v, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return mf, errors.New("sso: cookie is not a sealed flow")
	}
	data, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return mf, err
	}
	mac, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return mf, err
	}
	if !hmac.Equal(mac, mobileFlowSign(key, parts[0])) {
		return mf, errors.New("sso: authentication tag does not match")
	}
	if err := json.Unmarshal(data, &mf); err != nil {
		return mf, err
	}
	if mf.Client != "mobile" || mf.State == "" || mf.Verifier == "" || !validPKCEChallenge(mf.Challenge) {
		return sealedMobileFlow{}, errors.New("sso: not a sealed phone flow")
	}
	if time.Since(mf.Created) > flowMaxAge {
		return sealedMobileFlow{}, errors.New("sso: flow is too old")
	}
	return mf, nil
}

// validPKCEChallenge accepts exactly what gokit's PKCEChallenge produces: 32
// bytes as canonical unpadded base64url — 43 characters. S256 only.
func validPKCEChallenge(v string) bool {
	b, err := base64.RawURLEncoding.DecodeString(v)
	if err != nil || len(b) != 32 {
		return false
	}
	return base64.RawURLEncoding.EncodeToString(b) == v
}

// ── the callback's phone half ──────────────────────────────────────────────────

// ssoRefused ends a failed SSO attempt: the ordinary login page for browser
// flows, and for phone flows a redirect to the app with the short reason code —
// the browser tab exists only to carry the handoff, and the app is waiting on it.
func (s *Server) ssoRefused(c *ctx, mobile bool, reason, msg string, status int) {
	if !mobile {
		s.ssoFail(c, msg, status)
		return
	}
	http.Redirect(c.w, c.r, ssoAppRedirect+"?"+url.Values{"error": []string{reason}}.Encode(), http.StatusFound)
}

// issueSSOCode ends a phone sign-in that the provider vouched for: one random
// code, only its hash stored (bound to the app's challenge and the account),
// and the browser redirected back to the app with it in hand.
func (s *Server) issueSSOCode(c *ctx, u *user, challenge string) {
	var buf [32]byte
	if _, err := rand.Read(buf[:]); err != nil {
		s.Log.Warn("phone SSO code generation failed", "err", err)
		s.ssoRefused(c, true, "sso_code", "Single sign-on failed. Try again.", 502)
		return
	}
	code := b64.EncodeToString(buf[:])
	ctx := c.Context()
	if _, err := s.DB.Exec(ctx,
		`INSERT INTO sso_codes (code_hash, user_id, challenge, expires_at) VALUES ($1, $2, $3, $4)`,
		codeHash(code), u.ID, challenge, time.Now().Add(ssoCodeTTL)); err != nil {
		s.Log.Warn("phone SSO code storage failed", "err", err)
		s.ssoRefused(c, true, "sso_code", "Single sign-on failed. Try again.", 502)
		return
	}
	s.Log.Info("SSO sign-in (phone): one-time code issued", "username", u.Username)
	http.Redirect(c.w, c.r, ssoAppRedirect+"?"+url.Values{"code": []string{code}}.Encode(), http.StatusFound)
}

func codeHash(code string) []byte {
	h := sha256.Sum256([]byte(code))
	return h[:]
}

// ── POST /api/v1/auth/sso/exchange ─────────────────────────────────────────────

// apiSSOExchange is the app's half: prove you are the device that started the
// browser flow. The code must exist, be unexpired and unused — and it is spent
// on first presentation either way, so a rejected redemption cannot be retried
// with a guessed verifier. Then the verifier must hash to the challenge the
// flow sealed. Only then does a session (and its token) start, exactly as the
// mobile password login starts one. Like that login, this route is guarded by
// the per-username lockout's cousins: failures are audited and codes die young;
// there is no other rate limiter in this app to bolt it onto.
func (s *Server) apiSSOExchange(c *ctx) {
	b := c.body()
	code, verifier := str(b, "code"), str(b, "code_verifier")
	fail := func(u *user) {
		login, uid := "", ""
		if u != nil {
			login, uid = u.Username, userIDString(u.ID)
		}
		s.auditSignInFailed(c, login, uid, "sso_exchange")
		c.error("invalid_code", 400)
	}
	if code == "" || verifier == "" {
		fail(nil)
		return
	}
	ctx := c.Context()
	hash := codeHash(code)
	var (
		uid       int64
		challenge string
		expires   time.Time
	)
	// One statement claims the code: of two concurrent redemptions only one gets
	// the row back, and the code is spent whether or not what follows verifies.
	err := s.DB.QueryRow(ctx,
		"DELETE FROM sso_codes WHERE code_hash = $1 RETURNING user_id, challenge, expires_at", hash).
		Scan(&uid, &challenge, &expires)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		must(err)
	}
	if err != nil || time.Now().After(expires) || !gokitoidc.SameState(gokitoidc.PKCEChallenge(verifier), challenge) {
		fail(nil) // no user attributed: the code carried nothing this request proved
		return
	}
	u := s.userByID(ctx, s.DB, uid)
	if u == nil || accounts.MaySignIn(u.Status) != nil { // account deleted or turned off between callback and exchange
		s.auditSignInFailed(c, "", userIDString(uid), "sso_no_account")
		c.error("invalid_code", 400)
		return
	}
	s.startMobileSession(c, u, "oidc", str(b, "device"))
}

// deleteExpiredSSOCodes prunes codes that were issued but never redeemed; the
// hourly sweep in StartMaintenance calls it alongside the session and audit sweeps.
func deleteExpiredSSOCodes(ctx context.Context, pool *pgxpool.Pool) (int64, error) {
	tag, err := pool.Exec(ctx, "DELETE FROM sso_codes WHERE expires_at < $1", time.Now())
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
