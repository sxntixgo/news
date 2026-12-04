package feeds

// The Go port of app/dedupe.py — cross-feed duplicate detection by canonical
// URL and title fingerprint, no LLM. Clustering stays deliberately conservative:
// a false cluster hides a real story behind an unrelated one.

import (
	"crypto/sha1"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Dedupe thresholds from app/dedupe.py; similarityThreshold is the Jaccard
// share of significant title words two headlines must share to be one story.
const (
	similarityThreshold = 0.70
	minTokens           = 4
)

// nonWord splits a title into tokens. Python's \w is Unicode-aware, so the
// complement here is [^\p{L}\p{N}_] rather than Go's ASCII-only \w.
var nonWord = regexp.MustCompile(`[^\p{L}\p{N}_]+`)

var stopwords = mapSet{}

func init() {
	for _, w := range strings.Fields(`a an the and or but of for to in on at by with from as is are was were be been
que de la el los las un una y en para por con del al se lo su es`) {
		stopwords[w] = true
	}
}

// mapSet is a title-token set — the frozenset[str] of app/dedupe.py.
type mapSet map[string]bool

// urlKey is the cluster key for a URL: "u:" plus the first 16 hex digits of
// the canonical URL's SHA-1 — app/dedupe.py url_key.
func urlKey(raw string) string {
	sum := sha1.Sum([]byte(canonicalURL(raw)))
	return fmt.Sprintf("u:%x", sum)[:18]
}

// titleTokens are the words carrying distinguishing signal in a headline:
// lowercased, split on anything non-wordlike (Python's Unicode \w), minus
// stopwords and everything two letters or shorter — app/dedupe.py title_tokens.
func titleTokens(title string) mapSet {
	toks := mapSet{}
	for _, w := range nonWord.Split(strings.ToLower(title), -1) {
		if w == "" || stopwords[w] || utf8.RuneCountInString(w) <= 2 {
			continue
		}
		toks[w] = true
	}
	return toks
}

// similarity is the Jaccard overlap of significant title words; below
// minTokens on either side there is nothing to compare — app/dedupe.py similarity.
func similarity(a, b string) float64 {
	ta, tb := titleTokens(a), titleTokens(b)
	if len(ta) < minTokens || len(tb) < minTokens {
		return 0
	}
	inter, union := 0, len(ta)
	for w := range tb {
		if ta[w] {
			inter++
		} else {
			union++
		}
	}
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}
