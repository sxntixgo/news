// Package feeds is feeds.py in Go: poll every non-paused feed and insert
// the new articles. One Poll call is one cycle — list feeds, fetch each,
// record success or failure — exactly what APScheduler triggers on its own
// schedule over in Python.
package feeds

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// autoPauseAfterFailures is feeds.py AUTO_PAUSE_AFTER_FAILURES: this many
// straight failures take a feed out of rotation.
const autoPauseAfterFailures = 5

// feed is one row of the poll list — feeds.id/url plus the two conditional-GET
// validators, which are opaque header strings (not timestamps).
type feed struct {
	id       int
	url      string
	etag     *string
	modified *string
}

// Poll fetches all non-paused feeds and inserts new articles. It dials its own
// connection per cycle the way feeds.py's get_db_direct() does; internal/db
// exposes no query API for jobs yet (see RESULT.md). A feed that fails is
// recorded and skipped — only a database we cannot query at all aborts the run.
func Poll(ctx context.Context, dsn string, log *slog.Logger) error {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return err
	}
	defer pool.Close()

	// Only feeds somebody follows: a feed nobody reads is not fetched.
	rows, err := pool.Query(ctx, `SELECT id, url, etag, last_modified FROM feeds f WHERE NOT paused
		AND EXISTS (SELECT 1 FROM feed_subscriptions s WHERE s.feed_id = f.id)`)
	if err != nil {
		return err
	}
	var feeds []feed
	for rows.Next() {
		var f feed
		if err := rows.Scan(&f.id, &f.url, &f.etag, &f.modified); err != nil {
			rows.Close()
			return err
		}
		feeds = append(feeds, f)
	}
	rows.Close()

	for _, f := range feeds {
		if err := pollFeed(ctx, pool, log, f); err != nil {
			return err // even the failure bookkeeping failed: the cycle is broken
		}
	}
	return rows.Err()
}

// recordFailure bumps consecutive_failures, stores the error and auto-pauses
// the feed once the streak reaches autoPauseAfterFailures — feeds.py
// _record_failure. The message is truncated the same [:300] way.
func recordFailure(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger, id int, msg string) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx,
		"UPDATE feeds SET last_polled_at=$1, last_error=$2, consecutive_failures=consecutive_failures+1 WHERE id=$3",
		time.Now(), truncateRunes(msg, 300), id); err != nil {
		return err
	}
	var failures int
	if err := tx.QueryRow(ctx, "SELECT consecutive_failures FROM feeds WHERE id=$1", id).Scan(&failures); err != nil {
		return err
	}
	if failures >= autoPauseAfterFailures {
		if _, err := tx.Exec(ctx, "UPDATE feeds SET paused=true WHERE id=$1", id); err != nil {
			return err
		}
		log.Warn("feed auto-paused", "id", id, "failures", failures)
	}
	return tx.Commit(ctx)
}

// markUnchanged is the 304 branch: a conditional-GET hit is a success — the
// streak clears and both timestamps move, but nothing else about the feed row
// (its validators still describe what the server holds).
func markUnchanged(ctx context.Context, pool *pgxpool.Pool, id int) error {
	now := time.Now()
	_, err := pool.Exec(ctx,
		"UPDATE feeds SET last_polled_at=$1, last_success_at=$2, last_error=NULL, consecutive_failures=0 WHERE id=$3",
		now, now, id)
	return err
}
