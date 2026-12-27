package web

// /api/v1/feedback: the Feedback button. GET says whether it shows (FEEDBACK_URL and
// FEEDBACK_KEY set); POST sends what a signed-in person wrote, with up to three
// screenshots, through gokit's feedback.Handler to the todo app, where it becomes a
// task in the key owner's Feedback list. The key never reaches the browser. A session
// (the cookie, or the phone's bearer session) is a person; an API token (bn_…) is not.
// The Strict session cookie is the CSRF guard, as for every other POST.

import (
	"context"
	"net/http"
	"strings"

	"github.com/sxntixgo/gokit/feedback"
)

type senderKey struct{}

// feedbackHandler is built once, on first use (Getenv is set after New), so its
// per-person hourly cap holds across requests.
func (s *Server) feedbackHandler() http.Handler {
	s.feedbackOnce.Do(func() {
		s.feedback = feedback.Handler(feedback.Config{
			URL: strings.TrimSpace(s.Getenv("FEEDBACK_URL")), Key: strings.TrimSpace(s.Getenv("FEEDBACK_KEY")), App: "news",
			Who: func(r *http.Request) (string, bool) {
				who, _ := r.Context().Value(senderKey{}).(string)
				return who, who != ""
			},
		})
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
