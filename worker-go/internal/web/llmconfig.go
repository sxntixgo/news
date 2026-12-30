package web

// llm_config.py (which model runs which job), the Ollama probe from ollama_client.py, and
// pipeline_status.py (why the reading list is empty).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/sxntixgo/news/worker-go/internal/llm"
)

type llmAction struct {
	ID, Label, Description, LegacyKey string
	JSONOutput, Heavy                 bool
	Guidance                          string
	IdealB                            float64
}

func (a llmAction) avoidReasoning() bool { return a.JSONOutput || a.Heavy }

var llmActions = []llmAction{
	{"scoring", "Relevance scoring",
		"Scores every new article 0–1 against your preference profile and tags it with topics. Runs on every article, in batches — the heaviest user of the model, and the one that most needs reliable JSON.",
		"scoring_model", true, true,
		"Needs dependable JSON on every article, so favour a mid-size general model and avoid reasoning models -- they spend their output budget thinking and often never reach the JSON.",
		8},
	{"summary", "Article summaries",
		"Writes the 2–3 sentence summary for articles above the threshold. Also does the clickbait headline rewrite when that is enabled — it is the same request, so both use this model.",
		"summary_model", false, true,
		"Runs on every article that clears the threshold, so speed compounds. A mid-size model writes fluent prose fast; going bigger costs more than it adds here.",
		8},
	{"transcript", "Video summaries",
		"Summarizes YouTube videos from their captions. Captions are rambling and unpunctuated, and working out what a video was actually about is a synthesis problem. Runs once per video.",
		"summary_model", false, false,
		"Free text and infrequent, so a stronger or reasoning model is affordable here and handles rambling speech better. Transcripts are truncated before sending, so context size is not the constraint.",
		14},
	{"asides", "Padding detection",
		"Finds related-story rails and older-news recaps inside an article. Only runs when the LLM pass is enabled in Article padding.",
		"summary_model", true, true,
		"Structured output on every summarized article. Same as scoring: mid-size, and not a reasoning model.",
		8},
	{"profile", "Preference profile",
		"Rebuilds the profile that scoring uses, from your votes. Runs nightly and on demand, so a slower, stronger model is affordable.",
		"summary_model", false, false,
		"Runs nightly. This one shapes every future score, so it is the best place to spend on a stronger or reasoning model.",
		14},
}

var reasoningHints = []string{"gpt-oss", "deepseek-r1", "qwq", "magistral", "marco-o1",
	"reasoning", "thinking", "-r1:", "phi4-reasoning"}

var sizeRE = pyRE(`(?i)(\d+(?:\.\d+)?)\s*b\b`)

func isReasoningModel(name string) bool {
	n := strings.ToLower(name)
	for _, h := range reasoningHints {
		if strings.Contains(n, h) {
			return true
		}
	}
	return false
}

func modelSizeB(name string) (float64, bool) {
	m := sizeRE.FindStringSubmatch(name)
	if m == nil {
		return 0, false
	}
	f, err := strconv.ParseFloat(m[1], 64)
	return f, err == nil
}

func (s *Server) defaultModel(actionID string) string {
	if s.Cfg == nil {
		return "llama3.2:3b"
	}
	if actionID == "scoring" {
		return s.Cfg.ScoringModel
	}
	return s.Cfg.SummaryModel
}

func (s *Server) modelFor(ctx context.Context, a llmAction) string {
	if v := strip(s.setting(ctx, "model_"+a.ID, "")); v != "" {
		return v
	}
	if v := strip(s.setting(ctx, a.LegacyKey, "")); v != "" {
		return v
	}
	return s.defaultModel(a.ID)
}

