// Package affinity is app/affinity.py: the reader's own votes as the score where they have them.
package affinity

import (
	"context"
	"fmt"
	"sort"
	"strconv"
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

// TopicCount is one row of evidence_block's query: a topic, its votes and its likes.
type TopicCount struct {
	Topic    string
	N, Likes int64
}

// FormatEvidence is the pure half of evidence_block: the counts as prose for the profile prompt.
func FormatEvidence(rows []TopicCount, limit int) string {
	if len(rows) == 0 {
		return ""
	}
	type sc struct {
		rate  float64
		topic string
		n     int64
	}
	s := make([]sc, len(rows))
	for i, r := range rows {
		s[i] = sc{float64(r.Likes) / float64(r.N), r.Topic, r.N}
	}
	// sorted(..., reverse=True) over (rate, topic, n) tuples.
	sort.SliceStable(s, func(i, j int) bool {
		if s[i].rate != s[j].rate {
			return s[i].rate > s[j].rate
		}
		if s[i].topic != s[j].topic {
			return s[i].topic > s[j].topic
		}
		return s[i].n > s[j].n
	})
	pct := func(x sc) string {
		return fmt.Sprintf("%s (%s%% of %d)", x.topic, strconv.FormatFloat(x.rate*100, 'f', 0, 64), x.n)
	}
	var likes, avoids []string
	for _, x := range s[:min(limit, len(s))] {
		if x.rate >= 0.5 {
			likes = append(likes, pct(x))
		}
	}
	tail := s[max(0, len(s)-limit):]
	for i := len(tail) - 1; i >= 0; i-- {
		if tail[i].rate < 0.35 {
			avoids = append(avoids, pct(tail[i]))
		}
	}
	if len(likes) == 0 && len(avoids) == 0 {
		return ""
	}
	out := "\nWHAT THIS READER ACTUALLY VOTED ON (counts, not impressions):\n"
	if len(likes) > 0 {
		out += "- Keeps: " + strings.Join(likes, ", ") + "\n"
	}
	if len(avoids) > 0 {
		out += "- Rejects: " + strings.Join(avoids, ", ") + "\n"
	}
	return out + "These percentages are the reader's own record and outrank anything inferred from a headline.\n"
}

// EvidenceBlock is affinity.evidence_block (limit 14).
func EvidenceBlock(ctx context.Context, pool *pgxpool.Pool, userID int) (string, error) {
	rows, err := pool.Query(ctx, `
		SELECT unnest(topics_snapshot) AS topic, COUNT(*) AS n, COUNT(*) FILTER (WHERE value = 1) AS likes
		FROM votes WHERE user_id = $1 AND topics_snapshot IS NOT NULL
		GROUP BY 1 HAVING COUNT(*) >= $2 ORDER BY COUNT(*) DESC`, userID, minVotes)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var out []TopicCount
	for rows.Next() {
		var r TopicCount
		if err := rows.Scan(&r.Topic, &r.N, &r.Likes); err != nil {
			return "", err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return FormatEvidence(out, 14), nil
}
