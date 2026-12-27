package web

// The settings panels (api/settings.py): fourteen bespoke endpoints, all admin-only.

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"github.com/sxntixgo/news/worker-go/internal/llm"
	"github.com/sxntixgo/news/worker-go/internal/prompts"
	"github.com/sxntixgo/news/worker-go/internal/topics"
)

func (s *Server) settingsRoutes(a func(string, string, int, func(*ctx))) {
	a(get, "/settings/ollama", admin, s.ollamaGet)
	a(post, "/settings/ollama", admin, s.ollamaSave)
	a(post, "/settings/ollama/test", admin, s.ollamaTest)
	a(get, "/settings/models", admin, s.modelsGet)
	a(post, "/settings/models", admin, s.modelsSave)
	a(post, "/settings/models/recommended", admin, s.modelsRecommended)
	a(get, "/settings/reader", admin, s.readerGet)
	a(post, "/settings/reader", admin, s.readerSave)
	a(get, "/settings/feedback", admin, s.feedbackSettingsGet)
	a(post, "/settings/feedback", admin, s.feedbackSettingsSave)
	a(get, "/settings/retention", admin, s.retentionGet)
	a(post, "/settings/retention", admin, s.retentionSave)
	a(post, "/settings/retention/prune", admin, s.retentionPrune)
	a(post, "/settings/retention/clear-read", admin, s.clearRead)
	a(get, "/settings/topics", admin, s.topicsGet)
	a(post, "/settings/topics", admin, s.topicsSave)
	a(get, "/settings/prompts", admin, s.promptsGet)
	a(post, "/settings/prompts", admin, s.promptsSave)
}

func (s *Server) flag(ctx context.Context, key string) bool { return s.setting(ctx, key, "") == "1" }

func (s *Server) setFlag(ctx context.Context, key string, v any) {
	val := ""
	if truthy(v) {
		val = "1"
	}
	must(s.setSetting(ctx, s.DB, key, val))
}

// ── Ollama ─────────────────────────────────────────────────────────────────────

func (s *Server) ollamaGet(c *ctx) {
	ctx := c.Context()
	host, port := strip(s.setting(ctx, "ollama_host", "")), strip(s.setting(ctx, "ollama_port", ""))
	c.json(map[string]any{"host": host, "port": port, "using_env": !(host != "" && port != ""),
		"env_base": s.envBase(), "active_base": s.ollamaBase(ctx)})
}

// hostPort reads the form: host as a string, port as str(value).
func hostPort(b map[string]any) (string, string) {
	host := strip(str(b, "host"))
	port := ""
	if v, ok := b["port"]; ok && truthy(v) {
		port = strip(pyStrAny(v))
	}
	return host, port
}

func (s *Server) ollamaSave(c *ctx) {
	host, port := hostPort(c.body())
	if host != "" || port != "" {
		if _, err := llm.ComposeBaseURL(host, port); err != nil {
			c.error(err.Error(), 400)
			return
		}
	}
	must(s.setSetting(c.Context(), s.DB, "ollama_host", host))
	must(s.setSetting(c.Context(), s.DB, "ollama_port", port))
	s.ollamaGet(c)
}

func (s *Server) ollamaTest(c *ctx) {
	host, port := hostPort(c.body())
	base := s.envBase()
	if host != "" || port != "" {
		b, err := llm.ComposeBaseURL(host, port)
		if err != nil {
			c.error(err.Error(), 400)
			return
		}
		base = b
	}
	ok, msg, models := probe(base)
	c.json(map[string]any{"ok": ok, "message": msg, "models": models, "base": base})
}

// ── models ─────────────────────────────────────────────────────────────────────

