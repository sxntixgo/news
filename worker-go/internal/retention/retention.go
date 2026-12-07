// Package retention is app/retention.py in Go: prune articles past the ingest
// window, inert until confirmed in Settings. The protections carry over — favorites
// are never pruned, the window keys on created_at and never published_at (feeds
// carry wrong dates), and each deleted article keeps its seen_guids tombstone (fed
// by feeds' insert guard), so the next poll does not re-ingest what was reclaimed.
package retention

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	defaultDays      = 15   // app/retention.py DEFAULT_RETENTION_DAYS
	batch            = 1000 // BATCH: one huge DELETE holds a long lock with FK cascades
	settingDays      = "retention_days"
	settingConfirmed = "retention_confirmed"
)

// Run is app/retention.py run(): the scheduled entry point, inert until Settings
// confirms it. It dials its own connection per cycle like feeds.Poll does.
func Run(ctx context.Context, dsn string, log *slog.Logger) error {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return err
	}
	defer pool.Close()

	isConfirmed, err := setting(ctx, pool, settingConfirmed, "")
	if err != nil {
		return err
	}
	if isConfirmed != "1" {
		log.Info("retention not confirmed — skipping")
		return nil
	}
	raw, err := setting(ctx, pool, settingDays, strconv.Itoa(defaultDays))
	if err != nil {
		return err
	}
	days := retentionDays(raw)
	if days <= 0 { // "0 disables pruning entirely"
		return nil
	}

	removed := 0
	for {
		ids, err := prunable(ctx, pool, days)
		if err != nil {
			return err
		}
		if len(ids) == 0 {
			break
		}
		if _, err := pool.Exec(ctx, "DELETE FROM articles WHERE id = ANY($1)", ids); err != nil {
			return err
		}
		removed += len(ids) // each Exec autocommits, the way prune() commits per batch
	}
	if removed > 0 {
		log.Info("retention: pruned", "articles", removed, "days", days)
	}
	return nil
}

// retentionDays is app/retention.py retention_days(): max(0, int(raw)) with the
// default on anything unparsable; a negative setting disables pruning.
func retentionDays(raw string) int {
	n, err := strconv.Atoi(strings.TrimSpace(raw)) // Python's int() strips space too
	if err != nil {
		return defaultDays
	}
	if n < 0 {
		return 0
	}
	return n
}

// prunable is _prunable(): one batch of ids past the window that no user has
// favorited, keyed on created_at — when we ingested it, never what feeds claim.
func prunable(ctx context.Context, pool *pgxpool.Pool, days int) ([]int32, error) {
	rows, err := pool.Query(ctx, `
		SELECT a.id FROM articles a
		WHERE a.created_at < now() - make_interval(days => $1)
		  AND NOT EXISTS (SELECT 1 FROM user_article_state s
		                  WHERE s.article_id = a.id AND s.saved_at IS NOT NULL)
		LIMIT $2`, days, batch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var ids []int32
	for rows.Next() {
		var id int32
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// setting reads one settings row — app/db.py get_setting, re-implemented because
// internal/db hands out no pool to jobs and is not in this task's file list.
func setting(ctx context.Context, pool *pgxpool.Pool, key, def string) (string, error) {
	var value string
	err := pool.QueryRow(ctx, "SELECT value FROM settings WHERE key = $1", key).Scan(&value)
	if errors.Is(err, pgx.ErrNoRows) {
		return def, nil
	}
	return value, err
}
