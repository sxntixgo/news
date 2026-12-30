package web

// Feeds per reader (api/feeds.py, folders.py), per-reader topic stances and the status
// endpoints (api/meta.py). A feed is fetched once however many people follow it; who follows it,
// in which folder, with which threshold and tags is each reader's own (feed_subscriptions), and
// so are folders. Anyone signed in follows and unfollows; pausing a feed (it stops for everyone)
// is the admin's, as are a poll and a rescore.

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
	a(post, "/feeds", authed, s.addFeed)
	a(del, "/feeds/{id}", authed, s.deleteFeed)
	a(post, "/feeds/{id}/folder", authed, s.fileFeed)
	a(post, "/feeds/{id}/pause", admin, s.setPaused(true))
	a(post, "/feeds/{id}/resume", admin, s.setPaused(false))
	a(post, "/feeds/{id}/threshold", authed, s.setThreshold)
	a(post, "/feeds/{id}/tags", authed, s.setTags)
	a(get, "/feeds/opml", authed, s.exportOPML)
	a(post, "/feeds/opml", authed, s.importOPML)

	a(get, "/folders", authed, s.listFolders)
	a(post, "/folders", authed, s.createFolder)
	a(post, "/folders/{id}/rename", authed, s.renameFolder)
	a(del, "/folders/{id}", authed, s.deleteFolder)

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
	rows, err := s.DB.Query(ctx, `SELECT f.id, COALESCE(f.title, f.url), f.paused, fs.tags, fs.folder_id,
		SUM(CASE WHEN `+shown+` AND s.read_at IS NULL AND s.dismissed_at IS NULL THEN 1 ELSE 0 END)::int,
		SUM(CASE WHEN sc.status = 'hidden' AND s.dismissed_at IS NULL THEN 1 ELSE 0 END)::int,
		SUM(CASE WHEN s.saved_at IS NOT NULL THEN 1 ELSE 0 END)::int,
		SUM(CASE WHEN `+shown+` AND s.dismissed_at IS NOT NULL THEN 1 ELSE 0 END)::int
		FROM feed_subscriptions fs JOIN feeds f ON f.id = fs.feed_id LEFT JOIN articles a ON a.feed_id = f.id
		LEFT JOIN article_scores sc ON sc.article_id = a.id AND sc.user_id = $1
		LEFT JOIN user_article_state s ON s.article_id = a.id AND s.user_id = $1
		WHERE fs.user_id = $1
		GROUP BY f.id, fs.tags, fs.folder_id ORDER BY COALESCE(f.title, f.url)`, c.userID)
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
	for _, f := range s.folders(ctx, c.userID) {
		folders = append(folders, map[string]any{"id": f["id"], "name": f["name"]})
	}
	c.json(map[string]any{"feeds": feeds, "folders": folders, "unread": unread, "saved": saved, "hidden": hidden, "read": read})
}

// ── management ─────────────────────────────────────────────────────────────────

// feedCols is a feed as one reader sees it: the shared fetch state, their own folder, threshold
// and tags (NULL when they don't follow it). feedFrom takes the reader as $1.
const feedCols = `f.id, f.url, f.title, f.last_polled_at, f.last_success_at, f.last_error, f.consecutive_failures,
	f.paused, fs.score_threshold, fs.tags, fs.folder_id`

const feedFrom = ` FROM feeds f LEFT JOIN feed_subscriptions fs ON fs.feed_id = f.id AND fs.user_id = $1`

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