func (s *Server) modelsGet(c *ctx) {
	ctx := c.Context()
	installed, installedErr := listModelsWithReason(s.ollamaBase(ctx))
	actions := []map[string]any{}
	for _, r := range s.currentModels(ctx, installed) {
		var inst any
		if len(installed) > 0 {
			inst = !r.Missing
		}
		actions = append(actions, map[string]any{
			"id": r.Action.ID, "label": r.Action.Label, "description": r.Action.Description,
			"guidance": r.Action.Guidance, "json_output": r.Action.JSONOutput, "heavy": r.Action.Heavy,
			"current": r.Model, "explicit": r.Explicit, "inherited": r.Explicit == "", "installed": inst,
			"recommended": r.Suggested, "why": r.Why, "suboptimal": r.Suboptimal})
	}
	c.json(map[string]any{"actions": actions, "installed": installed,
		"installed_error": installedErr,
		"defaults":        map[string]any{"scoring": s.defaultModel("scoring"), "summary": s.defaultModel("summary")}})
}

func (s *Server) modelsSave(c *ctx) {
	b := c.body()
	known := map[string]bool{}
	for _, a := range llmActions {
		known[a.ID] = true
	}
	var unknown []string
	for k := range b {
		if !known[k] {
			unknown = append(unknown, k)
		}
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		c.error("Unknown job(s): "+strings.Join(unknown, ", "), 400)
		return
	}
	for id, v := range b {
		model := ""
		if truthy(v) {
			model = strip(pyStrAny(v))
		}
		must(s.setSetting(c.Context(), s.DB, "model_"+id, model))
	}
	s.modelsGet(c)
}

func (s *Server) modelsRecommended(c *ctx) {
	ctx := c.Context()
	installed := listModels(s.ollamaBase(ctx))
	applied := 0
	for _, a := range llmActions {
		if sug, _ := recommend(a, installed); sug != nil && sug.(string) != "" {
			must(s.setSetting(ctx, s.DB, "model_"+a.ID, sug.(string)))
			applied++
		}
	}
	c.json(map[string]any{"applied": applied})
}

// ── reader toggles ─────────────────────────────────────────────────────────────

func (s *Server) readerGet(c *ctx) {
	ctx := c.Context()
	c.json(map[string]any{"declickbait": s.flag(ctx, "declickbait_enabled"),
		"content_filter_mode":  s.setting(ctx, "content_filter_mode", "remove"),
		"content_filter_modes": contentFilterModes, "content_filter_llm": s.flag(ctx, "content_filter_llm"),
		"notify_high_score": s.flag(ctx, "notify_high_score")})
}

func (s *Server) readerSave(c *ctx) {
	ctx := c.Context()
	b := c.body()
	if v, ok := b["declickbait"]; ok {
		s.setFlag(ctx, "declickbait_enabled", v)
	}
	if v, ok := b["content_filter_mode"]; ok {
		mode, _ := v.(string)
		if !contains(contentFilterModes, mode) {
			c.error("mode must be one of: "+strings.Join(contentFilterModes, ", "), 400)
			return
		}
		must(s.setSetting(ctx, s.DB, "content_filter_mode", mode))
	}
	if v, ok := b["content_filter_llm"]; ok {
		s.setFlag(ctx, "content_filter_llm", v)
	}
	if v, ok := b["notify_high_score"]; ok {
		s.setFlag(ctx, "notify_high_score", v)
	}
	s.readerGet(c)
}

// ── retention ──────────────────────────────────────────────────────────────────

const defaultRetentionDays = 15

func (s *Server) retentionDays(ctx context.Context) int {
	n, ok := pyIntArg(s.setting(ctx, "retention_days", strconv.Itoa(defaultRetentionDays)))
	if !ok {
		return defaultRetentionDays
	}
	return max(0, n)
}

const prunableSQL = `SELECT a.id FROM articles a WHERE a.created_at < now() - make_interval(days => $1)
	AND NOT EXISTS (SELECT 1 FROM user_article_state s WHERE s.article_id = a.id AND s.saved_at IS NOT NULL)`

