// Package health is health.py in Go (the recovery half): feeds the poller
// auto-paused get re-probed on a widening backoff, because auto-pause without
// auto-recovery turns a transient DNS blip into permanent silence. A probe that
// succeeds clears the pause; one that fails re-pauses with the next strike —
// both via feeds.Poll's own bookkeeping.
package health

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sxntixgo/news/worker-go/internal/feeds"
)

// retryBackoff mirrors health.py RETRY_BACKOFF_HOURS, indexed by failures
// past AUTO_PAUSE_AFTER_FAILURES. Its top (24h) is also MAX_BACKOFF_HOURS.
var retryBackoff = []time.Duration{1 * time.Hour, 4 * time.Hour, 12 * time.Hour, 24 * time.Hour}

// pausedFeed is one row of the retry list: what due_for_retry selects and judges.
type pausedFeed struct {
	id         int
	url        string
	failures   int
	lastPolled *time.Time // NULL means "never probed since pausing"
}

// RetryPaused is health.py retry_paused_feeds. Each due feed is unpaused
// first — a failure re-pauses it through the poller's own record-failure path —
// then the batch is re-polled through feeds.Poll, and any feed that stayed
// unpaused recovered. With nothing due there is no probe at all: Poll fetches
// every active feed too, so an idle retry must not make it run (see RESULT.md).
func RetryPaused(ctx context.Context, dsn string, log *slog.Logger) error {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return err
	}
	defer pool.Close()

	rows, err := pausedFeeds(ctx, pool)
	if err != nil {
		return err
	}
	due := dueForRetry(rows, time.Now())
	for _, f := range due {
		log.Info("retrying paused feed", "id", f.id, "url", f.url)
		if _, err := pool.Exec(ctx, "UPDATE feeds SET paused = false WHERE id = $1", f.id); err != nil {
			return err
		}
	}
	if len(due) == 0 {
		return nil
	}

	if err := feeds.Poll(ctx, dsn, log); err != nil {
		return err
	}
	for _, f := range due {
		var stillPaused bool
		if err := pool.QueryRow(ctx, "SELECT paused FROM feeds WHERE id = $1", f.id).Scan(&stillPaused); err != nil {
			return err
		}
		if !stillPaused {
			log.Info("feed recovered", "id", f.id)
		}
	}
	return nil
}

// backoff is health.py _backoff_hours: the ladder indexed by failures past
// the auto-pause threshold, clamped into range.
func backoff(failures int) time.Duration {
	over := failures - 5 // AUTO_PAUSE_AFTER_FAILURES, as in health.py's comment
	if over < 0 {
		over = 0
	}
	if over >= len(retryBackoff) {
		over = len(retryBackoff) - 1
	}
	return retryBackoff[over]
}

// dueForRetry is health.py due_for_retry: a feed never probed is always
// due, otherwise its own backoff window must have elapsed (inclusive).
func dueForRetry(rows []pausedFeed, now time.Time) []pausedFeed {
	var due []pausedFeed
	for _, r := range rows {
		if r.lastPolled == nil || !r.lastPolled.After(now.Add(-backoff(r.failures))) {
			due = append(due, r)
		}
	}
	return due
}

// pausedFeeds reads the list _due_for_retry_ judges: every paused feed.
func pausedFeeds(ctx context.Context, pool *pgxpool.Pool) ([]pausedFeed, error) {
	rows, err := pool.Query(ctx,
		`SELECT id, url, consecutive_failures, last_polled_at FROM feeds f WHERE paused
		AND EXISTS (SELECT 1 FROM feed_subscriptions s WHERE s.feed_id = f.id)`) // nobody follows it: no retry
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []pausedFeed
	for rows.Next() {
		var f pausedFeed
		if err := rows.Scan(&f.id, &f.url, &f.failures, &f.lastPolled); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}
