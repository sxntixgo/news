package feeds

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// clusterWindowDays mirrors app/dedupe.py cluster_for's window: only recent
// articles count, because the same headline six months apart is a different
// story — and it keeps the scan bounded.
const clusterWindowDays = 3

// querier lets clusterFor run on either the pool or the open transaction the
// article insert lives in — Python runs them on one connection.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// clusterFor finds or mints the cluster id for an incoming article —
// app/dedupe.py cluster_for. A URL already seen clusters onto its key; else a
// title at least similarityThreshold alike to a recent clustered headline
// joins that cluster; anything new gets its own urlKey.
func clusterFor(ctx context.Context, q querier, link, title string) (string, error) {
	ukey := urlKey(link)

	var existing string
	err := q.QueryRow(ctx, "SELECT cluster_id FROM articles WHERE cluster_id = $1 LIMIT 1", ukey).Scan(&existing)
	if err == nil && existing != "" {
		return ukey, nil
	} else if err != nil && err != pgx.ErrNoRows {
		return "", err
	}

	if len(titleTokens(title)) < minTokens {
		return ukey, nil
	}
	rows, err := q.Query(ctx,
		"SELECT title, cluster_id FROM articles "+
			"WHERE created_at > now() - make_interval(days => $1) AND cluster_id IS NOT NULL LIMIT 500",
		clusterWindowDays)
	if err != nil {
		return "", err
	}
	defer rows.Close()

	best, bestScore := "", 0.0
	for rows.Next() {
		var candTitle string
		var candCluster string
		if err := rows.Scan(&candTitle, &candCluster); err != nil {
			return "", err
		}
		if score := similarity(title, candTitle); score > bestScore {
			best, bestScore = candCluster, score
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if best != "" && bestScore >= similarityThreshold {
		return best, nil
	}
	return ukey, nil
}
