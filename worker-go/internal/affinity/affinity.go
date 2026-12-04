// Package affinity is app/affinity.py: the reader's own votes as the score where they have them.
package affinity

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	minVotes      = 3
	smoothing     = 8.0
	minTotalVotes = 40
	minPerClass   = 8
	kindWeight    = 0.45
)

// rates runs one of the two grouped-vote queries and applies the shared guards and smoothing.
func rates(ctx context.Context, pool *pgxpool.Pool, query string, userID int) (map[string]float64, error) {
	rows, err := pool.Query(ctx, query, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type row struct {
		key      string
		n, likes int64
	}
	var all []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.key, &r.n, &r.likes); err != nil {
			return nil, err
		}
		all = append(all, r)
	}
	if err := rows.Err(); err != nil || len(all) == 0 {
		return map[string]float64{}, err
	}
	var total, liked int64
	for _, r := range all {
		total += r.n
		liked += r.likes
	}
	if total < minTotalVotes || liked < minPerClass || total-liked < minPerClass {
		return map[string]float64{}, nil // a no-op for Adjust, not a constant
	}
	baseline := float64(liked) / float64(total)
	out := map[string]float64{}
	for _, r := range all {
		if r.n >= minVotes {
			out[r.key] = (float64(r.likes) + smoothing*baseline) / (float64(r.n) + smoothing)
		}
	}
	return out, nil
}

// TopicAffinity is topic_affinity.
func TopicAffinity(ctx context.Context, pool *pgxpool.Pool, userID int) (map[string]float64, error) {
	return rates(ctx, pool, `
		SELECT unnest(topics_snapshot) AS topic, COUNT(*) AS n, COUNT(*) FILTER (WHERE value = 1) AS likes
		FROM votes WHERE user_id = $1 AND topics_snapshot IS NOT NULL GROUP BY 1`, userID)
}

// KindAffinity is kind_affinity.
func KindAffinity(ctx context.Context, pool *pgxpool.Pool, userID int) (map[string]float64, error) {
	return rates(ctx, pool, `
		SELECT kind_snapshot AS kind, COUNT(*) AS n, COUNT(*) FILTER (WHERE value = 1) AS likes
		FROM votes WHERE user_id = $1 AND kind_snapshot IS NOT NULL GROUP BY 1`, userID)
}

// OwnerID is owner_id: the lowest voting user, or ok=false when nobody has voted.
func OwnerID(ctx context.Context, pool *pgxpool.Pool) (int, bool, error) {
	var id *int
	if err := pool.QueryRow(ctx, "SELECT MIN(user_id) FROM votes").Scan(&id); err != nil || id == nil {
		return 0, false, err
	}
	return *id, true, nil
}

// Adjust is affinity.adjust: (score, reason or "").
func Adjust(llmScore float64, topics []string, topicAff map[string]float64, kind string, kindAff map[string]float64) (float64, string) {
	var known []float64
	var matched []string
	for _, t := range topics {
		if v, ok := topicAff[t]; ok {
			known = append(known, v)
			matched = append(matched, t)
		}
	}
	sort.Strings(matched)
	kindScore, haveKind := kindAff[kind]
	if len(known) == 0 && !haveKind {
		return llmScore, ""
	}
	if len(known) == 0 {
		return kindScore, fmt.Sprintf("Your votes on %s articles", kind)
	}
	topicScore := 0.0
	for _, v := range known {
		topicScore += v
	}
	topicScore /= float64(len(known))
	if !haveKind {
		return topicScore, "Your votes on " + strings.Join(first(matched, 3), ", ")
	}
	score := kindWeight*kindScore + (1-kindWeight)*topicScore
	return score, fmt.Sprintf("Your votes on %s and %s articles", strings.Join(first(matched, 2), ", "), kind)
}

func first(xs []string, n int) []string {
	if len(xs) > n {
		return xs[:n]
	}
	return xs
}
