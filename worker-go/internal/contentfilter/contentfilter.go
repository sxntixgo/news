// Package contentfilter is the worker's half of app/content_filter.py: pass 2, turning an LLM
// aside reply into stored fingerprints. Pass 1 (classify_lines) runs at render time in the web app.
package contentfilter

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
)

const kindOlder = "older_news"

var (
	labels = map[string]bool{"related_links": true, "promo": true, kindOlder: true}
	spaces = regexp.MustCompile(`[\t-\r\x{1c}-\x{1f}\p{Z}\x{85}]+`)
)

// Pair is one stored aside: a paragraph fingerprint and its kind.
type Pair struct{ H, Kind string }

// Fingerprint is content_filter.fingerprint.
func Fingerprint(text string) string {
	norm := []rune(spaces.ReplaceAllString(strings.ToLower(PyStrip(text)), " "))
	if len(norm) > 200 {
		norm = norm[:200]
	}
	sum := sha1.Sum([]byte(string(norm)))
	return hex.EncodeToString(sum[:])[:16]
}

// pyInt is Python's int() for a decoded JSON value; ok=false where Python raises.
func pyInt(v any) (int, bool) {
	switch x := v.(type) {
	case float64:
		if math.IsInf(x, 0) || math.IsNaN(x) {
			return 0, false
		}
		return int(x), true // int() truncates toward zero
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case string:
		n, err := strconv.Atoi(strings.TrimSpace(strings.ReplaceAll(x, "_", "")))
		return n, err == nil
	}
	return 0, false
}

// pyTruthyStr is str(v or default) for the kind field.
func pyTruthyStr(v any, def string) string {
	switch x := v.(type) {
	case nil:
		return def
	case string:
		if x == "" {
			return def
		}
		return x
	case bool:
		if !x {
			return def
		}
		return "True"
	case float64:
		if x == 0 {
			return def
		}
		return strconv.FormatFloat(x, 'g', -1, 64)
	}
	return def
}

// SpansFromLLM is spans_from_llm: malformed rows are dropped one by one.
func SpansFromLLM(result map[string]any, paragraphs []string) []Pair {
	items, ok := result["asides"].([]any)
	if !ok {
		return nil
	}
	var pairs []Pair
	seen := map[string]bool{}
	for _, it := range items {
		row, ok := it.(map[string]any)
		if !ok {
			continue
		}
		idx, ok := pyInt(row["index"])
		if !ok {
			continue
		}
		kind := pyTruthyStr(row["kind"], kindOlder)
		if !labels[kind] {
			kind = kindOlder
		}
		if idx < 0 || idx >= len(paragraphs) {
			continue
		}
		if h := Fingerprint(paragraphs[idx]); !seen[h] {
			seen[h] = true
			pairs = append(pairs, Pair{h, kind})
		}
	}
	return pairs
}

// DumpSpans is dump_spans: compact JSON, or nil (NULL) for no pairs.
func DumpSpans(pairs []Pair) *string {
	if len(pairs) == 0 {
		return nil
	}
	rows := make([]map[string]string, len(pairs))
	for i, p := range pairs {
		rows[i] = map[string]string{"h": p.H, "kind": p.Kind}
	}
	b, _ := json.Marshal(rows) // keys sorted: "h" before "kind", as Python wrote them
	s := string(b)
	return &s
}