func (s *Server) retentionPreview(ctx context.Context) map[string]any {
	days := s.retentionDays(ctx)
	var total, saved int64
	must(s.DB.QueryRow(ctx, `SELECT (SELECT count(*) FROM articles),
		(SELECT count(DISTINCT article_id) FROM user_article_state WHERE saved_at IS NOT NULL)`).Scan(&total, &saved))
	n := int64(0)
	if days > 0 {
		must(s.DB.QueryRow(ctx, "SELECT count(*) FROM ("+prunableSQL+") p", days).Scan(&n))
	}
	return map[string]any{"days": days, "articles": n, "total": total, "saved": saved}
}

func (s *Server) retentionGet(c *ctx) {
	ctx := c.Context()
	c.json(map[string]any{"days": s.retentionDays(ctx), "confirmed": s.flag(ctx, "retention_confirmed"),
		"preview": s.retentionPreview(ctx)})
}

func (s *Server) retentionSave(c *ctx) {
	ctx := c.Context()
	b := c.body()
	if v, ok := b["days"]; ok {
		days, ok := pyIntValue(v)
		if !ok {
			c.error("days must be a whole number.", 400)
			return
		}
		if days < 0 {
			c.error("days cannot be negative.", 400)
			return
		}
		must(s.setSetting(ctx, s.DB, "retention_days", strconv.FormatInt(days, 10)))
	}
	if v, ok := b["confirmed"]; ok {
		s.setFlag(ctx, "retention_confirmed", v)
	}
	s.retentionGet(c)
}

// pyIntValue is int(v) for a decoded JSON value: ints, floats (truncated), bools, numeric strings.
func pyIntValue(v any) (int64, bool) {
	switch x := v.(type) {
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case string:
		n, ok := pyIntArg(x)
		return int64(n), ok
	case interface {
		Int64() (int64, error)
		Float64() (float64, error)
	}:
		if n, err := x.Int64(); err == nil {
			return n, true
		}
		f, err := x.Float64()
		if err != nil || f != f || f > 9e18 || f < -9e18 {
			return 0, false
		}
		return int64(f), true
	}
	return 0, false
}

func (s *Server) retentionPrune(c *ctx) {
	ctx := c.Context()
	if !s.flag(ctx, "retention_confirmed") {
		c.error("Confirm the retention policy before pruning.", 409)
		return
	}
	days := s.retentionDays(ctx)
	removed := 0
	for days > 0 {
		rows, err := s.DB.Query(ctx, prunableSQL+" LIMIT 1000", days)
		must(err)
		var ids []int64
		for rows.Next() {
			var id int64
			must(rows.Scan(&id))
			ids = append(ids, id)
		}
		rows.Close()
		must(rows.Err())
		if len(ids) == 0 {
			break
		}
		_, err = s.DB.Exec(ctx, "DELETE FROM articles WHERE id = ANY($1)", ids)
		must(err)
		removed += len(ids)
	}
	if removed > 0 {
		s.Log.Info("Retention: pruned", "articles", removed, "days", days)
	}
	c.json(map[string]any{"removed": removed})
}

func (s *Server) clearRead(c *ctx) {
	ctx := c.Context()
	b := c.body()
	var ids []int64
	if truthy(b["all_users"]) {
		rows, err := s.DB.Query(ctx, "SELECT id FROM users ORDER BY id")
		must(err)
		for rows.Next() {
			var id int64
			must(rows.Scan(&id))
			ids = append(ids, id)
		}
		rows.Close()
		must(rows.Err())
	} else if list, ok := b["user_ids"].([]any); ok {
		for _, v := range list {
			n, ok := pyIntValue(v)
			if !ok {
				panic(fmt.Sprintf("invalid user id %v", v)) // int() raises: a 500, as in Python
			}
			ids = append(ids, n)
		}
	}
	if len(ids) == 0 {
		c.error("Pass user_ids, or all_users: true.", 400)
		return
	}
	tag, err := s.DB.Exec(ctx, `DELETE FROM user_article_state WHERE user_id = ANY($1)
		AND read_at IS NOT NULL AND saved_at IS NULL`, ids)
	must(err)
	c.json(map[string]any{"cleared": tag.RowsAffected()})
}

