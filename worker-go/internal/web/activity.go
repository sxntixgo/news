package web

// Settings, Activity (/api/v1/admin/activity): the audit trail for admins —
// sign-ins, session changes and every change made through the API, newest
// first. The reading and paging are gokit's audit.ListHandler. Like Users, it
// takes a signed-in admin: an API token can't read it.

import (
	"context"
	"strconv"

	"github.com/sxntixgo/gokit/audit"
)

func (s *Server) activity(c *ctx) {
	if c.currentUserID() == 0 {
		c.error("Sign in to read the activity; an API token can't.", 403)
		return
	}
	audit.ListHandler(s.auditStore, s.userNames).ServeHTTP(c.w, c.r)
}

// userNames gives the page's people their username. A failed lookup only
// leaves the names out.
func (s *Server) userNames(ctx context.Context, ids []string) map[string]string {
	out := map[string]string{}
	var nums []int64
	for _, id := range ids {
		if n, err := strconv.ParseInt(id, 10, 64); err == nil {
			nums = append(nums, n)
		}
	}
	if len(nums) == 0 {
		return out
	}
	rows, err := s.DB.Query(ctx, `SELECT id, username FROM users WHERE id = ANY($1)`, nums)
	if err != nil {
		s.Log.Warn("activity: naming users failed", "err", err)
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var name string
		if rows.Scan(&id, &name) == nil {
			out[strconv.FormatInt(id, 10)] = name
		}
	}
	return out
}
