package web

// Reading: the removed Python api/articles.py over repo/articles.py. Article rows are shared; their score
// and whether they are hidden are each reader's (article_scores), as are read, saved, dismissed and
// opinion (user_article_state); a reader sees the feeds they follow. Every query takes the reader as $1.

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"

	"github.com/sxntixgo/news/worker-go/internal/extract"
)

func (s *Server) articleRoutes(a func(string, string, int, func(*ctx))) {
	a(get, "/articles", authed, s.listArticles)
	a(get, "/articles/{id}", authed, s.getArticle)
	a(post, "/articles/{id}/save", authed, s.stateChange(toggleSaved))
	a(post, "/articles/{id}/dismiss", authed, s.stateChange(dismissOne))
	a(post, "/articles/{id}/read", authed, s.stateChange(markRead))
	a(post, "/articles/{id}/vote", authed, s.vote)
	a(get, "/search", authed, s.search)
	a(post, "/articles/dismiss-all", authed, s.dismissAll)
	a(get, "/export", authed, s.export)
}

const (
	defaultLimit = 50
	maxLimit     = 200
	boost        = 0.15
)

// pyIntArg is int() on a query argument: optional sign and surrounding whitespace allowed.
func pyIntArg(raw string) (int, bool) {
	n, err := strconv.Atoi(strings.ReplaceAll(strip(raw), "_", ""))
	return n, err == nil
}

func (c *ctx) arg(key string) string { return c.r.URL.Query().Get(key) }

func (c *ctx) limit() int {
	raw := c.arg("limit")
	if raw == "" {
		return defaultLimit
	}
	n, ok := pyIntArg(raw)
	if !ok {
		return defaultLimit
	}
	return max(1, min(maxLimit, n))
}

func (c *ctx) offset() int {
	raw := c.arg("offset")
	if raw == "" {
		return 0
	}
	n, ok := pyIntArg(raw)
	if !ok {
		return 0
	}
	return max(0, n)
}

// isDigits is str.isdigit() after strip(): the feed/folder filters ignore anything else.
func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if !unicode.IsDigit(r) {
			return false
		}
	}
	return true
}

