package web

import (
	"context"
	"strings"
	"time"

	"github.com/sxntixgo/gokit/session"
	"github.com/sxntixgo/news/worker-go/internal/jobqueue"
)

// GET /me
func (s *Server) me(c *ctx) {
	ctx := c.Context()
	u := s.userByID(ctx, s.DB, c.userID)
	sess, _ := session.FromContext(ctx)
	c.json(map[string]any{
		"id": u.ID, "username": u.Username, "role": u.Role, "must_change_password": u.MustChangePassword,
		"can_change_password": u.PasswordHash != "" && string(sess.Data) != ssoSession,
		"declickbait":         s.declickbait(ctx),
		"content_filter_mode": s.contentFilterMode(ctx),
	})
}

// POST /me/password
func (s *Server) changePassword(c *ctx) {
	ctx := c.Context()
	u := s.userByID(ctx, s.DB, c.userID)
	b := c.body()
	current, next, confirm := str(b, "current"), str(b, "new"), str(b, "confirm")
	if !u.MustChangePassword && (u.PasswordHash == "" || !verifyPassword(u.PasswordHash, current)) {
		c.error("Current password is wrong.", 400)
		return
	}
	if p := passwordProblem(next, &confirm); p != "" {
		c.error(p, 400)
		return
	}
	_, err := s.DB.Exec(ctx, "UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2",
		hashPassword(next), c.userID)
	must(err)
	// A password change is a privilege change: rotate this session's token so
	// the pre-change one dies, then drop every other session of the account.
	// The old stateless cookie signed nothing out anywhere; keeping the current
	// session alive (DeleteUserExcept) means no forced re-login here. A request
	// authenticated by API token has no session to rotate — its tokens are
	// managed on /me/tokens and stay untouched.
	if _, ok := session.FromContext(ctx); ok { // a browser session; API-token callers have none to rotate
		_, rotated, err := s.sessions.Rotate(ctx, c.w, c.r)
		must(err)
		if _, err := s.sessStore.DeleteUserExcept(ctx, userIDString(c.userID), rotated.ID); err != nil {
			must(err)
		}
	}
	c.json(map[string]any{"ok": true})
}

// GET /me/tokens
func (s *Server) listTokens(c *ctx) {
	rows, err := s.DB.Query(c.Context(), `SELECT id, name, created_at, last_used_at FROM api_tokens
		WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`, c.userID)
	must(err)
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var name string
		var created, used *time.Time
		must(rows.Scan(&id, &name, &created, &used))
		out = append(out, map[string]any{"id": id, "name": name, "created_at": iso(created), "last_used_at": iso(used)})
	}
	must(rows.Err())
	c.json(map[string]any{"tokens": out})
}

// POST /me/tokens
func (s *Server) createToken(c *ctx) {
	name := strings.TrimSpace(str(c.body(), "name"))
	if name == "" {
		c.error("Give the device a name.", 400)
		return
	}
	token := issueToken(c.Context(), s.DB, c.userID, name)
	s.Log.Info("Issued API token", "name", name, "user", c.userID)
	c.json(map[string]any{"token": token, "name": truncRunes(name, 60)})
}

// POST /me/tokens/{id}/revoke — someone else's token is 404, not 403.
func (s *Server) revokeToken(c *ctx) {
	tag, err := s.DB.Exec(c.Context(), `UPDATE api_tokens SET revoked_at = now()
		WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`, c.intParam("id"), c.userID)
	must(err)
	if tag.RowsAffected() == 0 {
		c.error("No such device.", 404)
		return
	}
	c.json(map[string]any{"ok": true})
}

func (s *Server) stances(ctx context.Context, uid int64) map[string]string {
	rows, err := s.DB.Query(ctx, "SELECT topic, stance FROM user_topic_prefs WHERE user_id = $1", uid)
	must(err)
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var t, st string
		must(rows.Scan(&t, &st))
		out[t] = st
	}
	must(rows.Err())
	return out
}

// GET /me/preferences
func (s *Server) getPreferences(c *ctx) {
	ctx := c.Context()
	var profile *string
	var updated *time.Time
	err := s.DB.QueryRow(ctx, "SELECT profile_text, updated_at FROM preferences WHERE user_id = $1", c.userID).
		Scan(&profile, &updated)
	if err != nil {
		profile, updated = nil, nil
	}
	var liked, disliked int64
	must(s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE value = 1), count(*) FILTER (WHERE value = -1)
		FROM votes WHERE user_id = $1`, c.userID).Scan(&liked, &disliked))
	text := ""
	if profile != nil {
		text = *profile
	}
	var profileOut any = text
	if err == nil && profile == nil {
		profileOut = nil // a row with NULL text: Python passes the None through
	}
	c.json(map[string]any{"profile_text": profileOut, "updated_at": iso(updated),
		"liked": liked, "disliked": disliked, "stances": s.stances(ctx, c.userID)})
}

// POST /me/preferences
func (s *Server) savePreferences(c *ctx) {
	text := strings.TrimSpace(str(c.body(), "profile_text"))
	_, err := s.DB.Exec(c.Context(), `INSERT INTO preferences (user_id, profile_text, updated_at) VALUES ($1, $2, now())
		ON CONFLICT (user_id) DO UPDATE SET profile_text = EXCLUDED.profile_text, updated_at = EXCLUDED.updated_at`,
		c.userID, text)
	must(err)
	c.json(map[string]any{"profile_text": text})
}

// POST /me/preferences/regenerate — this reader's profile only, run by the worker.
func (s *Server) regeneratePreferences(c *ctx) {
	s.request(c.Context(), jobqueue.Request{Kind: jobqueue.RegenPrefs, UserID: int(c.userID)})
	c.json(map[string]any{"started": true})
}

// request hands work to the worker (internal/jobqueue). Fire and forget, like the Flask thread:
// a failure is logged, the caller still hears "started".
func (s *Server) request(ctx context.Context, r jobqueue.Request) {
	if err := jobqueue.Send(ctx, s.DB, r); err != nil {
		s.Log.Error("job request failed", "kind", r.Kind, "err", err)
	}
}