func (s *Server) feed(ctx context.Context, uid, id int64) map[string]any {
	f, err := scanFeed(s.DB.QueryRow(ctx, "SELECT "+feedCols+feedFrom+" WHERE f.id = $2", uid, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	must(err)
	return f
}

func (s *Server) follows(ctx context.Context, uid, id int64) bool {
	var one int
	return s.DB.QueryRow(ctx, "SELECT 1 FROM feed_subscriptions WHERE user_id = $1 AND feed_id = $2", uid, id).Scan(&one) == nil
}

// myFeeds is every feed this reader follows.
func (s *Server) myFeeds(ctx context.Context, uid int64) []map[string]any {
	rows, err := s.DB.Query(ctx, "SELECT "+feedCols+feedFrom+" WHERE fs.user_id IS NOT NULL ORDER BY f.id", uid)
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

func (s *Server) manageFeeds(c *ctx) {
	c.json(map[string]any{"feeds": s.myFeeds(c.Context(), c.userID)})
}

// follow adds the feed when nobody has it yet, then makes uid follow it. false: they already did.
func follow(ctx context.Context, q querier, uid int64, url string) (int64, bool) {
	var id int64
	must(q.QueryRow(ctx, `WITH added AS (INSERT INTO feeds (url) VALUES ($1) ON CONFLICT (url) DO NOTHING RETURNING id)
		SELECT id FROM added UNION ALL SELECT id FROM feeds WHERE url = $1 LIMIT 1`, url).Scan(&id))
	tag, err := q.Exec(ctx, `INSERT INTO feed_subscriptions (user_id, feed_id) VALUES ($1, $2)
		ON CONFLICT (user_id, feed_id) DO NOTHING`, uid, id)
	must(err)
	return id, tag.RowsAffected() == 1
}

func (s *Server) addFeed(c *ctx) {
	url := strip(str(c.body(), "url"))
	if url == "" {
		c.error("A feed URL is required.", 400)
		return
	}
	id, added := follow(c.Context(), s.DB, c.userID, url)
	if !added {
		c.error("You already follow that feed.", 409)
		return
	}
	s.request(c.Context(), jobqueue.Request{Kind: jobqueue.Pipeline}) // its recent articles, scored for them
	c.json(s.feed(c.Context(), c.userID, id))
}

// withFeed answers 404 for a feed this reader doesn't follow (any feed at all, for an admin's
// pause or resume), else runs fn and returns the feed.
func (s *Server) withFeed(c *ctx, anyFeed bool, fn func(id int64) bool) {
	id := c.intParam("id")
	if f := s.feed(c.Context(), c.userID, id); f == nil || (!anyFeed && !s.follows(c.Context(), c.userID, id)) {
		c.error("No such feed.", 404)
		return
	}
	if fn(id) {
		c.json(s.feed(c.Context(), c.userID, id))
	}
}

// deleteFeed unfollows it. The feed itself (and its articles) goes once nobody follows it,
// unless somebody saved one of its articles: then it stays, unfetched, and so do they.
func (s *Server) deleteFeed(c *ctx) {
	id := c.intParam("id")
	if !s.follows(c.Context(), c.userID, id) {
		c.error("No such feed.", 404)
		return
	}
	_, err := s.DB.Exec(c.Context(), "DELETE FROM feed_subscriptions WHERE user_id = $1 AND feed_id = $2", c.userID, id)
	must(err)
	_, err = s.DB.Exec(c.Context(), `DELETE FROM feeds f WHERE f.id = $1
		AND NOT EXISTS (SELECT 1 FROM feed_subscriptions fs WHERE fs.feed_id = f.id)
		AND NOT EXISTS (SELECT 1 FROM articles a JOIN user_article_state s ON s.article_id = a.id
			WHERE a.feed_id = f.id AND s.saved_at IS NOT NULL)`, id)
	must(err)
	s.deleteEvent(c.r, c.userID, "feed.delete", "feed:"+strconv.FormatInt(id, 10))
	c.json(map[string]any{"deleted": id})
}

func (s *Server) setPaused(paused bool) func(*ctx) {
	return func(c *ctx) {
		s.withFeed(c, true, func(id int64) bool {
			_, err := s.DB.Exec(c.Context(), "UPDATE feeds SET paused = $1, consecutive_failures = 0 WHERE id = $2", paused, id)
			must(err)
			return true
		})
	}
}

// setMine changes one column of this reader's subscription to the feed.
func (s *Server) setMine(c *ctx, column string, value any, id int64) {
	_, err := s.DB.Exec(c.Context(), "UPDATE feed_subscriptions SET "+column+" = $1 WHERE user_id = $2 AND feed_id = $3",
		value, c.userID, id)
	must(err)
}

func (s *Server) fileFeed(c *ctx) {
	s.withFeed(c, false, func(id int64) bool {
		raw, present := c.body()["folder_id"]
		var folder *int64
		if present && raw != nil {
			n, ok := jsonInt(raw)
			if !ok || s.folder(c.Context(), c.userID, n) == nil {
				c.error("No such folder.", 404)
				return false
			}
			folder = &n
		}
		s.setMine(c, "folder_id", folder, id)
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
	s.withFeed(c, false, func(id int64) bool {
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
		s.setMine(c, "score_threshold", value, id)
		return true
	})
}

func (s *Server) setTags(c *ctx) {
	s.withFeed(c, false, func(id int64) bool {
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
		s.setMine(c, "tags", stored, id)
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
	for _, f := range s.myFeeds(c.Context(), c.userID) {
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
	added := int64(0) // feeds this reader now follows and didn't before
	for _, u := range urls {
		if _, ok := follow(c.Context(), s.DB, c.userID, u); ok {
			added++
		}
	}
	if added > 0 {
		s.request(c.Context(), jobqueue.Request{Kind: jobqueue.Pipeline})
	}
	c.json(map[string]any{"added": added})
}

// ── folders ────────────────────────────────────────────────────────────────────

// folderSelect is a reader's folders ($1) with how many of their feeds each holds.
const folderSelect = `SELECT d.id, d.name, (SELECT count(*) FROM feed_subscriptions fs WHERE fs.folder_id = d.id)
	FROM folders d WHERE d.user_id = $1`

func (s *Server) folders(ctx context.Context, uid int64) []map[string]any {
	rows, err := s.DB.Query(ctx, folderSelect+" ORDER BY lower(d.name)", uid)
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

func (s *Server) folder(ctx context.Context, uid, id int64) map[string]any {
	var n int64
	var name string
	err := s.DB.QueryRow(ctx, folderSelect+" AND d.id = $2", uid, id).Scan(&id, &name, &n)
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

func (s *Server) listFolders(c *ctx) {
	c.json(map[string]any{"folders": s.folders(c.Context(), c.userID)})
}

func (s *Server) createFolder(c *ctx) {
	name := folderName(c.body())
	if name == "" {
		c.error("A folder needs a name.", 400)
		return
	}
	var id int64
	err := s.DB.QueryRow(c.Context(), "INSERT INTO folders (name, user_id) VALUES ($1, $2) RETURNING id", name, c.userID).Scan(&id)
	if isUniqueViolation(err) {
		c.error("There is already a folder called "+name+".", 409)
		return
	}
	must(err)
	c.json(s.folder(c.Context(), c.userID, id))
}

func (s *Server) renameFolder(c *ctx) {
	id := c.intParam("id")
	if s.folder(c.Context(), c.userID, id) == nil {
		c.error("No such folder.", 404)
		return
	}
	name := folderName(c.body())
	if name == "" {
		c.error("A folder needs a name.", 400)
		return
	}
	_, err := s.DB.Exec(c.Context(), "UPDATE folders SET name = $1 WHERE id = $2 AND user_id = $3", name, id, c.userID)
	if isUniqueViolation(err) {
		c.error("There is already a folder called "+name+".", 409)
		return
	}
	must(err)
	c.json(s.folder(c.Context(), c.userID, id))
}

func (s *Server) deleteFolder(c *ctx) {
	id := c.intParam("id")
	if s.folder(c.Context(), c.userID, id) == nil {
		c.error("No such folder.", 404)
		return
	}
	_, err := s.DB.Exec(c.Context(), "DELETE FROM folders WHERE id = $1 AND user_id = $2", id, c.userID)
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
		rows, err := s.DB.Query(ctx, `SELECT a.id, a.title, a.clean_title, sc.score FROM articles a
			JOIN article_scores sc ON sc.article_id = a.id AND sc.user_id = $1
			LEFT JOIN user_article_state s ON s.article_id = a.id AND s.user_id = $1
			WHERE `+shown+` AND `+following+` AND sc.score >= $2 AND s.read_at IS NULL AND s.dismissed_at IS NULL
			AND s.notified_at IS NULL ORDER BY sc.score DESC LIMIT 5`, c.userID, s.highScoreNotify())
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
	must(s.DB.QueryRow(ctx, `SELECT MAX(last_polled_at), (SELECT COUNT(*) FROM feed_subscriptions WHERE user_id = $1) FROM feeds`,
		c.userID).Scan(&lastPoll, &feeds))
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

// rescoreHidden scores again every article that all its readers had hidden: back to new, and
// their scores of it forgotten, so the next run scores it for each follower afresh.
func (s *Server) rescoreHidden(c *ctx) {
	var n int64
	must(s.DB.QueryRow(c.Context(), `WITH h AS (UPDATE articles SET status = 'new' WHERE status = 'hidden' RETURNING id),
		gone AS (DELETE FROM article_scores WHERE article_id IN (SELECT id FROM h))
		SELECT count(*) FROM h`).Scan(&n))
	s.request(c.Context(), jobqueue.Request{Kind: jobqueue.Pipeline})
	c.json(map[string]any{"requeued": n})
}
