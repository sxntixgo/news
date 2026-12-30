package pipeline

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/sxntixgo/news/worker-go/internal/affinity"
	"github.com/sxntixgo/news/worker-go/internal/config"
	"github.com/sxntixgo/news/worker-go/internal/db"
	"github.com/sxntixgo/news/worker-go/internal/extract"
	"github.com/sxntixgo/news/worker-go/internal/llm"
	"github.com/sxntixgo/news/worker-go/internal/prompts"
	"github.com/sxntixgo/news/worker-go/internal/topics"
)

// Runner holds what one pipeline run needs. One per process; Run is serialized by the
// advisory lock, which also covers the Python web process during cut-over.
type Runner struct {
	Cfg config.Config
	DB  *db.DB
	LLM *llm.Client
	Log *slog.Logger
	// Fetcher fetches article pages; nil means a default 10-second client.
	Fetcher *extract.Fetcher
}

// legacyKey is llm_config's per-action fallback setting from before per-action models.
var legacyKey = map[string]string{"scoring": "scoring_model", "summary": "summary_model",
	"transcript": "summary_model", "asides": "summary_model", "profile": "summary_model"}

func (r *Runner) setting(ctx context.Context, key string) string {
	v, err := r.DB.GetSetting(ctx, key, "")
	if err != nil {
		r.Log.Warn("reading setting failed", "key", key, "err", err)
		return ""
	}
	return v
}

// ModelFor is llm_config.model_for: per-action setting, then the legacy one, then the env default.
func (r *Runner) ModelFor(ctx context.Context, action string) string {
	if v := strings.TrimSpace(r.setting(ctx, "model_"+action)); v != "" {
		return v
	}
	if v := strings.TrimSpace(r.setting(ctx, legacyKey[action])); v != "" {
		return v
	}
	if action == "scoring" {
		return r.Cfg.ScoringModel
	}
	return r.Cfg.SummaryModel
}

// BaseURL is pipeline.ollama_base: Settings override, else OLLAMA_HOST; read per run.
func (r *Runner) BaseURL(ctx context.Context) string {
	return llm.BaseURL(ctx, func(k, d string) (string, error) { return r.DB.GetSetting(ctx, k, d) }, r.Cfg.OllamaHost)
}