// recommend picks the best installed model for a job, and says why.
func recommend(a llmAction, installed []string) (any, string) {
	if len(installed) == 0 {
		return nil, "Ollama did not report any installed models."
	}
	type cand struct {
		score     float64
		name      string
		reasoning bool
		size      float64
		hasSize   bool
	}
	var cs []cand
	for _, name := range installed {
		r := isReasoningModel(name)
		size, has := modelSizeB(name)
		penalty := 0.0
		if a.avoidReasoning() && r {
			penalty = 100
		} else if !a.avoidReasoning() && r {
			penalty = -3
		}
		sz := 3.0
		if has {
			sz = size
		}
		d := sz - a.IdealB
		if d < 0 {
			d = -d
		}
		if !has {
			d += 2
		}
		cs = append(cs, cand{d + penalty, name, r, size, has})
	}
	// Python sorts the tuples: score, then name (then the rest, never reached: names are unique).
	sort.SliceStable(cs, func(i, j int) bool {
		if cs[i].score != cs[j].score {
			return cs[i].score < cs[j].score
		}
		return cs[i].name < cs[j].name
	})
	best := cs[0]
	if best.score >= 100 {
		return best.name, "Every installed model reasons before answering, which is a poor fit for this job. A general instruct model would be more reliable here."
	}
	var bits []string
	if best.hasSize && best.size != 0 {
		bits = append(bits, strconv.FormatFloat(best.size, 'g', -1, 64)+"B")
	}
	if best.reasoning {
		bits = append(bits, "reasons before answering, which suits this job")
	} else if a.avoidReasoning() {
		bits = append(bits, "not a reasoning model")
	}
	if len(bits) > 0 {
		return best.name, "Best fit installed: " + strings.Join(bits, ", ") + "."
	}
	return best.name, "Best fit installed."
}

type actionRow struct {
	Action     llmAction
	Explicit   string
	Model      string
	Missing    bool
	Suggested  any
	Why        string
	Suboptimal bool
}

func (s *Server) currentModels(ctx context.Context, installed []string) []actionRow {
	var rows []actionRow
	for _, a := range llmActions {
		explicit := strip(s.setting(ctx, "model_"+a.ID, ""))
		resolved := s.modelFor(ctx, a)
		suggested, why := recommend(a, installed)
		missing := len(installed) > 0 && !contains(installed, resolved)
		sug, _ := suggested.(string)
		rows = append(rows, actionRow{a, explicit, resolved, missing, suggested, why,
			len(installed) > 0 && sug != "" && resolved != sug && a.avoidReasoning() && isReasoningModel(resolved)})
	}
	return rows
}

func contains(xs []string, x string) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}

// ── the endpoint ───────────────────────────────────────────────────────────────

// ollamaBase is pipeline.ollama_base: the Settings override, else OLLAMA_HOST.
func (s *Server) ollamaBase(ctx context.Context) string {
	return llm.BaseURL(ctx, func(key, def string) (string, error) { return s.setting(ctx, key, def), nil }, s.OllamaEnv)
}

func (s *Server) envBase() string { return strings.TrimRight(s.OllamaEnv, "/") }

var modelsClient = &http.Client{Timeout: 10 * time.Second}

// httpStatusError is a server that answered and refused. The message is the
// server's own explanation — "busy, retry in a few minutes" asks for patience,
// a bare status code asks for a fix, and only the body says which.
type httpStatusError struct {
	code    int
	message string
}

func (e httpStatusError) Error() string {
	if e.message == "" {
		return fmt.Sprintf("HTTP %d", e.code)
	}
	return fmt.Sprintf("HTTP %d: %s", e.code, e.message)
}

// busyStatus is a server that is up and simply cannot serve right now.
func busyStatus(code int) bool {
	return code == http.StatusServiceUnavailable || code == http.StatusTooManyRequests
}

// errorDetail is why an OpenAI-compatible server says it failed: error.message,
// or a plain error string, or the first 200 characters of whatever it sent —
// quoted so a proxy's whole HTML page cannot become the reader's diagnosis.
func errorDetail(body io.Reader) string {
	raw, err := io.ReadAll(io.LimitReader(body, 4096))
	if err != nil {
		return ""
	}
	text := strings.TrimSpace(string(raw))
	if text == "" {
		return ""
	}
	var payload struct {
		Error any `json:"error"`
	}
	if json.Unmarshal([]byte(text), &payload) == nil {
		switch e := payload.Error.(type) {
		case map[string]any:
			if msg, _ := e["message"].(string); strings.TrimSpace(msg) != "" {
				return strings.TrimSpace(msg)
			}
		case string:
			if strings.TrimSpace(e) != "" {
				return strings.TrimSpace(e)
			}
		}
	}
	runes := []rune(text)
	if len(runes) > 200 {
		runes = runes[:200]
	}
	return string(runes)
}