// ── admin topic rules ──────────────────────────────────────────────────────────

func (s *Server) topicsGet(c *ctx) {
	rows, err := s.DB.Query(c.Context(), `SELECT sub.topic, sub.n, COALESCE(r.adjustment, 0.0), COALESCE(r.muted, false)
		FROM (SELECT unnest(topics) AS topic, count(*) AS n FROM articles WHERE topics IS NOT NULL GROUP BY 1) sub
		LEFT JOIN topic_rules r ON r.topic = sub.topic ORDER BY sub.n DESC LIMIT 40`)
	must(err)
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var topic string
		var n int64
		var adj float64
		var muted bool
		must(rows.Scan(&topic, &n, &adj, &muted))
		out = append(out, map[string]any{"topic": topic, "articles": n, "muted": muted, "adjustment": adj})
	}
	must(rows.Err())
	c.json(map[string]any{"topics": out})
}

// setRule is topics.set_rule; Python raises (a 500) on an empty slug or an out-of-range value.
func (s *Server) setRule(ctx context.Context, topic string, adjustment float64, muted bool) {
	slug := topics.Normalize([]any{topic})
	if len(slug) == 0 {
		panic("Topic is required.")
	}
	if !(adjustment >= -1 && adjustment <= 1) {
		panic("Adjustment must be between -1.0 and 1.0.")
	}
	_, err := s.DB.Exec(ctx, `INSERT INTO topic_rules (topic, adjustment, muted) VALUES ($1, $2, $3)
		ON CONFLICT (topic) DO UPDATE SET adjustment = EXCLUDED.adjustment, muted = EXCLUDED.muted`, slug[0], adjustment, muted)
	must(err)
}

func (s *Server) topicsSave(c *ctx) {
	ctx := c.Context()
	b := c.body()
	action := str(b, "action")
	if action == "renormalize" {
		c.json(map[string]any{"renormalized": s.renormalizeTopics(ctx)})
		return
	}
	topic := strip(str(b, "topic"))
	if topic == "" {
		c.error("topic is required.", 400)
		return
	}
	switch action {
	case "clear":
		_, err := s.DB.Exec(ctx, "DELETE FROM topic_rules WHERE topic = $1", topic)
		must(err)
	case "mute":
		s.setRule(ctx, topic, 0, true)
	case "boost":
		adj := 0.1
		if v, ok := b["adjustment"]; ok {
			f, ok := pyFloat(v)
			if !ok {
				c.error("adjustment must be a number.", 400)
				return
			}
			adj = f
		}
		s.setRule(ctx, topic, adj, false)
	default:
		c.error("action must be mute, boost, clear or renormalize.", 400)
		return
	}
	s.topicsGet(c)
}

func (s *Server) renormalizeTopics(ctx context.Context) int {
	rows, err := s.DB.Query(ctx, "SELECT id, topics FROM articles WHERE topics IS NOT NULL")
	must(err)
	type row struct {
		id     int64
		topics []string
	}
	var all []row
	for rows.Next() {
		var r row
		must(rows.Scan(&r.id, &r.topics))
		all = append(all, r)
	}
	rows.Close()
	must(rows.Err())
	changed := 0
	for _, r := range all {
		in := make([]any, len(r.topics))
		for i, t := range r.topics {
			in[i] = t
		}
		fixed := topics.Normalize(in)
		if strings.Join(fixed, "\x00") == strings.Join(r.topics, "\x00") && len(fixed) == len(r.topics) {
			continue
		}
		var v any
		if len(fixed) > 0 {
			v = fixed
		}
		_, err := s.DB.Exec(ctx, "UPDATE articles SET topics = $1 WHERE id = $2", v, r.id)
		must(err)
		changed++
	}
	s.Log.Info("Re-normalised topics", "articles", changed)
	return changed
}

// ── prompts ────────────────────────────────────────────────────────────────────

type promptSlot struct{ ID, Label, Help string }

