// Package topics is app/topics.py: topic slugs and the admin mute/boost rules.
package topics

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/text/unicode/norm"
)

var (
	slugRE   = regexp.MustCompile(`[^a-z0-9-]+`)
	dashesRE = regexp.MustCompile(`-{2,}`)
)

func setOf(xs []string) map[string]bool {
	m := make(map[string]bool, len(xs))
	for _, x := range xs {
		m[x] = true
	}
	return m
}

// deaccent is _deaccent: NFKD, then drop the combining marks.
func deaccent(s string) string {
	var b strings.Builder
	for _, r := range norm.NFKD.String(s) {
		if !unicode.Is(unicode.Mn, r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func isCompoundConcept(slug string) bool {
	words := strings.Split(slug, "-")
	if len(words) <= 2 {
		return false
	}
	for _, w := range words {
		if conceptWords[w] {
			return true
		}
	}
	return false
}

// pyStr is Python's str() for the JSON values a model can return.
func pyStr(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case nil:
		return "None"
	case bool:
		if x {
			return "True"
		}
		return "False"
	case float64:
		// JSON decoding cannot tell 2026 from 2026.0; a model writes the integer, which
		// Python's json.loads keeps as int, so integral values print without ".0".
		if x == math.Trunc(x) && math.Abs(x) < 1e16 {
			return strconv.FormatFloat(x, 'f', 0, 64)
		}
		return strconv.FormatFloat(x, 'g', -1, 64)
	default:
		return fmt.Sprint(x)
	}
}

// Normalize is topics.normalize: whatever the model returned, as clean slugs (at most six).
func Normalize(raw any) []string {
	var items []any
	switch x := raw.(type) {
	case nil:
		return nil
	case string:
		if x == "" {
			return nil
		}
		items = []any{x}
	case []any:
		items = x
	case []string:
		for _, s := range x {
			items = append(items, s)
		}
	default:
		return nil
	}
	out, seen := []string{}, map[string]bool{}
	for _, item := range items {
		slug := slugRE.ReplaceAllString(deaccent(strings.ToLower(strings.TrimSpace(pyStr(item)))), "-")
		slug = dashesRE.ReplaceAllString(strings.Trim(slug, "-"), "-")
		if len(slug) > 40 { // ASCII by now: bytes are characters
			slug = slug[:40]
		}
		if alias, ok := aliases[slug]; ok {
			if alias == "" { // contentless labels like "news"
				continue
			}
			slug = alias
		} else if strings.Count(slug, "-")+1 > maxSlugWords || isCompoundConcept(slug) {
			continue
		}
		if slug != "" && !seen[slug] {
			seen[slug] = true
			out = append(out, slug)
		}
	}
	if len(out) > maxTopics {
		out = out[:maxTopics]
	}
	return out
}

// Rule is one topic_rules row.
type Rule struct {
	Adjustment float64
	Muted      bool
}

// ApplyRules is apply_rules: (adjusted score, muted, reason prefix or "").
func ApplyRules(score float64, topics []string, rules map[string]Rule) (float64, bool, string) {
	for _, t := range topics {
		if rules[t].Muted {
			return score, true, "Muted topic: " + t
		}
	}
	delta := 0.0
	for _, t := range topics {
		delta += rules[t].Adjustment
	}
	if delta == 0 {
		return score, false, ""
	}
	return math.Max(0, math.Min(1, score+delta)), false, fmt.Sprintf("Topic adjustment %+.2f", delta)
}

// Rules is topics.rules: every topic_rules row by topic.
func Rules(ctx context.Context, pool *pgxpool.Pool) (map[string]Rule, error) {
	rows, err := pool.Query(ctx, "SELECT topic, adjustment, muted FROM topic_rules")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Rule{}
	for rows.Next() {
		var t string
		var r Rule
		if err := rows.Scan(&t, &r.Adjustment, &r.Muted); err != nil {
			return nil, err
		}
		out[t] = r
	}
	return out, rows.Err()
}

// Vocabulary is topics.vocabulary: most-used topics first, then the seeds, cut at limit.
func Vocabulary(ctx context.Context, pool *pgxpool.Pool, limit int) ([]string, error) {
	rows, err := pool.Query(ctx, `
		SELECT unnest(topics) AS t, count(*) AS n FROM articles
		WHERE topics IS NOT NULL GROUP BY t ORDER BY count(*) DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var t string
		var n int64
		if err := rows.Scan(&t, &n); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	have := setOf(out)
	for _, s := range SeedVocabulary {
		if !have[s] {
			out = append(out, s)
		}
	}
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}
