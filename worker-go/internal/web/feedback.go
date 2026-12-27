package web

// /api/v1/feedback: the Feedback button. GET says whether it shows; POST sends what a signed-in
// person wrote, with up to three screenshots, through gokit's feedback.Handler to the todo app,
// where it becomes a task in the key owner's Feedback list. The key never reaches the browser.
// A session (the cookie, or the phone's bearer session) is a person; an API token (bn_…) is not.
// The Strict session cookie is the CSRF guard, as for every other POST.
//
// /api/v1/settings/feedback (admins): the todo app's address, the key and an On/Off switch, kept
// in feedback_settings with the key sealed by FLASK_SECRET_KEY. FEEDBACK_URL and FEEDBACK_KEY are
// only the start. Off is enforced here, not only by hiding the button.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/sxntixgo/gokit/feedback"
	"github.com/sxntixgo/gokit/feedback/sqlfeedback"
	"github.com/sxntixgo/gokit/session/sqlstore"
	"github.com/sxntixgo/gokit/ssoconfig"
)

const noFeedbackKeyReason = "Saving feedback settings in the app needs FLASK_SECRET_KEY set to a random value of at least 32 characters (openssl rand -base64 48). Until then, feedback can only come from FEEDBACK_URL and FEEDBACK_KEY."

type senderKey struct{}

// newFeedbackStore is the settings table, or nil when the key can't be sealed.
func newFeedbackStore(db *sql.DB, secret string) *sqlfeedback.Store {
	sealer, err := ssoconfig.NewSealer([]byte(secret))
	if err != nil {
		return nil
	}
	return sqlfeedback.New(db, sqlstore.Postgres, "feedback_settings", sealer)
}

// feedbackHandler is built once, on first use (Getenv is set after New), so its per-person hourly
// cap holds across requests; it also loads the saved settings.
func (s *Server) feedbackHandler() http.Handler {
	s.feedbackOnce.Do(func() {
		env := feedback.Settings{URL: s.Getenv("FEEDBACK_URL"), Key: s.Getenv("FEEDBACK_KEY"), List: s.Getenv("FEEDBACK_LIST")}
		cfg := feedback.Config{
			URL: strings.TrimSpace(env.URL), Key: strings.TrimSpace(env.Key), App: "news",
			Who: func(r *http.Request) (string, bool) {
				who, _ := r.Context().Value(senderKey{}).(string)
				return who, who != ""
			},
		}
		switch {
		case s.fbStore == nil:
			s.fbUnavailable = noFeedbackKeyReason
		default:
			mgr, err := feedback.NewManager(context.Background(), feedback.ManagerConfig{Store: s.fbStore, Env: env, Audit: s.auditSink})
			if err != nil {
				s.Log.Error("feedback settings could not be loaded; feedback is off", "err", err)
				s.fbUnavailable = "The saved feedback settings could not be read (is the database migrated?). Check the server log."
				cfg.URL, cfg.Key = "", "" // don't fall back to the environment over what an admin may have switched off
				break
			}
			s.fbMgr = mgr
			cfg.Settings = mgr.Current
		}
		s.feedback = feedback.Handler(cfg)
	})
	return s.feedback
}

func (s *Server) sendFeedback(c *ctx) {
	r := c.r
	if who := c.feedbackSender(); who != "" {
		r = r.WithContext(context.WithValue(r.Context(), senderKey{}, who))
	}
	s.feedbackHandler().ServeHTTP(c.w, r)
}

// feedbackSettingsDoc is GET /settings/feedback: the View (never the key) plus whether it can save.
type feedbackSettingsDoc struct {
	feedback.View
	Available         bool   `json:"available"`
	UnavailableReason string `json:"unavailable_reason"`
}

func (s *Server) feedbackSettingsDoc() feedbackSettingsDoc {
	s.feedbackHandler()
	if s.fbMgr == nil {
		return feedbackSettingsDoc{View: feedback.View{Source: feedback.SourceOff}, UnavailableReason: s.fbUnavailable}
	}
	return feedbackSettingsDoc{View: s.fbMgr.View(), Available: true}
}

func (s *Server) feedbackSettingsGet(c *ctx) { c.json(s.feedbackSettingsDoc()) }

func (s *Server) feedbackSettingsSave(c *ctx) {
	doc := s.feedbackSettingsDoc()
	if !doc.Available {
		c.error(doc.UnavailableReason, 409)
		return
	}
	var patch feedback.Patch
	dec := json.NewDecoder(http.MaxBytesReader(c.w, c.r.Body, 16<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&patch); err != nil {
		c.error("Send the settings as a JSON object.", 400)
		return
	}
	_, err := s.fbMgr.Update(c.Context(), strconv.FormatInt(c.userID, 10), patch)
	var bad *feedback.ValidationError
	switch {
	case errors.As(err, &bad):
		c.error(bad.Msg, 400)
	case err != nil:
		s.Log.Error("feedback settings save failed", "err", err)
		c.error("Saving the feedback settings failed.", 500)
	default:
		c.json(s.feedbackSettingsDoc())
	}
}

// feedbackSender is "username <email>" (the e-mail once SSO verified one) for the active
// account of this session, or "" when nobody is signed in or the call carries an API token.
func (c *ctx) feedbackSender() string {
	if _, token, _ := strings.Cut(c.r.Header.Get("Authorization"), " "); strings.HasPrefix(strings.TrimSpace(token), tokenPrefix) {
		return ""
	}
	uid := c.currentUserID()
	if uid == 0 {
		return ""
	}
	var name, email string
	if err := c.s.DB.QueryRow(c.Context(), "SELECT username, email FROM users WHERE id = $1", uid).Scan(&name, &email); err != nil {
		return ""
	}
	return senderName(name, email)
}

func senderName(username, email string) string {
	if email == "" {
		return username
	}
	return username + " <" + email + ">"
}