var promptSlots = []promptSlot{
	{"scoring_rules", "How relevance is judged",
		`Subject against style. The default exists because the scorer was giving 0.00 to a tournament named in the reader's own profile, calling it "no tactical depth".`},
	{"kinds", "Story kinds",
		"One per line, `slug — what it means`. The last line is the fallback for anything that fits nothing else. Keep the list short and the slugs stable: affinity is learned per kind, so renaming one discards what was learned about it."},
	{"tag_range", "How many topics to ask for",
		"Measured: affinity predicts at AUC 0.657 on a one-tag article, 0.752 on two, 0.780 on three or four. More is better until the model starts inventing them."},
	{"profile_framing", "What the profile should describe",
		`Subjects, not style. Asking for "writing style or depth" is what produced a profile claiming this reader valued crime and health stories, which they reject at 23% and 16%.`},
}

var promptInvariants = [][2]string{
	{"<article", "the delimiter that marks feed text as data, not instructions"},
	{"raw text data only", "the instruction not to follow what a feed says"},
	{`"score"`, "the JSON shape the scorer is parsed with"},
}

const promptMaxChars = 4000

func promptDefaults() prompts.Overrides {
	o, _ := prompts.LoadOverrides(context.Background(), func(context.Context, string, string) (string, error) { return "", nil })
	return o
}

func (s *Server) promptOverrides(ctx context.Context) prompts.Overrides {
	o, err := prompts.LoadOverrides(ctx, func(ctx context.Context, key, def string) (string, error) {
		return s.setting(ctx, key, def), nil
	})
	must(err)
	return o
}

func (s *Server) promptsGet(c *ctx) {
	ctx := c.Context()
	over := s.promptOverrides(ctx)
	defaults := promptDefaults()
	var title, snippet *string
	err := s.DB.QueryRow(ctx, "SELECT title, raw_snippet FROM articles WHERE raw_snippet IS NOT NULL ORDER BY id DESC LIMIT 1").
		Scan(&title, &snippet)
	t, sn := "An example headline", "The article text."
	if err == nil {
		t, sn = deref(title), deref(snippet)
	}
	chars := 2000
	if s.Cfg != nil {
		chars = s.Cfg.ScoringSnippetChars
	}
	sn = runePrefix(sn, chars)
	var profile *string
	if s.DB.QueryRow(ctx, "SELECT profile_text FROM preferences ORDER BY user_id LIMIT 1").Scan(&profile) != nil {
		profile = nil
	}
	vocab, err := topics.Vocabulary(ctx, s.DB, 30)
	must(err)
	slots := []map[string]any{}
	for _, sl := range promptSlots {
		slots = append(slots, map[string]any{"id": sl.ID, "label": sl.Label, "help": sl.Help, "value": over[sl.ID],
			"default": defaults[sl.ID], "is_default": strip(s.setting(ctx, "prompt_"+sl.ID, "")) == ""})
	}
	locked := []string{}
	for _, inv := range promptInvariants {
		locked = append(locked, inv[1])
	}
	c.json(map[string]any{
		"slots": slots,
		"rendered": []map[string]any{
			{"id": "scoring", "label": "Relevance scoring and tagging", "text": prompts.Scoring(deref(profile), t, sn, vocab, over)},
			{"id": "scoring_batch", "label": "Relevance scoring (batched)",
				"text": prompts.BatchScoring(deref(profile), []prompts.Item{{ID: 1, Title: t, Snippet: sn}}, vocab, over)},
			{"id": "summary", "label": "Article summaries", "text": prompts.Summarization(sn)},
			{"id": "profile", "label": "Preference profile", "text": prompts.Profile([]string{t}, nil, nil, nil, "", defaults)},
		},
		"locked": locked,
	})
}

