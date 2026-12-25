package web

// User administration, ranking insights and the Ollama call log (api/admin.py), admin-only.
// The guard rails: the last admin cannot be demoted or deleted, and nobody deletes themselves.

import (
	"context"
	"encoding/json"
	"math"
	"strconv"
	"time"
)

func (s *Server) adminRoutes(a func(string, string, int, func(*ctx))) {
	a(get, "/admin/users", admin, s.usersList)
	a(post, "/admin/users/{id}/role", admin, s.setRole)
	a(post, "/admin/users/{id}/delete", admin, s.deleteUser)
	a(post, "/admin/users/{id}/reset-password", admin, s.resetPassword)
	a(get, "/insights", admin, s.insights)
	a(post, "/insights/threshold", admin, s.applyThreshold)
	a(get, "/ollama-log", admin, s.ollamaLog)
	a(post, "/ollama-log/toggle", admin, s.ollamaLogToggle)
	a(post, "/ollama-log/clear", admin, s.ollamaLogClear)
	a(get, "/settings/sso", admin, s.ssoSettingsGet)
	a(post, "/settings/sso", admin, s.ssoSettingsSave)
	a(post, "/settings/sso/test", admin, s.ssoSettingsTest)
}

// ── users ──────────────────────────────────────────────────────────────────────

func (s *Server) usersList(c *ctx) {
	ctx := c.Context()
	rows, err := s.DB.Query(ctx, `SELECT u.id, u.username, u.role, u.must_change_password, u.created_at, u.last_login_at,
		(SELECT COUNT(*) FROM votes v WHERE v.user_id = u.id),
		(SELECT COUNT(*) FROM user_article_state s WHERE s.user_id = u.id AND s.read_at IS NOT NULL)
		FROM users u ORDER BY u.id`)
	must(err)
	defer rows.Close()
	users := []map[string]any{}
	for rows.Next() {
		var id, votes, reads int64
		var name, role string
		var must_ bool
		var created, login *time.Time
		must(rows.Scan(&id, &name, &role, &must_, &created, &login, &votes, &reads))
		users = append(users, map[string]any{"id": id, "username": name, "role": role, "must_change_password": must_,
			"created_at": iso(created), "last_login_at": iso(login), "votes": votes, "read_count": reads})
	}
	must(rows.Err())
	// "me" is the session's user (auth.current_user_id), null for a bearer-only caller.
	var me any
	if id := c.currentUserID(); id != 0 {
		me = id
	}
	c.json(map[string]any{"users": users, "me": me})
}

func (s *Server) countAdmins(ctx context.Context, q querier) int64 {
	var n int64
	must(q.QueryRow(ctx, "SELECT count(*) FROM users WHERE role = 'admin'").Scan(&n))
	return n
}

