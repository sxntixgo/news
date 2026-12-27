package web

// The shared feed list (api/feeds.py, folders.py), per-reader topic stances and the status
// endpoints (api/meta.py). Every change to the shared list is admin-only; reading it is not.

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/sxntixgo/news/worker-go/internal/jobqueue"
	"github.com/sxntixgo/news/worker-go/internal/topics"
)

func (s *Server) feedRoutes(a func(string, string, int, func(*ctx))) {
	a(get, "/feeds", authed, s.sidebar)
	a(get, "/feeds/manage", authed, s.manageFeeds)
	a(post, "/feeds", admin, s.addFeed)
	a(del, "/feeds/{id}", admin, s.deleteFeed)
	a(post, "/feeds/{id}/folder", admin, s.fileFeed)
	a(post, "/feeds/{id}/pause", admin, s.setPaused(true))
	a(post, "/feeds/{id}/resume", admin, s.setPaused(false))
	a(post, "/feeds/{id}/threshold", admin, s.setThreshold)
	a(post, "/feeds/{id}/tags", admin, s.setTags)
	a(get, "/feeds/opml", authed, s.exportOPML)
	a(post, "/feeds/opml", admin, s.importOPML)

	a(get, "/folders", authed, s.listFolders)
	a(post, "/folders", admin, s.createFolder)
	a(post, "/folders/{id}/rename", admin, s.renameFolder)
	a(del, "/folders/{id}", admin, s.deleteFolder)

	a(get, "/topics", authed, s.listTopics)
	a(post, "/topics/<topic>/stance", authed, s.setStance)
	a(get, "/status", authed, s.status)
	a(post, "/poll", admin, s.poll)
	a(post, "/rescore-hidden", admin, s.rescoreHidden)
}

// ── tags ───────────────────────────────────────────────────────────────────────

// normalizeTags is tags.normalize: split on commas, trim, lowercase, dedupe, sort.
func normalizeTags(raw string) string {
	var seen []string
	for _, part := range strings.Split(raw, ",") {
		t := strings.ToLower(strip(part))
		if t != "" && !contains(seen, t) {
			seen = append(seen, t)
		}
	}
	sort.Strings(seen)
	return strings.Join(seen, ",")
}

