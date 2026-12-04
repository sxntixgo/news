package feeds

// The write side of a good poll: refresh the feed row (title, timestamps and
// the validators to send next time), then insert every unseen entry. One
// transaction per feed — app/feeds.py opens one connection per cycle and
// commits once after all entries.

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mmcdole/gofeed"
)

// writeSuccess updates feeds and inserts the new articles for a parsed feed.
func writeSuccess(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger, f feed, parsed *gofeed.Feed, resp *http.Response) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	title := parsed.Title
	if title == "" {
		title = f.url // _poll_feed: parsed.feed.get("title", url)
	}
	now := time.Now()
	if _, err := tx.Exec(ctx,
		"UPDATE feeds SET title=$1, last_polled_at=$2, last_success_at=$3, last_error=NULL, "+
			"consecutive_failures=0, etag=$4, last_modified=$5 WHERE id=$6",
		title, now, now, headerOrNil(resp, "Etag"), headerOrNil(resp, "Last-Modified"), f.id); err != nil {
		return err
	}

	newCount := 0
	for _, item := range parsed.Items {
		inserted, err := insertArticle(ctx, tx, f.id, extractItem(item))
		if err != nil {
			return err
		}
		if inserted {
			newCount++
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}
	log.Info("polled feed", "url", f.url, "new_articles", newCount)
	return nil
}

// insertArticle inserts one article unless its guid was already seen — the
// same guarded INSERT app/feeds.py uses: the seen_guids check outlives deleted
// articles (retention takes the row, not the tombstone), and the unique index
// catches what a concurrent poller raced in. The tombstone is written only for
// rows actually inserted; it reports whether one was.
func insertArticle(ctx context.Context, tx pgx.Tx, feedID int, a article) (bool, error) {
	cluster, err := clusterFor(ctx, tx, a.url, a.title)
	if err != nil {
		return false, err
	}

	tag, err := tx.Exec(ctx,
		`INSERT INTO articles
		   (feed_id, guid, url, title, published_at, raw_snippet, feed_content, thumbnail_url, cluster_id)
		 SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9
		 WHERE NOT EXISTS (SELECT 1 FROM seen_guids WHERE feed_id = $1 AND guid = $2)
		 ON CONFLICT (feed_id, guid) DO NOTHING`,
		feedID, a.guid, a.url, a.title, a.published, a.snippet, a.body, a.thumbnail, cluster)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	_, err = tx.Exec(ctx,
		"INSERT INTO seen_guids (feed_id, guid) VALUES ($1, $2) ON CONFLICT DO NOTHING", feedID, a.guid)
	return err == nil, err
}

// headerOrNil reads a response header, with "" stored as NULL the way
// getattr(parsed, "etag", None) leaves it when the server sent no validator.
func headerOrNil(resp *http.Response, name string) *string {
	v := resp.Header.Get(name)
	if v == "" {
		return nil
	}
	return &v
}