// pyISO is datetime.now(timezone.utc).isoformat().
func pyISO(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000000-07:00") }

// Run is run_pipeline: score, then summarize, recorded in pipeline_runs. false = another
// process holds the lock and this run was skipped.
func (r *Runner) Run(ctx context.Context) (bool, error) {
	pool := r.DB.Pool()
	lock, held, err := r.DB.TryLock(ctx)
	if err != nil {
		return false, err
	}
	if !held {
		r.Log.Info("Pipeline already running in another process — skipping")
		_, err := pool.Exec(ctx, "INSERT INTO pipeline_runs (finished_at, skipped) VALUES (now(), true)")
		return false, err
	}
	defer func() {
		if err := lock.Unlock(context.WithoutCancel(ctx)); err != nil {
			r.Log.Warn("advisory unlock failed", "err", err)
		}
	}()
	var runID int64
	if err := pool.QueryRow(ctx, "INSERT INTO pipeline_runs (started_at) VALUES (now()) RETURNING id").Scan(&runID); err != nil {
		return true, err
	}
	scored, err := r.ScoreNew(ctx)
	if err != nil {
		return true, err
	}
	summarized, err := r.SummarizeScored(ctx)
	if err != nil {
		return true, err
	}
	if _, err := pool.Exec(ctx, "UPDATE pipeline_runs SET finished_at=now(), scored_n=$1, summarized_n=$2 WHERE id=$3",
		scored, summarized, runID); err != nil {
		return true, err
	}
	if err := r.recordLLMError(ctx, scored, summarized); err != nil {
		return true, err
	}
	return true, r.DB.SetSetting(ctx, "last_pipeline_run_at", pyISO(time.Now()))
}

// recordLLMError is _record_llm_error: why the calls failed, or clear it once they work.
func (r *Runner) recordLLMError(ctx context.Context, scored, summarized int) error {
	if e := r.LLM.LastError(); e != nil && scored == 0 && summarized == 0 {
		// Python: json.dumps({**err, "at": ...}) — key order message, model, endpoint, at.
		b, _ := json.Marshal(struct {
			Message  string `json:"message"`
			Model    string `json:"model"`
			Endpoint string `json:"endpoint"`
			At       string `json:"at"`
		}{e.Message, e.Model, e.Endpoint, pyISO(time.Now())})
		return r.DB.SetSetting(ctx, "last_llm_error", pyJSONSpacing(string(b)))
	}
	if scored > 0 || summarized > 0 {
		return r.DB.SetSetting(ctx, "last_llm_error", "")
	}
	return nil
}

// pyJSONSpacing gives Go's compact JSON Python json.dumps' default ", " and ": " separators.
// Only for flat objects of strings whose content has been JSON-escaped already.
func pyJSONSpacing(s string) string {
	var b strings.Builder
	inStr, esc := false, false
	for _, c := range s {
		b.WriteRune(c)
		switch {
		case esc:
			esc = false
		case c == '\\' && inStr:
			esc = true
		case c == '"':
			inStr = !inStr
		case !inStr && (c == ',' || c == ':'):
			b.WriteRune(' ')
		}
	}
	return b.String()
}

// article is one article to score for one reader: Threshold is that reader's own for its feed.
type article struct {
	ID        int
	Title     string
	Snippet   *string
	Threshold *float64
}

// backlog is how far back a new follower's articles are scored: a feed followed today shows
// what it brought in the last days, not its whole history (each one is an LLM call).
const backlog = "3 days"

// pendingQuery is every (reader, article) pair still to score, oldest article first: each
// follower of the article's feed who has no score for it, for an article still new or one that
// came in shortly before they followed. 50 pairs per run, as there were 50 articles.
const pendingQuery = `SELECT fs.user_id, a.id, a.title, a.raw_snippet, fs.score_threshold
	FROM articles a JOIN feed_subscriptions fs ON fs.feed_id = a.feed_id
	WHERE NOT EXISTS (SELECT 1 FROM article_scores sc WHERE sc.user_id = fs.user_id AND sc.article_id = a.id)
	AND (a.status = 'new' OR a.created_at >= fs.created_at - interval '` + backlog + `')
	ORDER BY a.id, fs.user_id LIMIT 50`

// ScoreNew is score_new_articles, per reader: each follower of an article's feed gets their own
// score, against their own profile, votes and threshold. Batched per reader, with fallbacks.
// It returns how many (reader, article) scores it stored.
func (r *Runner) ScoreNew(ctx context.Context) (int, error) {
	pool := r.DB.Pool()
	rows, err := pool.Query(ctx, pendingQuery)
	if err != nil {
		return 0, err
	}
	byReader := map[int][]article{}
	var readers []int
	for rows.Next() {
		var uid int
		var a article
		if err := rows.Scan(&uid, &a.ID, &a.Title, &a.Snippet, &a.Threshold); err != nil {
			rows.Close()
			return 0, err
		}
		if _, seen := byReader[uid]; !seen {
			readers = append(readers, uid)
		}
		byReader[uid] = append(byReader[uid], a)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(readers) == 0 {
		return 0, err
	}

	model, base := r.ModelFor(ctx, "scoring"), r.BaseURL(ctx)
	vocab, err := topics.Vocabulary(ctx, pool, 30)
	if err != nil {
		return 0, err
	}
	ruleMap, err := topics.Rules(ctx, pool)
	if err != nil {
		return 0, err
	}
	overrides, err := prompts.LoadOverrides(ctx, r.DB.GetSetting)
	if err != nil {
		return 0, err
	}
	var kindVocab []string // nil = the built-in set, as Python's `or None`
	for _, k := range prompts.ParseKinds(overrides["kinds"]) {
		kindVocab = append(kindVocab, k.Slug)
	}
	threshold := r.Cfg.ScoreThreshold
	if s := r.setting(ctx, "score_threshold"); s != "" {
		if v, err := strconv.ParseFloat(strings.TrimSpace(s), 64); err == nil {
			threshold = v
		}
	}

	scored := 0
	for _, uid := range readers {
		var profile *string // no preferences row: an empty profile, as before
		if err := pool.QueryRow(ctx, "SELECT profile_text FROM preferences WHERE user_id = $1", uid).Scan(&profile); err != nil &&
			!errors.Is(err, pgx.ErrNoRows) {
			return scored, err
		}
		aff, err := affinity.TopicAffinity(ctx, pool, uid)
		if err != nil {
			return scored, err
		}
		kindAff, err := affinity.KindAffinity(ctx, pool, uid)
		if err != nil {
			return scored, err
		}
		reader := scoring{uid: uid, profile: deref(profile), model: model, base: base, vocab: vocab, overrides: overrides,
			rules: ruleMap, threshold: threshold, aff: aff, kindAff: kindAff, kindVocab: kindVocab}
		scored += r.scoreFor(ctx, reader, byReader[uid])
	}
	return scored, nil
}

// scoring is what one reader's scores are made with.
type scoring struct {
	uid              int
	profile          string
	model, base      string
	vocab, kindVocab []string
	overrides        prompts.Overrides
	rules            map[string]topics.Rule
	threshold        float64
	aff, kindAff     map[string]float64
}

// scoreFor scores one reader's articles in batches; it returns how many it stored.
func (r *Runner) scoreFor(ctx context.Context, sc scoring, arts []article) int {
	profile, model, base, vocab, overrides := sc.profile, sc.model, sc.base, sc.vocab, sc.overrides
	scored := 0
	size := r.Cfg.ScoringBatchSize
	for start := 0; start < len(arts); start += size {
		chunk := arts[start:min(start+size, len(arts))]
		var results map[int]map[string]any
		if len(chunk) > 1 {
			results = r.scoreBatch(ctx, chunk, profile, model, base, vocab, overrides)
			if results == nil {
				r.Log.Warn(fmt.Sprintf("Batch scoring unusable for %d articles — falling back to one call each", len(chunk)))
			}
		}
		if results == nil {
			results = r.scoreIndividually(ctx, chunk, profile, model, base, vocab, overrides)
		}
		for _, a := range chunk {
			res, ok := results[a.ID]
			if !ok {
				r.Log.Warn(fmt.Sprintf("Scoring skipped for article id=%d (no LLM response)", a.ID))
				continue
			}
			if err := r.persistScore(ctx, sc, a, res); err != nil {
				r.Log.Error(fmt.Sprintf("Error scoring article id=%d for user %d: %v", a.ID, sc.uid, err))
				continue
			}
			scored++
		}
	}
	return scored
}

func (r *Runner) snippet(a article) string {
	if a.Snippet == nil {
		return ""
	}
	rs := []rune(*a.Snippet)
	if len(rs) > r.Cfg.ScoringSnippetChars {
		rs = rs[:r.Cfg.ScoringSnippetChars]
	}
	return string(rs)
}

// scoreBatch is _score_batch: one call for the chunk, or nil when the reply is unusable,
// partial, or any row lacks topics.
func (r *Runner) scoreBatch(ctx context.Context, chunk []article, profile, model, base string, vocab []string, o prompts.Overrides) map[int]map[string]any {
	items := make([]prompts.Item, len(chunk))
	wanted := map[int]bool{}
	for i, a := range chunk {
		items[i] = prompts.Item{ID: a.ID, Title: a.Title, Snippet: r.snippet(a)}
		wanted[a.ID] = true
	}
	_, reply, ok := r.LLM.Generate(ctx, prompts.BatchScoring(profile, items, vocab, o), model, true, base, "scoring (batch)")
	if !ok || reply == nil {
		return nil
	}
	list, isList := reply["results"].([]any)
	if !isList {
		return nil
	}
	out := map[int]map[string]any{}
	for _, it := range list {
		row, isMap := it.(map[string]any)
		if !isMap {
			continue
		}
		id, okID := pyInt(row["id"])
		if okID && wanted[id] {
			out[id] = row
		}
	}
	if len(out) != len(wanted) {
		return nil
	}
	untagged := 0
	for _, row := range out {
		if !LLMBool(row["topics"]) {
			untagged++
		}
	}
	if untagged > 0 {
		r.Log.Info(fmt.Sprintf("Batch reply omitted topics for %d/%d articles; rescoring individually", untagged, len(wanted)))
		return nil
	}
	return out
}

func (r *Runner) scoreIndividually(ctx context.Context, chunk []article, profile, model, base string, vocab []string, o prompts.Overrides) map[int]map[string]any {
	out := map[int]map[string]any{}
	for _, a := range chunk {
		_, reply, ok := r.LLM.Generate(ctx, prompts.Scoring(profile, a.Title, r.snippet(a), vocab, o), model, true, base, "scoring")
		if ok && reply != nil {
			out[a.ID] = reply
		}
	}
	return out
}

// persistScore is _persist_score for one reader: affinity replaces the model's score where the
// reader has a record, then the admin topic rules, then the reader's threshold decides hidden or
// scored. The score is theirs (article_scores); the article moves on once it is decided.
func (r *Runner) persistScore(ctx context.Context, sc scoring, a article, res map[string]any) error {
	rules, globalThreshold, aff, kindAff, kindVocab := sc.rules, sc.threshold, sc.aff, sc.kindAff, sc.kindVocab
	raw, present := res["score"]
	if !present {
		raw = 0.5
	}
	s, ok := pyFloat(raw)
	if !ok {
		return fmt.Errorf("could not convert score to float: %v", raw)
	}
	score := max(0.0, min(1.0, s))
	reason := ""
	if v, present := res["reason"]; present {
		reason = pyStrValue(v)
	}
	artTopics := topics.Normalize(res["topics"])
	kind := prompts.NormalizeKind(res["kind"], kindVocab)

	score, learned := affinity.Adjust(score, artTopics, aff, kind, kindAff)
	if learned != "" {
		reason = strings.TrimSpace(learned + ". " + reason)
	}
	score, muted, note := topics.ApplyRules(score, artTopics, rules)
	if note != "" {
		reason = strings.TrimSpace(note + ". " + reason)
	}
	threshold := globalThreshold
	if a.Threshold != nil {
		threshold = *a.Threshold
	}
	status := "scored"
	if muted || score < threshold {
		status = "hidden"
	}
	var topicsArg any // `article_topics or None`
	if len(artTopics) > 0 {
		topicsArg = artTopics
	}
	tx, err := r.DB.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO article_scores (user_id, article_id, score, score_reason, status, topics, kind)
			VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (user_id, article_id) DO UPDATE SET score = EXCLUDED.score,
			score_reason = EXCLUDED.score_reason, status = EXCLUDED.status, topics = EXCLUDED.topics, kind = EXCLUDED.kind,
			scored_at = now()`, []any{sc.uid, a.ID, score, reason, status, topicsArg, kind}},
		// The article's own score/topics/kind are its first follower's (or the first made): the
		// topic filters and the admin statistics read them.
		{`UPDATE articles a SET score = $2, score_reason = $3, topics = $4, kind = $5 WHERE a.id = $1
			AND (a.score IS NULL OR $6 = (SELECT MIN(user_id) FROM feed_subscriptions WHERE feed_id = a.feed_id))`,
			[]any{a.ID, score, reason, topicsArg, kind, sc.uid}},
		{`UPDATE articles SET topics = COALESCE(topics, $2), kind = COALESCE(kind, $3) WHERE id = $1`,
			[]any{a.ID, topicsArg, kind}},
		// Wanted by anyone: summarize it. Hidden: once every follower has scored it.
		{`UPDATE articles a SET status = CASE WHEN EXISTS (SELECT 1 FROM article_scores s
				WHERE s.article_id = a.id AND s.status = 'scored') THEN 'scored' ELSE 'hidden' END
			WHERE a.id = $1 AND (
				(a.status IN ('new', 'hidden') AND EXISTS (SELECT 1 FROM article_scores s WHERE s.article_id = a.id AND s.status = 'scored'))
				OR (a.status = 'new' AND NOT EXISTS (SELECT 1 FROM feed_subscriptions fs WHERE fs.feed_id = a.feed_id
					AND NOT EXISTS (SELECT 1 FROM article_scores s WHERE s.article_id = a.id AND s.user_id = fs.user_id))))`,
			[]any{a.ID}},
	} {
		if _, err := tx.Exec(ctx, st.sql, st.args...); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	r.Log.Info(fmt.Sprintf("Scored article id=%d for user %d score=%.2f status=%s", a.ID, sc.uid, score, status))
	return nil
}