func (c *ctx) idArg(key string) (int64, bool) {
	raw := strip(c.arg(key))
	if !isDigits(raw) {
		return 0, false
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	return n, err == nil
}

// ── the card ───────────────────────────────────────────────────────────────────

const cardCols = `a.id, a.url, a.title, a.summary, sc.score, sc.score_reason, sc.status, a.thumbnail_url,
	a.raw_snippet, a.clean_title, a.title_was_clickbait, a.feed_id, a.topics,
	s.read_at, s.saved_at, s.opinion, s.dismissed_at, substr(a.full_text, 1, 400)`

const cardFrom = ` FROM articles a LEFT JOIN article_scores sc ON sc.article_id = a.id AND sc.user_id = $1
	LEFT JOIN user_article_state s ON s.article_id = a.id AND s.user_id = $1`

// shown: this reader wants it (their score passed their threshold) and its summary is made.
// following: it is from a feed this reader follows. Both over cardFrom's aliases.
const (
	shown     = `(sc.status = 'scored' AND a.status = 'summarized')`
	following = `a.feed_id IN (SELECT feed_id FROM feed_subscriptions WHERE user_id = $1)`
)

type card struct {
	ID                             int64
	URL, Title                     *string
	Summary                        *string
	Score                          *float64
	ScoreReason, Status, Thumbnail *string
	RawSnippet, CleanTitle         *string
	WasClickbait                   *bool
	FeedID                         *int64
	Topics                         []string
	ReadAt, SavedAt                *time.Time
	Opinion                        *string
	DismissedAt                    *time.Time
	FullTextHead                   *string
	PublishedAt                    *time.Time // only on the paged list (Python's card select lacks it)
	Duplicates                     int64
}

func (k *card) dest() []any {
	return []any{&k.ID, &k.URL, &k.Title, &k.Summary, &k.Score, &k.ScoreReason, &k.Status, &k.Thumbnail,
		&k.RawSnippet, &k.CleanTitle, &k.WasClickbait, &k.FeedID, &k.Topics,
		&k.ReadAt, &k.SavedAt, &k.Opinion, &k.DismissedAt, &k.FullTextHead}
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func ptr[T any](p *T) any {
	if p == nil {
		return nil
	}
	return *p
}

// serialize is serializers.article: the card through the presenters.
func (k *card) serialize(declickbait bool) map[string]any {
	shown, original := resolveTitle(deref(k.Title), k.CleanTitle, k.WasClickbait, declickbait)
	topics := k.Topics
	if topics == nil {
		topics = []string{}
	}
	return map[string]any{
		"id":              k.ID,
		"url":             ptr(k.URL),
		"title":           shown,
		"original_title":  original,
		"summary":         ptr(k.Summary),
		"score":           ptr(k.Score),
		"score_reason":    ptr(k.ScoreReason),
		"hidden":          deref(k.Status) == "hidden",
		"topics":          topics,
		"kind":            nil, // the card select never read kind; Python sends null
		"feed_id":         ptr(k.FeedID),
		"thumbnail_url":   ptr(k.Thumbnail),
		"reading_time":    readingTime(deref(k.FullTextHead) + " " + deref(k.RawSnippet)),
		"published_at":    iso(k.PublishedAt),
		"duplicate_count": k.Duplicates,
		"state": map[string]any{
			"read":      k.ReadAt != nil,
			"saved":     k.SavedAt != nil,
			"dismissed": k.DismissedAt != nil,
			"opinion":   ptr(k.Opinion),
		},
	}
}

func (s *Server) getCard(ctx context.Context, uid, id int64) *card {
	var k card
	err := s.DB.QueryRow(ctx, "SELECT "+cardCols+cardFrom+" WHERE a.id = $2", uid, id).Scan(k.dest()...)
	if err == pgx.ErrNoRows {
		return nil
	}
	must(err)
	return &k
}

func (s *Server) articleExists(ctx context.Context, id int64) bool {
	var one int
	return s.DB.QueryRow(ctx, "SELECT 1 FROM articles WHERE id = $1", id).Scan(&one) == nil
}

// ── the list ───────────────────────────────────────────────────────────────────

const hiddenTopics = `(SELECT COALESCE(array_agg(topic), '{}') FROM user_topic_prefs WHERE user_id = $1 AND stance = 'hide')`
const boostedTopics = `(SELECT COALESCE(array_agg(topic), '{}') FROM user_topic_prefs WHERE user_id = $1 AND stance = 'more')`

type listFilter struct {
	hidden, saved, dismissed bool
	feedID, folderID         *int64
	topic                    string
}

func (c *ctx) listFilter() listFilter {
	f := listFilter{hidden: c.arg("hidden") == "1", saved: c.arg("saved") == "1", dismissed: c.arg("dismissed") == "1",
		topic: strip(c.arg("topic"))}
	if id, ok := c.idArg("feed"); ok {
		f.feedID = &id
	}
	if id, ok := c.idArg("folder"); ok {
		f.folderID = &id
	}
	return f
}

// visibleFor is which articles a list holds for this reader: what they want, what they hid, or
// for Saved both. Saved also keeps articles of feeds they no longer follow; the rest don't.
func visibleFor(f listFilter) string {
	if f.saved && !f.hidden { // saved is saved, whoever scored it: its summary is all it needs
		return "(a.status IN ('summarized', 'hidden') OR sc.status = 'hidden')"
	}
	if f.hidden {
		return "sc.status = 'hidden' AND " + following
	}
	return shown + " AND " + following
}

// inFolder is this reader's folder (the arg placeholder) as a filter on a.feed_id.
func inFolder(placeholder string) string {
	return "a.feed_id IN (SELECT feed_id FROM feed_subscriptions WHERE user_id = $1 AND folder_id = " + placeholder + ")"
}

func (s *Server) listArticles(c *ctx) {
	ctx := c.Context()
	f := c.listFilter()
	limit, offset := c.limit(), c.offset()
	args := []any{c.userID}
	arg := func(v any) string { args = append(args, v); return "$" + strconv.Itoa(len(args)) }
	where := []string{visibleFor(f)}
	if !f.saved {
		if f.dismissed {
			where = append(where, "s.dismissed_at IS NOT NULL")
		} else {
			where = append(where, "s.dismissed_at IS NULL")
		}
	}
	if f.topic != "" {
		where = append(where, arg(f.topic)+" = ANY(a.topics)")
	} else {
		where = append(where, "NOT (COALESCE(a.topics, '{}') && "+hiddenTopics+")")
	}
	if f.saved {
		where = append(where, "s.saved_at IS NOT NULL")
	}
	if f.feedID != nil {
		where = append(where, "a.feed_id = "+arg(*f.feedID))
	}
	if f.folderID != nil {
		where = append(where, inFolder(arg(*f.folderID)))
	}
	sortByScore := c.arg("sort") != "" && c.arg("sort") != "date"
	cluster := "COALESCE(a.cluster_id, CAST(a.id AS TEXT))"
	effective := fmt.Sprintf("(COALESCE(sc.score, 0) + (CASE WHEN COALESCE(a.topics, '{}') && %s THEN %v ELSE 0 END))", boostedTopics, boost)
	within := "a.published_at DESC NULLS LAST, a.id DESC"
	outer := "published_at DESC NULLS LAST, id DESC"
	if sortByScore {
		within = effective + " DESC, a.published_at DESC NULLS LAST, a.id DESC"
		outer = "effective_score DESC, published_at DESC NULLS LAST, id DESC"
	}
	q := "SELECT * FROM (SELECT DISTINCT ON (" + cluster + ") " + cardCols +
		", a.published_at, " + effective + " AS effective_score, count(*) OVER (PARTITION BY " + cluster + ") - 1 AS duplicate_count" +
		cardFrom + " WHERE " + strings.Join(where, " AND ") +
		" ORDER BY " + cluster + ", " + within + ") collapsed ORDER BY " + outer +
		" LIMIT " + arg(limit) + " OFFSET " + arg(offset)
	rows, err := s.DB.Query(ctx, q, args...)
	must(err)
	defer rows.Close()
	dc := s.declickbait(ctx)
	out := []map[string]any{}
	for rows.Next() {
		var k card
		var eff float64
		must(rows.Scan(append(k.dest(), &k.PublishedAt, &eff, &k.Duplicates)...))
		out = append(out, k.serialize(dc))
	}
	must(rows.Err())
	var next any
	if len(out) == limit {
		next = offset + limit
	}
	var diag any
	if offset == 0 && len(out) == 0 {
		diag = s.diagnose(ctx, c.userID)
	}
	c.json(map[string]any{"articles": out, "next_offset": next, "diagnosis": diag})
}

// ── one article ────────────────────────────────────────────────────────────────

func markRead(ctx context.Context, q querier, uid, id int64) {
	_, err := q.Exec(ctx, `INSERT INTO user_article_state (user_id, article_id, read_at) VALUES ($1, $2, now())
		ON CONFLICT (user_id, article_id) DO UPDATE SET read_at = COALESCE(user_article_state.read_at, now())`, uid, id)
	must(err)
}

func toggleSaved(ctx context.Context, q querier, uid, id int64) {
	_, err := q.Exec(ctx, `INSERT INTO user_article_state (user_id, article_id, saved_at) VALUES ($1, $2, now())
		ON CONFLICT (user_id, article_id) DO UPDATE SET saved_at =
		CASE WHEN user_article_state.saved_at IS NULL THEN now() ELSE NULL END`, uid, id)
	must(err)
}

func dismissOne(ctx context.Context, q querier, uid, id int64) {
	_, err := q.Exec(ctx, `INSERT INTO user_article_state (user_id, article_id, dismissed_at) VALUES ($1, $2, now())
		ON CONFLICT (user_id, article_id) DO UPDATE SET dismissed_at = now()`, uid, id)
	must(err)
}

func (s *Server) getArticle(c *ctx) {
	ctx := c.Context()
	id := c.intParam("id")
	if !s.articleExists(ctx, id) {
		c.error("No such article.", 404)
		return
	}
	markRead(ctx, s.DB, c.userID, id)
	k := s.getCard(ctx, c.userID, id)
	var title, fullText, rawSnippet, feedContent *string
	var asides []byte
	must(s.DB.QueryRow(ctx, "SELECT title, full_text, raw_snippet, feed_content, aside_spans FROM articles WHERE id = $1", id).
		Scan(&title, &fullText, &rawSnippet, &feedContent, &asides))
	// WithoutStub: articles stored before aggregator stubs were dropped at the source.
	description := strip(extract.WithoutStub(deref(rawSnippet)))
	body := extract.WithoutStub(deref(fullText))
	if body == "" {
		body = extract.WithoutStub(deref(feedContent))
	}
	content := cleanContent(body, deref(title), description)
	blocks, n := contentBlocks(content, s.contentFilterMode(ctx), asides)
	out := k.serialize(s.declickbait(ctx))
	out["blocks"] = blocks
	out["aside_count"] = n
	out["description"] = description
	c.json(out)
}

func (s *Server) stateChange(fn func(context.Context, querier, int64, int64)) func(*ctx) {
	return func(c *ctx) {
		ctx := c.Context()
		id := c.intParam("id")
		if !s.articleExists(ctx, id) {
			c.error("No such article.", 404)
			return
		}
		fn(ctx, s.DB, c.userID, id)
		c.json(s.getCard(ctx, c.userID, id).serialize(s.declickbait(ctx)))
	}
}

// voteValue is `value in (1, -1)`, where Python's 1 == 1.0 == True.
func voteValue(v any) (int, bool) {
	switch x := v.(type) {
	case bool:
		if x {
			return 1, true
		}
	case interface{ Float64() (float64, error) }:
		f, err := x.Float64()
		if err == nil && (f == 1 || f == -1) {
			return int(f), true
		}
	}
	return 0, false
}

func (s *Server) vote(c *ctx) {
	value, ok := voteValue(c.body()["value"])
	if !ok {
		c.error("value must be 1 or -1.", 400)
		return
	}
	s.stateChange(func(ctx context.Context, q querier, uid, id int64) {
		opinion := "disliked"
		if value == 1 {
			opinion = "liked"
		}
		_, err := q.Exec(ctx, `INSERT INTO votes (user_id, article_id, value, title_snapshot, summary_snapshot,
			topics_snapshot, kind_snapshot) SELECT $1, $2, $3, title, summary, topics, kind FROM articles WHERE id = $2`,
			uid, id, value)
		must(err)
		_, err = q.Exec(ctx, `INSERT INTO user_article_state (user_id, article_id, opinion) VALUES ($1, $2, $3)
			ON CONFLICT (user_id, article_id) DO UPDATE SET opinion = EXCLUDED.opinion`, uid, id, opinion)
		must(err)
	})(c)
}

// ── search, dismiss-all ────────────────────────────────────────────────────────

func (s *Server) search(c *ctx) {
	q := strip(c.arg("q"))
	if q == "" {
		c.error("q is required.", 400)
		return
	}
	ctx := c.Context()
	rows, err := s.DB.Query(ctx, "SELECT "+cardCols+cardFrom+` WHERE a.search_vector @@ websearch_to_tsquery('english', $2)
		AND (`+shown+` OR sc.status = 'hidden') AND (`+following+` OR s.saved_at IS NOT NULL)
		ORDER BY ts_rank(a.search_vector, websearch_to_tsquery('english', $2)) DESC LIMIT $3`, c.userID, q, c.limit())
	must(err)
	defer rows.Close()
	dc := s.declickbait(ctx)
	out := []map[string]any{}
	for rows.Next() {
		var k card
		must(rows.Scan(k.dest()...))
		out = append(out, k.serialize(dc))
	}
	must(rows.Err())
	c.json(map[string]any{"articles": out})
}

func (s *Server) dismissAll(c *ctx) {
	f := c.listFilter()
	args := []any{c.userID}
	arg := func(v any) string { args = append(args, v); return "$" + strconv.Itoa(len(args)) }
	where := []string{visibleFor(f)}
	if f.feedID != nil {
		where = append(where, "a.feed_id = "+arg(*f.feedID))
	}
	if f.folderID != nil {
		where = append(where, inFolder(arg(*f.folderID)))
	}
	if f.topic != "" {
		where = append(where, arg(f.topic)+" = ANY(a.topics)")
	}
	if f.saved {
		where = append(where, "EXISTS (SELECT 1 FROM user_article_state x WHERE x.article_id = a.id AND x.user_id = $1 AND x.saved_at IS NOT NULL)")
	}
	rows, err := s.DB.Query(c.Context(), `INSERT INTO user_article_state (user_id, article_id, dismissed_at)
		SELECT $1, a.id, now() FROM articles a LEFT JOIN article_scores sc ON sc.article_id = a.id AND sc.user_id = $1
		WHERE `+strings.Join(where, " AND ")+`
		ON CONFLICT (user_id, article_id) DO UPDATE SET dismissed_at = now() RETURNING article_id`, args...)
	must(err)
	n := 0
	for rows.Next() {
		n++
	}
	rows.Close()
	must(rows.Err())
	c.json(map[string]any{"dismissed": n})
}

// ── export ─────────────────────────────────────────────────────────────────────

var exportScopes = []string{"all", "liked", "saved"}

func (s *Server) export(c *ctx) {
	scope := c.arg("scope")
	if !c.r.URL.Query().Has("scope") {
		scope = "saved"
	}
	if !contains(exportScopes, scope) {
		c.error("scope must be one of: "+strings.Join(exportScopes, ", "), 400)
		return
	}
	data, n := s.buildZip(c.Context(), c.userID, scope)
	stamp := time.Now().UTC().Format("20060102")
	s.Log.Info("API export", "articles", n, "scope", scope)
	c.w.Header().Set("Content-Type", "application/zip")
	c.w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="betternews-%s-%s.zip"`, scope, stamp))
	c.w.WriteHeader(200)
	c.w.Write(data)
}

type exportRow struct {
	ID                              int64
	Title, CleanTitle, URL, Summary *string
	FullText                        *string
	PublishedAt                     *time.Time
	Score                           *float64
	Topics                          []string
	FeedTitle, FeedURL              *string
	SavedAt, ReadAt                 *time.Time
	Opinion                         *string
}

func (s *Server) buildZip(ctx context.Context, uid int64, scope string) ([]byte, int) {
	cond := shown + " AND " + following
	switch scope {
	case "saved":
		cond = "s.saved_at IS NOT NULL"
	case "liked":
		cond = "s.opinion = 'liked'"
	}
	rows, err := s.DB.Query(ctx, `SELECT a.id, a.title, a.clean_title, a.url, a.summary, a.full_text, a.published_at,
		sc.score, a.topics, f.title, f.url, s.saved_at, s.read_at, s.opinion
		FROM articles a JOIN feeds f ON f.id = a.feed_id
		LEFT JOIN article_scores sc ON sc.article_id = a.id AND sc.user_id = $1
		LEFT JOIN user_article_state s ON s.article_id = a.id AND s.user_id = $1
		WHERE s.dismissed_at IS NULL AND `+cond+` ORDER BY a.published_at DESC NULLS LAST`, uid)
	must(err)
	var list []exportRow
	for rows.Next() {
		var r exportRow
		must(rows.Scan(&r.ID, &r.Title, &r.CleanTitle, &r.URL, &r.Summary, &r.FullText, &r.PublishedAt, &r.Score,
			&r.Topics, &r.FeedTitle, &r.FeedURL, &r.SavedAt, &r.ReadAt, &r.Opinion))
		list = append(list, r)
	}
	rows.Close()
	must(rows.Err())
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	used := map[string]bool{}
	for _, r := range list {
		title := deref(r.CleanTitle)
		if title == "" {
			title = deref(r.Title)
		}
		name := slug(title, fmt.Sprintf("article-%d", r.ID))
		fname := fmt.Sprintf("%s-%d.md", name, r.ID)
		if used[fname] {
			fname = fmt.Sprintf("%s-%d-dup.md", name, r.ID)
		}
		used[fname] = true
		w, err := zw.Create(fname)
		must(err)
		w.Write([]byte(toMarkdown(r)))
	}
	if len(list) == 0 {
		w, _ := zw.Create("README.md")
		w.Write([]byte("# Nothing to export\n\nNo articles matched this scope.\n"))
	}
	must(zw.Close())
	return buf.Bytes(), len(list)
}

var (
	slugDrop  = regexp.MustCompile(`[^\p{L}\p{N}_\t-\r\x{1c}-\x{1f}\p{Z}\x{85}-]`)
	slugSpace = regexp.MustCompile(`[\t-\r\x{1c}-\x{1f}\p{Z}\x{85}_]+`)
)

// slug is export._slug: Python's \w is letters, digits (all Unicode) and underscore.
func slug(text, fallback string) string {
	s := strip(slugDrop.ReplaceAllString(strings.ToLower(text), ""))
	s = strings.Trim(runePrefix(slugSpace.ReplaceAllString(s, "-"), 60), "-")
	if s == "" {
		return fallback
	}
	return s
}

func yamlStr(s string) string {
	return `"` + strings.ReplaceAll(strings.ReplaceAll(s, `\`, `\\`), `"`, `\"`) + `"`
}

func yamlAny(v any) string {
	switch x := v.(type) {
	case nil:
		return `""`
	case bool:
		if x {
			return "true"
		}
		return "false"
	case float64:
		return pyFloatRepr(x)
	case time.Time:
		return iso(&x).(string)
	case string:
		return yamlStr(x)
	}
	return yamlStr(fmt.Sprint(v))
}

// pyFloatRepr is str(float): always a decimal point or exponent.
func pyFloatRepr(f float64) string {
	s := strconv.FormatFloat(f, 'g', -1, 64)
	if strings.ContainsAny(s, ".eEn") { // n: NaN/Inf
		if strings.Contains(s, "e") {
			mant, exp, _ := strings.Cut(s, "e")
			if exp[0] != '-' && exp[0] != '+' {
				exp = "+" + exp
			}
			if len(exp) == 2 {
				exp = exp[:1] + "0" + exp[1:]
			}
			return mant + "e" + exp
		}
		return s
	}
	return s + ".0"
}

func toMarkdown(r exportRow) string {
	title := deref(r.CleanTitle)
	if title == "" {
		title = deref(r.Title)
	}
	opt := func(p *string) any {
		if p == nil {
			return nil
		}
		return *p
	}
	front := []string{"---", "title: " + yamlAny(title)}
	if deref(r.CleanTitle) != "" && deref(r.CleanTitle) != deref(r.Title) {
		front = append(front, "original_title: "+yamlAny(opt(r.Title)))
	}
	feed := opt(r.FeedTitle)
	if deref(r.FeedTitle) == "" {
		feed = opt(r.FeedURL)
	}
	var published, score any
	if r.PublishedAt != nil {
		published = r.PublishedAt.UTC()
	}
	if r.Score != nil {
		score = *r.Score
	}
	var topics []string
	for _, t := range r.Topics {
		topics = append(topics, yamlAny(t))
	}
	front = append(front,
		"url: "+yamlAny(opt(r.URL)),
		"feed: "+yamlAny(feed),
		"published: "+yamlAny(published),
		"score: "+yamlAny(score),
		"topics: ["+strings.Join(topics, ", ")+"]",
		"saved: "+yamlAny(r.SavedAt != nil),
		"opinion: "+yamlAny(opt(r.Opinion)),
		"exported: "+yamlAny(time.Now().UTC()),
		"---", "", "# "+title, "")
	if deref(r.Summary) != "" {
		front = append(front, "> "+strings.ReplaceAll(*r.Summary, "\n", " "), "")
	}
	body := strip(deref(r.FullText))
	if body == "" {
		body = "_No full text was extracted for this article._"
	}
	front = append(front, body, "", "[Read the original]("+deref(r.URL)+")", "")
	return strings.Join(front, "\n")
}