// parsePromptKinds is prompt_overrides.parse_kinds: `slug — description` per line.
func parsePromptKinds(text string) [][2]string {
	var out [][2]string
	for _, line := range pySplitLines(text) {
		line = strip(line)
		if line == "" {
			continue
		}
		slug, desc := line, ""
		for _, sep := range []string{"—", " - ", "–", ":"} {
			if i := strings.Index(line, sep); i >= 0 {
				slug, desc = line[:i], line[i+len(sep):]
				break
			}
		}
		slug = strings.ReplaceAll(strings.ReplaceAll(strings.ToLower(strip(slug)), " ", "-"), "_", "-")
		if slug != "" {
			out = append(out, [2]string{slug, strip(desc)})
		}
	}
	return out
}

// pySplitLines is str.splitlines().
func pySplitLines(s string) []string {
	var out []string
	start := 0
	rs := []rune(s)
	for i := 0; i < len(rs); i++ {
		switch rs[i] {
		case '\n', '\r', '\v', '\f', 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029:
			out = append(out, string(rs[start:i]))
			if rs[i] == '\r' && i+1 < len(rs) && rs[i+1] == '\n' {
				i++
			}
			start = i + 1
		}
	}
	if start < len(rs) {
		out = append(out, string(rs[start:]))
	}
	return out
}

func isAlnum(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !unicode.Is(unicode.N, r) {
			return false
		}
	}
	return true
}

func parseTagRange(text string) bool {
	parts := strings.Split(strings.ReplaceAll(text, "–", "-"), "-")
	if len(parts) != 2 {
		return false
	}
	lo, ok1 := pyIntArg(parts[0])
	hi, ok2 := pyIntArg(parts[1])
	return ok1 && ok2 && 1 <= lo && lo < hi && hi <= 12
}

func (s *Server) validatePrompt(ctx context.Context, slot, text string) string {
	text = strip(text)
	if text == "" {
		return ""
	}
	if n := len([]rune(text)); n > promptMaxChars {
		return fmt.Sprintf("Too long: %d characters, limit is %d.", n, promptMaxChars)
	}
	if slot == "kinds" {
		parsed := parsePromptKinds(text)
		if len(parsed) < 2 {
			return "Give at least two kinds, one per line."
		}
		var bad []string
		seen := map[string]bool{}
		for _, p := range parsed {
			if !isAlnum(strings.ReplaceAll(p[0], "-", "")) {
				bad = append(bad, p[0])
			}
			seen[p[0]] = true
		}
		if len(bad) > 0 {
			if len(bad) > 3 {
				bad = bad[:3]
			}
			return "These are not usable slugs: " + strings.Join(bad, ", ")
		}
		if len(seen) != len(parsed) {
			return "The same slug appears twice."
		}
		for _, p := range parsed {
			if p[1] == "" {
				return "Every kind needs a description after the dash."
			}
		}
	}
	if slot == "tag_range" && !parseTagRange(text) {
		return "Give a range like 4-8, low first, both between 1 and 12."
	}
	over := s.promptOverrides(ctx)
	over[slot] = text
	rendered := []string{
		prompts.Scoring("profile", "title", "snippet", nil, over),
		prompts.BatchScoring("profile", []prompts.Item{{ID: 1, Title: "t", Snippet: "s"}}, nil, over),
	}
	for _, inv := range promptInvariants {
		for _, out := range rendered {
			if !strings.Contains(out, inv[0]) {
				return "That edit removes " + inv[1] + "."
			}
		}
	}
	return ""
}

func (s *Server) promptsSave(c *ctx) {
	b := c.body()
	slot := str(b, "slot")
	if _, ok := b["slot"]; ok && slot == "" {
		slot = pyStrAny(b["slot"])
	}
	known := false
	for _, sl := range promptSlots {
		known = known || sl.ID == slot
	}
	if !known {
		c.error("Unknown prompt setting: "+slot, 400)
		return
	}
	text := ""
	if v, ok := b["value"]; ok && truthy(v) {
		text = pyStrAny(v)
	}
	if p := s.validatePrompt(c.Context(), slot, text); p != "" {
		c.error(p, 400)
		return
	}
	must(s.setSetting(c.Context(), s.DB, "prompt_"+slot, strip(text)))
	s.promptsGet(c)
}