func fetchModels(target string) ([]string, error) {
	resp, err := modelsClient.Get(target + "/v1/models")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, httpStatusError{code: resp.StatusCode, message: errorDetail(resp.Body)}
	}
	var data struct {
		Data []map[string]any `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, err
	}
	out := []string{}
	for _, m := range data.Data {
		if id, _ := m["id"].(string); id != "" {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out, nil
}

// listModels is list_models: empty on any failure.
func listModels(base string) []string {
	m, _ := listModelsWithReason(base)
	return m
}

// listModelsWithReason is list_models plus why it failed, in the same words the
// connection test uses: a panel that only knows "no models" cannot tell a busy
// server from a dead one either. "" means the list loaded.
func listModelsWithReason(base string) ([]string, string) {
	target := strings.TrimRight(base, "/")
	m, err := fetchModels(target)
	if err != nil {
		return []string{}, unreachableMessage(target, err)
	}
	return m, ""
}

// probe is ollama_client.probe: (ok, message, models), saying why it failed.
func probe(base string) (bool, string, []string) {
	target := strings.TrimRight(base, "/")
	models, err := fetchModels(target)
	if err != nil {
		return false, unreachableMessage(target, err), []string{}
	}
	if len(models) == 0 {
		return true, "Reachable, but no models are installed on " + target + ".", []string{}
	}
	return true, fmt.Sprintf("Connected to %s — %d model(s) installed.", target, len(models)), models
}

// unreachableMessage is probe's failure wording: what could not be used about
// the server, and why.
func unreachableMessage(target string, err error) string {
	var se httpStatusError
	var ne net.Error
	switch {
	case errors.Is(err, syscall.ECONNREFUSED):
		return "Connection refused — nothing listening on " + target + "."
	case errors.As(err, &ne) && ne.Timeout(), errors.Is(err, os.ErrDeadlineExceeded):
		return "Timed out reaching " + target + "."
	case errors.As(err, &se):
		suffix := ""
		if se.message != "" {
			suffix = ": " + se.message
		}
		if busyStatus(se.code) {
			return fmt.Sprintf("%s is busy (HTTP %d)%s.", target, se.code, suffix)
		}
		return fmt.Sprintf("%s returned HTTP %d%s.", target, se.code, suffix)
	}
	return fmt.Sprintf("Could not reach %s: %v", target, err)
}

// ── why the list is empty ──────────────────────────────────────────────────────

type pipelineCounts struct{ Unscored, Unsummarized, Hidden, Ready, Total int64 }

func (p pipelineCounts) asMap() map[string]any {
	return map[string]any{"unscored": p.Unscored, "unsummarized": p.Unsummarized, "hidden": p.Hidden,
		"ready": p.Ready, "total": p.Total}
}

func (s *Server) pipelineCounts(ctx context.Context) pipelineCounts {
	var c pipelineCounts
	must(s.DB.QueryRow(ctx, `SELECT COUNT(*) FILTER (WHERE status = 'new'), COUNT(*) FILTER (WHERE status = 'scored'),
		COUNT(*) FILTER (WHERE status = 'hidden'), COUNT(*) FILTER (WHERE status = 'summarized'), COUNT(*)
		FROM articles`).Scan(&c.Unscored, &c.Unsummarized, &c.Hidden, &c.Ready, &c.Total))
	return c
}

// lastRunFinished is pipeline_status.last_run()["finished_at"]: (value, there was a run).
func (s *Server) lastRunFinished(ctx context.Context) (*time.Time, bool) {
	var fin *time.Time
	err := s.DB.QueryRow(ctx, "SELECT finished_at FROM pipeline_runs ORDER BY started_at DESC LIMIT 1").Scan(&fin)
	if err != nil {
		return nil, false
	}
	return fin, true
}

// pyStrTime is str(datetime): a space, not a T.
func pyStrTime(t *time.Time) string {
	if t == nil {
		return "None"
	}
	u := t.UTC()
	if u.Nanosecond()/1000 == 0 {
		return u.Format("2006-01-02 15:04:05+00:00")
	}
	return u.Format("2006-01-02 15:04:05.000000+00:00")
}

func plural(n int64) string {
	if n != 1 {
		return "s"
	}
	return ""
}

func (s *Server) lastLLMError(ctx context.Context) map[string]any {
	raw := s.setting(ctx, "last_llm_error", "")
	if raw == "" {
		return nil
	}
	var v map[string]any
	if json.Unmarshal([]byte(raw), &v) != nil {
		return nil
	}
	return v
}

func pyStrAny(v any) string {
	switch x := v.(type) {
	case nil:
		return "None"
	case string:
		return x
	case bool:
		if x {
			return "True"
		}
		return "False"
	case float64:
		if x == float64(int64(x)) {
			return strconv.FormatInt(int64(x), 10)
		}
		return strconv.FormatFloat(x, 'g', -1, 64)
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// diagnose is pipeline_status.diagnose, shaped as the API sends it (action is the label only).
func (s *Server) diagnose(ctx context.Context, uid int64) map[string]any {
	d := func(kind, title, detail string, action any, adminOnly bool) map[string]any {
		return map[string]any{"kind": kind, "title": title, "detail": detail, "action": action, "admin_only": adminOnly}
	}
	var feeds int64
	must(s.DB.QueryRow(ctx, "SELECT count(*) FROM feed_subscriptions WHERE user_id = $1", uid).Scan(&feeds))
	if feeds == 0 { // anyone may follow feeds now
		return d("no_feeds", "No feeds yet", "Add a feed and the reader will start filling up.", "Manage feeds", false)
	}
	c := s.pipelineCounts(ctx)
	if c.Total == 0 {
		return d("not_polled", "Nothing fetched yet",
			"The feeds are set up but no articles have arrived. Polling runs on a schedule; Refresh starts it now.",
			"Refresh", true)
	}
	if c.Unscored > 0 || c.Unsummarized > 0 {
		pending := c.Unscored + c.Unsummarized
		base := s.ollamaBase(ctx)
		ok, message, installed := probe(base)
		if !ok {
			return d("ollama_unreachable", fmt.Sprintf("%d article%s waiting — Ollama is unreachable", pending, plural(pending)),
				message, "Ollama settings", true)
		}
		var names, labels []string
		if len(installed) > 0 {
			seen := map[string]bool{}
			for _, r := range s.currentModels(ctx, installed) {
				if r.Missing {
					labels = append(labels, r.Action.Label)
					if !seen[r.Model] {
						seen[r.Model] = true
						names = append(names, r.Model)
					}
				}
			}
		}
		if len(labels) > 0 {
			sort.Strings(names)
			jobs := labels[0]
			if len(labels) > 1 {
				jobs = strings.Join(labels[:len(labels)-1], ", ") + " and " + labels[len(labels)-1]
			}
			verb := "are"
			if len(labels) == 1 {
				verb = "is"
			}
			return d("model_missing", fmt.Sprintf("%d article%s waiting — a model is not installed", pending, plural(pending)),
				fmt.Sprintf("%s %s set to use %s, which this Ollama does not have, so every call fails and nothing progresses. Installed: %s.",
					jobs, verb, strings.Join(names, ", "), strings.Join(installed, ", ")),
				"Choose a model", true)
		}
		if e := s.lastLLMError(ctx); e != nil {
			msg := "Unknown error."
			if m, ok := e["message"]; ok {
				msg = pyStrAny(m)
			}
			return d("llm_failing", fmt.Sprintf("%d article%s waiting — the model is not responding usefully", pending, plural(pending)),
				fmt.Sprintf("%s (model %s, endpoint %s)", msg, pyStrAny(e["model"]), pyStrAny(e["endpoint"])),
				"Ollama settings", true)
		}
		when := ""
		if fin, ran := s.lastRunFinished(ctx); ran {
			when = " Last run finished " + pyStrTime(fin) + "."
		}
		return d("processing", fmt.Sprintf("%d article%s being processed", pending, plural(pending)),
			"Scoring and summarizing run in the background."+when+" This page updates as they complete.", nil, false)
	}
	if c.Hidden > 0 {
		return d("all_hidden", fmt.Sprintf("All %d articles scored below your threshold", c.Hidden),
			"Nothing cleared the relevance bar. Lower the threshold, or look at what was filtered out.",
			"See hidden articles", false)
	}
	return d("caught_up", "You're all caught up", "Everything has been read or dismissed.", nil, false)
}