func splitTags(raw *string) []string {
	out := []string{}
	if raw == nil {
		return out
	}
	for _, p := range strings.Split(*raw, ",") {
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

// ── sidebar ────────────────────────────────────────────────────────────────────

func (s *Server) sidebar(c *ctx) {
	ctx := c.Context()
	rows, err := s.DB.Query(ctx, `SELECT f.id, COALESCE(f.title, f.url), f.paused, f.tags, f.folder_id,
		SUM(CASE WHEN a.status = 'summarized' AND s.read_at IS NULL AND s.dismissed_at IS NULL THEN 1 ELSE 0 END)::int,
		SUM(CASE WHEN a.status = 'hidden' AND s.dismissed_at IS NULL THEN 1 ELSE 0 END)::int,
		SUM(CASE WHEN s.saved_at IS NOT NULL THEN 1 ELSE 0 END)::int,
		SUM(CASE WHEN a.status = 'summarized' AND s.dismissed_at IS NOT NULL THEN 1 ELSE 0 END)::int
		FROM feeds f LEFT JOIN articles a ON a.feed_id = f.id
		LEFT JOIN user_article_state s ON s.article_id = a.id AND s.user_id = $1
		GROUP BY f.id ORDER BY COALESCE(f.title, f.url)`, c.userID)
	must(err)
	feeds := []map[string]any{}
	var unread, hidden, saved, read int64
	for rows.Next() {
		var id int64
		var title string
		var paused *bool
		var tags *string
		var folder *int64
		var u, h, sv, rd *int64
		must(rows.Scan(&id, &title, &paused, &tags, &folder, &u, &h, &sv, &rd))
		n := func(p *int64) int64 {
			if p == nil {
				return 0
			}
			return *p
		}
		unread, hidden, saved, read = unread+n(u), hidden+n(h), saved+n(sv), read+n(rd)
		feeds = append(feeds, map[string]any{"id": id, "title": title, "unread": n(u), "hidden": n(h), "saved": n(sv), "read": n(rd),
			"paused": paused != nil && *paused, "tags": splitTags(tags), "folder_id": ptr(folder)})
	}
	rows.Close()
	must(rows.Err())
	folders := []map[string]any{}
	for _, f := range s.folders(ctx) {
		folders = append(folders, map[string]any{"id": f["id"], "name": f["name"]})
	}
	c.json(map[string]any{"feeds": feeds, "folders": folders, "unread": unread, "saved": saved, "hidden": hidden, "read": read})
}

// ── management ─────────────────────────────────────────────────────────────────

const feedCols = `id, url, title, last_polled_at, last_success_at, last_error, consecutive_failures, paused,
	score_threshold, tags, folder_id`

func scanFeed(row pgx.Row) (map[string]any, error) {
	var id int64
	var url string
	var title, lastError, tags *string
	var polled, success *time.Time
	var failures *int64
	var paused *bool
	var threshold *float64
	var folder *int64
	if err := row.Scan(&id, &url, &title, &polled, &success, &lastError, &failures, &paused, &threshold, &tags, &folder); err != nil {
		return nil, err
	}
	return map[string]any{"id": id, "url": url, "title": ptr(title), "paused": paused != nil && *paused,
		"last_polled_at": iso(polled), "last_success_at": iso(success), "last_error": ptr(lastError),
		"consecutive_failures": ptr(failures), "score_threshold": ptr(threshold), "tags": splitTags(tags),
		"folder_id": ptr(folder)}, nil
}

func (s *Server) feed(ctx context.Context, id int64) map[string]any {
	f, err := scanFeed(s.DB.QueryRow(ctx, "SELECT "+feedCols+" FROM feeds WHERE id = $1", id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	must(err)
	return f
}

func (s *Server) allFeeds(ctx context.Context) []map[string]any {
	rows, err := s.DB.Query(ctx, "SELECT "+feedCols+" FROM feeds ORDER BY id")
	must(err)
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		f, err := scanFeed(rows)
		must(err)
		out = append(out, f)
	}
	must(rows.Err())
	return out
}

func (s *Server) manageFeeds(c *ctx) { c.json(map[string]any{"feeds": s.allFeeds(c.Context())}) }

func (s *Server) addFeed(c *ctx) {
	url := strip(str(c.body(), "url"))
	if url == "" {
		c.error("A feed URL is required.", 400)
		return
	}
	var id int64
	err := s.DB.QueryRow(c.Context(), "INSERT INTO feeds (url) VALUES ($1) ON CONFLICT (url) DO NOTHING RETURNING id", url).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		c.error("That feed is already subscribed.", 409)
		return
	}
	must(err)
	c.json(s.feed(c.Context(), id))
}

// withFeed answers 404 for an unknown feed, else runs fn and returns the feed.
func (s *Server) withFeed(c *ctx, fn func(id int64) bool) {
	id := c.intParam("id")
	if s.feed(c.Context(), id) == nil {
		c.error("No such feed.", 404)
		return
	}
	if fn(id) {
		c.json(s.feed(c.Context(), id))
	}
}

func (s *Server) deleteFeed(c *ctx) {
	id := c.intParam("id")
	if s.feed(c.Context(), id) == nil {
		c.error("No such feed.", 404)
		return
	}
	_, err := s.DB.Exec(c.Context(), "DELETE FROM feeds WHERE id = $1", id)
	must(err)
	s.deleteEvent(c.r, c.userID, "feed.delete", "feed:"+strconv.FormatInt(id, 10))
	c.json(map[string]any{"deleted": id})
}

func (s *Server) setPaused(paused bool) func(*ctx) {
	return func(c *ctx) {
		s.withFeed(c, func(id int64) bool {
			_, err := s.DB.Exec(c.Context(), "UPDATE feeds SET paused = $1, consecutive_failures = 0 WHERE id = $2", paused, id)
			must(err)
			return true
		})
	}
}

func (s *Server) fileFeed(c *ctx) {
	s.withFeed(c, func(id int64) bool {
		raw, present := c.body()["folder_id"]
		var folder *int64
		if present && raw != nil {
			n, ok := jsonInt(raw)
			if !ok || s.folder(c.Context(), n) == nil {
				c.error("No such folder.", 404)
				return false
			}
			folder = &n
		}
		_, err := s.DB.Exec(c.Context(), "UPDATE feeds SET folder_id = $1 WHERE id = $2", folder, id)
		must(err)
		return true
	})
}

// jsonInt is isinstance(v, int): an integral JSON number (and, as in Python, a bool).
func jsonInt(v any) (int64, bool) {
	switch x := v.(type) {
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case interface{ Int64() (int64, error) }:
		n, err := x.Int64()
		return n, err == nil
	}
	return 0, false
}

// pyFloat is float(v) on a decoded JSON value.
func pyFloat(v any) (float64, bool) {
	switch x := v.(type) {
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case interface{ Float64() (float64, error) }:
		f, err := x.Float64()
		return f, err == nil
	case string:
		s := strings.ToLower(strip(strings.ReplaceAll(x, "_", "")))
		switch s {
		case "inf", "+inf", "infinity", "+infinity", "-inf", "-infinity", "nan", "+nan", "-nan":
			f, err := strconv.ParseFloat(s, 64)
			return f, err == nil
		}
		f, err := strconv.ParseFloat(s, 64)
		return f, err == nil
	}
	return 0, false
}

func (s *Server) setThreshold(c *ctx) {
	s.withFeed(c, func(id int64) bool {
		raw := c.body()["threshold"]
		var value *float64
		if raw != nil && raw != "" {
			f, ok := pyFloat(raw)
			if !ok {
				c.error("threshold must be a number between 0 and 1, or null.", 400)
				return false
			}
			if !(f >= 0 && f <= 1) {
				c.error("threshold must be between 0 and 1.", 400)
				return false
			}
			value = &f
		}
		_, err := s.DB.Exec(c.Context(), "UPDATE feeds SET score_threshold = $1 WHERE id = $2", value, id)
		must(err)
		return true
	})
}

func (s *Server) setTags(c *ctx) {
	s.withFeed(c, func(id int64) bool {
		raw := ""
		switch v := c.body()["tags"].(type) {
		case string:
			raw = v
		case []any:
			parts := make([]string, len(v))
			for i, t := range v {
				parts[i] = pyStrAny(t)
			}
			raw = strings.Join(parts, ",")
		}
		var stored *string
		if n := normalizeTags(raw); n != "" {
			stored = &n
		}
		_, err := s.DB.Exec(c.Context(), "UPDATE feeds SET tags = $1 WHERE id = $2", stored, id)
		must(err)
		return true
	})
}

// ── OPML ───────────────────────────────────────────────────────────────────────

// htmlEscape is Python's html.escape(s, quote=True).
func htmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#x27;").Replace(s)
}

func (s *Server) exportOPML(c *ctx) {
	var lines []string
	for _, f := range s.allFeeds(c.Context()) {
		label, _ := f["title"].(string)
		if label == "" {
			label = f["url"].(string)
		}
		lines = append(lines, fmt.Sprintf(`      <outline type="rss" text="%s" title="%s" xmlUrl="%s"/>`,
			htmlEscape(label), htmlEscape(label), htmlEscape(f["url"].(string))))
	}
	body := "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\">\n  <head><title>Better News feeds</title></head>\n  <body>\n" +
		strings.Join(lines, "\n") + "\n  </body>\n</opml>\n"
	c.w.Header().Set("Content-Type", "text/x-opml; charset=utf-8")
	c.w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="betternews-feeds-%s.opml"`, time.Now().UTC().Format("20060102")))
	c.w.WriteHeader(200)
	io.WriteString(c.w, body)
}

// opmlURLs is opml.urls_from: every outline's xmlUrl, or an error worth showing.
func opmlURLs(data []byte) ([]string, error) {
	dec := xml.NewDecoder(strings.NewReader(string(data)))
	dec.Strict = true
	var urls []string
	root := false
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("invalid OPML: %v", err)
		}
		if se, ok := tok.(xml.StartElement); ok {
			root = true
			if se.Name.Local == "outline" && se.Name.Space == "" {
				for _, at := range se.Attr {
					if at.Name.Local == "xmlUrl" && at.Name.Space == "" && at.Value != "" {
						urls = append(urls, strip(at.Value))
					}
				}
			}
		}
	}
	if !root {
		return nil, fmt.Errorf("invalid OPML: no element found: line 1, column 0")
	}
	if len(urls) == 0 {
		return nil, fmt.Errorf("no feeds found in OPML")
	}
	return urls, nil
}

func (s *Server) importOPML(c *ctx) {
	if err := c.r.ParseMultipartForm(16 << 20); err != nil {
		c.error("Attach an OPML file as `file`.", 400)
		return
	}
	f, hdr, err := c.r.FormFile("file")
	if err != nil || hdr.Filename == "" {
		c.error("Attach an OPML file as `file`.", 400)
		return
	}
	defer f.Close()
	data, _ := io.ReadAll(f)
	urls, err := opmlURLs(data)
	if err != nil {
		c.error(err.Error(), 400)
		return
	}
	added := int64(0)
	for _, u := range urls {
		tag, err := s.DB.Exec(c.Context(), "INSERT INTO feeds (url) VALUES ($1) ON CONFLICT (url) DO NOTHING", u)
		must(err)
		added += tag.RowsAffected()
	}
	c.json(map[string]any{"added": added})
}

// ── folders ────────────────────────────────────────────────────────────────────

const folderSelect = `SELECT d.id, d.name, (SELECT count(*) FROM feeds f WHERE f.folder_id = d.id) FROM folders d`

func (s *Server) folders(ctx context.Context) []map[string]any {
	rows, err := s.DB.Query(ctx, folderSelect+" ORDER BY lower(d.name)")
	must(err)
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, n int64
		var name string
		must(rows.Scan(&id, &name, &n))
		out = append(out, map[string]any{"id": id, "name": name, "feeds": n})
	}
	must(rows.Err())
	return out
}

func (s *Server) folder(ctx context.Context, id int64) map[string]any {
	var n int64
	var name string
	err := s.DB.QueryRow(ctx, folderSelect+" WHERE d.id = $1", id).Scan(&id, &name, &n)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	must(err)
	return map[string]any{"id": id, "name": name, "feeds": n}
}

func folderName(b map[string]any) string {
	v, ok := b["name"]
	if !ok || !truthy(v) {
		return ""
	}
	return strip(pyStrAny(v))
}

func isUniqueViolation(err error) bool {
	var pe *pgconn.PgError
	return errors.As(err, &pe) && pe.Code == "23505"
}

func (s *Server) listFolders(c *ctx) { c.json(map[string]any{"folders": s.folders(c.Context())}) }

func (s *Server) createFolder(c *ctx) {
	name := folderName(c.body())
	if name == "" {
		c.error("A folder needs a name.", 400)
		return
	}
	var id int64
	err := s.DB.QueryRow(c.Context(), "INSERT INTO folders (name) VALUES ($1) RETURNING id", name).Scan(&id)
	if isUniqueViolation(err) {
		c.error("There is already a folder called "+name+".", 409)
		return
	}
	must(err)
	c.json(s.folder(c.Context(), id))
}

func (s *Server) renameFolder(c *ctx) {
	id := c.intParam("id")
	if s.folder(c.Context(), id) == nil {
		c.error("No such folder.", 404)
		return
	}
	name := folderName(c.body())
	if name == "" {
		c.error("A folder needs a name.", 400)
		return
	}
	_, err := s.DB.Exec(c.Context(), "UPDATE folders SET name = $1 WHERE id = $2", name, id)
	if isUniqueViolation(err) {
		c.error("There is already a folder called "+name+".", 409)
		return
	}
	must(err)
	c.json(s.folder(c.Context(), id))
}

func (s *Server) deleteFolder(c *ctx) {
	id := c.intParam("id")
	if s.folder(c.Context(), id) == nil {
		c.error("No such folder.", 404)
		return
	}
	_, err := s.DB.Exec(c.Context(), "DELETE FROM folders WHERE id = $1", id)
	must(err)
	s.deleteEvent(c.r, c.userID, "folder.delete", "folder:"+strconv.FormatInt(id, 10))
	c.json(map[string]any{"deleted": id})
}

// ── topics (per reader) ────────────────────────────────────────────────────────

func (s *Server) listTopics(c *ctx) {
	rows, err := s.DB.Query(c.Context(), `
		WITH mine AS (
			SELECT t.topic, COUNT(*) FILTER (WHERE v.value = 1) AS likes, COUNT(*) FILTER (WHERE v.value = -1) AS dislikes
			FROM votes v JOIN articles a ON a.id = v.article_id CROSS JOIN LATERAL unnest(a.topics) AS t(topic)
			WHERE v.user_id = $1 GROUP BY t.topic),
		seen AS (
			SELECT t.topic, COUNT(*) AS articles FROM articles a CROSS JOIN LATERAL unnest(a.topics) AS t(topic)
			GROUP BY t.topic)
		SELECT seen.topic, seen.articles, COALESCE(mine.likes, 0), COALESCE(mine.dislikes, 0), p.stance
		FROM seen LEFT JOIN mine ON mine.topic = seen.topic
		LEFT JOIN user_topic_prefs p ON p.topic = seen.topic AND p.user_id = $1
		ORDER BY (COALESCE(mine.likes, 0) + COALESCE(mine.dislikes, 0)) DESC, seen.articles DESC
		LIMIT 40`, c.userID)
	must(err)
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var topic string
		var articles, likes, dislikes int64
		var stance *string
		must(rows.Scan(&topic, &articles, &likes, &dislikes, &stance))
		out = append(out, map[string]any{"topic": topic, "stance": ptr(stance), "articles": articles,
			"likes": likes, "dislikes": dislikes})
	}
	must(rows.Err())
	c.json(map[string]any{"topics": out})
}

func (s *Server) setStance(c *ctx) {
	topic := c.params["topic"]
	stance := c.body()["stance"]
	slug := topics.Normalize([]any{topic})
	if len(slug) == 0 {
		c.error("Topic is required.", 400)
		return
	}
	var err error
	switch st := stance.(type) {
	case nil:
		_, err = s.DB.Exec(c.Context(), "DELETE FROM user_topic_prefs WHERE user_id = $1 AND topic = $2", c.userID, slug[0])
	case string:
		if st != "more" && st != "hide" {
			c.error("Stance must be one of more, hide.", 400)
			return
		}
		_, err = s.DB.Exec(c.Context(), `INSERT INTO user_topic_prefs (user_id, topic, stance) VALUES ($1, $2, $3)
			ON CONFLICT (user_id, topic) DO UPDATE SET stance = EXCLUDED.stance`, c.userID, slug[0], st)
	default:
		c.error("Stance must be one of more, hide.", 400)
		return
	}
	must(err)
	c.json(map[string]any{"topic": topic, "stance": stance})
}

// ── status, poll ───────────────────────────────────────────────────────────────

func (s *Server) highScoreNotify() float64 {
	if v, err := strconv.ParseFloat(strip(s.Getenv("HIGH_SCORE_NOTIFY")), 64); err == nil {
		return v
	}
	return 0.8
}

func (s *Server) status(c *ctx) {
	ctx := c.Context()
	counts := map[string]int64{}
	rows, err := s.DB.Query(ctx, "SELECT status, count(*) FROM articles GROUP BY status")
	must(err)
	for rows.Next() {
		var st *string
		var n int64
		must(rows.Scan(&st, &n))
		counts[deref(st)] = n
	}
	rows.Close()
	must(rows.Err())
	notify := []map[string]any{}
	if s.setting(ctx, "notify_high_score", "") == "1" {
		rows, err := s.DB.Query(ctx, `SELECT a.id, a.title, a.clean_title, a.score FROM articles a
			LEFT JOIN user_article_state s ON s.article_id = a.id AND s.user_id = $1
			WHERE a.status = 'summarized' AND a.score >= $2 AND s.read_at IS NULL AND s.dismissed_at IS NULL
			AND s.notified_at IS NULL ORDER BY a.score DESC LIMIT 5`, c.userID, s.highScoreNotify())
		must(err)
		var ids []int64
		for rows.Next() {
			var id int64
			var title, clean *string
			var score *float64
			must(rows.Scan(&id, &title, &clean, &score))
			t := ptr(clean)
			if deref(clean) == "" {
				t = ptr(title)
			}
			notify = append(notify, map[string]any{"id": id, "title": t, "score": ptr(score)})
			ids = append(ids, id)
		}
		rows.Close()
		must(rows.Err())
		for _, id := range ids {
			_, err := s.DB.Exec(ctx, `INSERT INTO user_article_state (user_id, article_id, notified_at) VALUES ($1, $2, now())
				ON CONFLICT (user_id, article_id) DO UPDATE SET notified_at = now()`, c.userID, id)
			must(err)
		}
	}
	var lastPoll *time.Time
	var feeds int64
	must(s.DB.QueryRow(ctx, "SELECT MAX(last_polled_at), (SELECT COUNT(*) FROM feeds) FROM feeds").Scan(&lastPoll, &feeds))
	var lastRun any
	if v := s.setting(ctx, "last_pipeline_run_at", ""); v != "" {
		lastRun = v
	}
	c.json(map[string]any{"high_score": notify, "last_poll_at": iso(lastPoll), "last_pipeline_run_at": lastRun,
		"feed_count": feeds, "article_counts": counts})
}

func (s *Server) poll(c *ctx) {
	s.request(c.Context(), jobqueue.Request{Kind: jobqueue.Poll})
	c.json(map[string]any{"started": true})
}

func (s *Server) rescoreHidden(c *ctx) {
	tag, err := s.DB.Exec(c.Context(), "UPDATE articles SET status = 'new' WHERE status = 'hidden'")
	must(err)
	s.request(c.Context(), jobqueue.Request{Kind: jobqueue.Pipeline})
	c.json(map[string]any{"requeued": tag.RowsAffected()})
}