func (s *Server) setRole(c *ctx) {
	ctx := c.Context()
	role := str(c.body(), "role")
	if role != "user" && role != "admin" {
		c.error("role must be 'user' or 'admin'.", 400)
		return
	}
	id := c.intParam("id")
	target := s.userByID(ctx, s.DB, id)
	if target == nil {
		c.error("No such user.", 404)
		return
	}
	tx, err := s.DB.Begin(ctx)
	must(err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
	must(err)
	if role == "user" && target.Role == "admin" && s.countAdmins(ctx, tx) <= 1 {
		c.error("That is the last admin — promote someone else first.", 409)
		return
	}
	_, err = tx.Exec(ctx, "UPDATE users SET role = $1 WHERE id = $2", role, id)
	must(err)
	must(tx.Commit(ctx))
	s.usersList(c)
}

func (s *Server) deleteUser(c *ctx) {
	ctx := c.Context()
	id := c.intParam("id")
	target := s.userByID(ctx, s.DB, id)
	if target == nil {
		c.error("No such user.", 404)
		return
	}
	tx, err := s.DB.Begin(ctx)
	must(err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
	must(err)
	if target.Role == "admin" && s.countAdmins(ctx, tx) <= 1 {
		c.error("That is the last admin — promote someone else first.", 409)
		return
	}
	if id == c.currentUserID() {
		c.error("You cannot delete your own account.", 409)
		return
	}
	_, err = tx.Exec(ctx, "DELETE FROM users WHERE id = $1", id)
	must(err)
	must(tx.Commit(ctx))
	s.Log.Info("Admin deleted user", "id", id, "username", target.Username)
	s.usersList(c)
}

const passwordAlphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

func (s *Server) resetPassword(c *ctx) {
	ctx := c.Context()
	id := c.intParam("id")
	target := s.userByID(ctx, s.DB, id)
	if target == nil {
		c.error("No such user.", 404)
		return
	}
	temp := ""
	if v, ok := c.body()["password"]; ok && truthy(v) {
		temp = strip(pyStrAny(v))
	}
	if temp == "" {
		temp = randomString(14, passwordAlphabet)
	}
	if p := passwordProblem(temp, nil); p != "" {
		c.error(p, 400)
		return
	}
	_, err := s.DB.Exec(ctx, "UPDATE users SET password_hash = $1, must_change_password = true WHERE id = $2",
		hashPassword(temp), id)
	must(err)
	s.Log.Info("Admin reset password", "id", id)
	c.json(map[string]any{"username": target.Username, "password": temp})
}

// ── insights ───────────────────────────────────────────────────────────────────

const buckets = 20

func pyRound(x float64) int64 { return int64(math.RoundToEven(x)) }

func (s *Server) scoreThreshold() float64 {
	if s.Cfg != nil {
		return s.Cfg.ScoreThreshold
	}
	return 0.35
}

func (s *Server) insights(c *ctx) {
	ctx := c.Context()
	def := s.scoreThreshold()
	threshold := def
	if raw := s.setting(ctx, "score_threshold", strconv.FormatFloat(def, 'g', -1, 64)); raw != "" {
		if f, ok := pyFloat(raw); ok {
			threshold = f
		} else {
			panic("invalid score_threshold setting") // float() raises in Python too
		}
	}
	var previous any
	if f, ok := pyFloat(s.setting(ctx, "score_threshold_previous", "")); ok {
		previous = f
	}

	// histogram
	counts := map[int64]int64{}
	rows, err := s.DB.Query(ctx, `SELECT width_bucket(score, 0, 1, $1) AS bucket, COUNT(*) FROM articles
		WHERE score IS NOT NULL GROUP BY bucket ORDER BY bucket`, buckets)
	must(err)
	for rows.Next() {
		var b, n int64
		must(rows.Scan(&b, &n))
		counts[b] = n
	}
	rows.Close()
	must(rows.Err())
	hist := []map[string]any{}
	for b := int64(1); b <= buckets; b++ {
		lo := float64(b-1) / buckets
		n := counts[b]
		if b == buckets {
			n += counts[buckets+1]
		}
		hist = append(hist, map[string]any{"lo": lo, "hi": lo + 1.0/buckets, "n": n})
	}

	// agreement
	var likes, dislikes, likesOK, dislikesOK int64
	must(s.DB.QueryRow(ctx, `SELECT COUNT(*) FILTER (WHERE v.value = 1), COUNT(*) FILTER (WHERE v.value = -1),
		COUNT(*) FILTER (WHERE v.value = 1 AND a.score >= $1), COUNT(*) FILTER (WHERE v.value = -1 AND a.score < $1)
		FROM votes v JOIN articles a ON a.id = v.article_id WHERE a.score IS NOT NULL`, threshold).
		Scan(&likes, &dislikes, &likesOK, &dislikesOK))
	total, ok := likes+dislikes, likesOK+dislikesOK
	var rate any
	if total > 0 {
		rate = pyRound(100 * float64(ok) / float64(total))
	}
	agreement := map[string]any{"votes": total, "agreed": ok, "rate": rate, "likes": likes, "dislikes": dislikes,
		"likes_ok": likesOK, "dislikes_ok": dislikesOK}

	// suggestion: sweep 0 → 1 in steps of 0.05
	rows, err = s.DB.Query(ctx, "SELECT v.value, a.score FROM votes v JOIN articles a ON a.id = v.article_id WHERE a.score IS NOT NULL")
	must(err)
	type vs struct {
		v     int64
		score float64
	}
	var votes []vs
	for rows.Next() {
		var x vs
		must(rows.Scan(&x.v, &x.score))
		votes = append(votes, x)
	}
	rows.Close()
	must(rows.Err())
	var suggestion any
	if len(votes) > 0 {
		best, bestRate := 0.0, -1.0
		for step := 0; step <= 100; step += 5 {
			t := float64(step) / 100
			n := 0
			for _, x := range votes {
				if (x.v == 1 && x.score >= t) || (x.v == -1 && x.score < t) {
					n++
				}
			}
			if r := float64(n) / float64(len(votes)); r > bestRate {
				best, bestRate = t, r
			}
		}
		suggestion = map[string]any{"threshold": best, "rate": pyRound(100 * bestRate), "votes": len(votes)}
	}

	perFeed := s.rowsAsMaps(ctx, `SELECT COALESCE(f.title, f.url) AS feed, COUNT(*) FILTER (WHERE v.value = 1) AS likes,
		COUNT(*) FILTER (WHERE v.value = -1) AS dislikes, COUNT(a.id) AS articles
		FROM feeds f LEFT JOIN articles a ON a.feed_id = f.id LEFT JOIN votes v ON v.article_id = a.id
		GROUP BY f.id, f.title, f.url ORDER BY COALESCE(f.title, f.url)`)
	perTopic := s.rowsAsMaps(ctx, `SELECT t.topic, COUNT(*) FILTER (WHERE v.value = 1) AS likes,
		COUNT(*) FILTER (WHERE v.value = -1) AS dislikes
		FROM articles a CROSS JOIN LATERAL unnest(a.topics) AS t(topic) JOIN votes v ON v.article_id = a.id
		GROUP BY t.topic HAVING COUNT(*) > 0 ORDER BY COUNT(*) DESC LIMIT 15`)

	runs := []map[string]any{}
	rows, err = s.DB.Query(ctx, `SELECT started_at, finished_at, scored_n, summarized_n, errors_n, skipped,
		EXTRACT(EPOCH FROM (finished_at - started_at))::float8 FROM pipeline_runs ORDER BY started_at DESC LIMIT 20`)
	must(err)
	for rows.Next() {
		var st, fin *time.Time
		var scored, summarized, errs *int64
		var skipped *bool
		var secs *float64
		must(rows.Scan(&st, &fin, &scored, &summarized, &errs, &skipped, &secs))
		runs = append(runs, map[string]any{"started_at": iso(st), "finished_at": iso(fin), "scored_n": ptr(scored),
			"summarized_n": ptr(summarized), "errors_n": ptr(errs), "skipped": ptr(skipped), "seconds": ptr(secs)})
	}
	rows.Close()
	must(rows.Err())

	var llmErr any
	if e := s.lastLLMError(ctx); e != nil {
		llmErr = e
	}
	c.json(map[string]any{
		"threshold": threshold, "threshold_default": def, "threshold_previous": previous,
		"histogram": hist, "agreement": agreement, "suggestion": suggestion,
		"per_feed": perFeed, "per_topic": perTopic, "pipeline": s.pipelineCounts(ctx).asMap(),
		"runs": runs, "llm_error": llmErr,
	})
}

// rowsAsMaps returns each row as a column-name map (ints and text only, as these queries hold).
func (s *Server) rowsAsMaps(ctx context.Context, sql string, args ...any) []map[string]any {
	rows, err := s.DB.Query(ctx, sql, args...)
	must(err)
	defer rows.Close()
	out := []map[string]any{}
	fields := rows.FieldDescriptions()
	for rows.Next() {
		vals, err := rows.Values()
		must(err)
		m := map[string]any{}
		for i, f := range fields {
			m[f.Name] = vals[i]
		}
		out = append(out, m)
	}
	must(rows.Err())
	return out
}

func (s *Server) applyThreshold(c *ctx) {
	ctx := c.Context()
	value, ok := pyFloat(c.body()["threshold"])
	if !ok {
		c.error("threshold must be a number.", 400)
		return
	}
	if !(value >= 0 && value <= 1) {
		c.error("threshold must be between 0 and 1.", 400)
		return
	}
	stored := pyFloatRepr(value)
	if prev := s.setting(ctx, "score_threshold", ""); prev != "" && prev != stored {
		must(s.setSetting(ctx, s.DB, "score_threshold_previous", prev))
	}
	must(s.setSetting(ctx, s.DB, "score_threshold", stored))
	c.json(map[string]any{"threshold": value})
}

// ── Ollama call log ────────────────────────────────────────────────────────────

const callLogKeep = 200

func (s *Server) ollamaLog(c *ctx) {
	ctx := c.Context()
	onlyFailed := c.arg("failed") == "1"
	var total, failed *int64
	var newest *time.Time
	must(s.DB.QueryRow(ctx, "SELECT COUNT(*), COUNT(*) FILTER (WHERE NOT ok), MAX(at) FROM ollama_calls").Scan(&total, &failed, &newest))
	q := `SELECT id, at, action, model, endpoint, ok, status_code, duration_ms, request_preview, response_preview, error
		FROM ollama_calls`
	if onlyFailed {
		q += " WHERE ok IS FALSE"
	}
	rows, err := s.DB.Query(ctx, q+" ORDER BY at DESC LIMIT 40")
	must(err)
	calls := []map[string]any{}
	for rows.Next() {
		var id int64
		var at *time.Time
		var action, model, endpoint, req, resp, errText *string
		var okv *bool
		var status, dur *int64
		must(rows.Scan(&id, &at, &action, &model, &endpoint, &okv, &status, &dur, &req, &resp, &errText))
		calls = append(calls, map[string]any{"id": id, "at": iso(at), "action": ptr(action), "model": ptr(model),
			"endpoint": ptr(endpoint), "ok": okv != nil && *okv, "status_code": ptr(status), "duration_ms": ptr(dur),
			"request_preview": ptr(req), "response_preview": ptr(resp), "error": ptr(errText)})
	}
	rows.Close()
	must(rows.Err())
	n := func(p *int64) int64 {
		if p == nil {
			return 0
		}
		return *p
	}
	var lastRun any
	if fin, ran := s.lastRunFinished(ctx); ran {
		lastRun = iso(fin)
	}
	c.json(map[string]any{"enabled": s.flag(ctx, "ollama_call_log"), "keep": callLogKeep, "only_failed": onlyFailed,
		"summary": map[string]any{"total": n(total), "failed": n(failed), "newest": iso(newest)},
		"calls":   calls, "queue": s.pipelineCounts(ctx).asMap(), "last_run": lastRun})
}

func (s *Server) ollamaLogToggle(c *ctx) {
	on := truthy(c.body()["enabled"])
	val := ""
	if on {
		val = "1"
	}
	must(s.setSetting(c.Context(), s.DB, "ollama_call_log", val))
	c.json(map[string]any{"enabled": on})
}

func (s *Server) ollamaLogClear(c *ctx) {
	tag, err := s.DB.Exec(c.Context(), "DELETE FROM ollama_calls")
	must(err)
	c.json(map[string]any{"cleared": tag.RowsAffected()})
}

var _ = json.Marshal
