package contentfilter

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

// Pass 1 of app/content_filter.py, for the web server's reader: regex over lines, plus the
// fingerprints a previous LLM pass stored.

// Labels is content_filter.LABELS.
var Labels = map[string]string{"related_links": "Related links", "promo": "Promotion", kindOlder: "Older coverage"}

// Python's \s is Unicode whitespace; RE2's is ASCII. ws stands in for it in every pattern here.
const ws = `[\t-\r\x{1c}-\x{1f}\p{Z}\x{85}]`

func py(re string) *regexp.Regexp {
	re = strings.ReplaceAll(re, `\S`, `[^\t-\r\x{1c}-\x{1f}\p{Z}\x{85}]`)
	return regexp.MustCompile(strings.ReplaceAll(re, `\s`, ws))
}

var (
	sectionRE = py(`(?i)^(related\b|more from\b|see also\b|you might\b|read next\b|` +
		`recommended\b|más\s+noticias\b|más\s+información\b|` +
		`también\s+te\s+puede\b|te\s+puede\s+interesar\b|` +
		`otras\s+noticias\b|noticias\s+relacionadas\b|sigue\s+leyendo\b)`)
	paginationRE = py(`^-?\s*1\s*$`)
	promoRE      = py(`(?i)^(this (article|story) was originally published\b|` +
		`este (artículo|contenido) fue publicado originalmente\b|` +
		`sign up\b|subscribe\b|newsletter\b|suscríbete\b|` +
		`advertisement\b|sponsored\b|follow us\b|share this\b|` +
		`copyright\b|all rights reserved\b|todos los derechos reservados\b)`)
	linkOnlyRE = py(`^https?://\S+$`)
)

const paginationMinWords = 80

// IsPySpace is str.isspace() for one rune.
func IsPySpace(r rune) bool {
	return (r >= '\t' && r <= '\r') || (r >= 0x1c && r <= 0x1f) || r == 0x85 || unicode.In(r, unicode.Z)
}

// PyStrip is str.strip().
func PyStrip(s string) string { return strings.TrimFunc(s, IsPySpace) }

// PySplit is str.split() with no separator.
func PySplit(s string) []string { return strings.FieldsFunc(s, IsPySpace) }

// Classify is classify_lines: an aside kind ("" for none) per line.
func Classify(lines []string, stored map[string]string) []string {
	kinds := make([]string, len(lines))
	words, tail := 0, -1
	for i, line := range lines {
		s := PyStrip(line)
		if tail < 0 {
			if sectionRE.MatchString(s) {
				tail = i
			} else if paginationRE.MatchString(s) && words > paginationMinWords {
				tail = i
			}
		}
		if tail >= 0 {
			kinds[i] = "related_links"
			continue
		}
		switch {
		case promoRE.MatchString(s):
			kinds[i] = "promo"
		case linkOnlyRE.MatchString(s):
			kinds[i] = "related_links"
		case len(stored) > 0:
			kinds[i] = stored[Fingerprint(s)]
		}
		words += len(PySplit(s))
	}
	return kinds
}

// LoadStored is load_stored: aside_spans JSON to fingerprint -> kind; bad data is empty.
func LoadStored(raw []byte) map[string]string {
	out := map[string]string{}
	if len(raw) == 0 {
		return out
	}
	var data any
	if err := json.Unmarshal(raw, &data); err != nil {
		return out
	}
	if s, ok := data.(string); ok { // a JSON string holding the JSON (text column)
		if err := json.Unmarshal([]byte(s), &data); err != nil {
			return out
		}
	}
	items, ok := data.([]any)
	if !ok {
		return out
	}
	for _, it := range items {
		m, ok := it.(map[string]any)
		if !ok {
			continue
		}
		kind, _ := m["kind"].(string)
		if _, ok := Labels[kind]; !ok || !pyTruthy(m["h"]) {
			continue
		}
		out[pyStr(m["h"])] = kind
	}
	return out
}

func pyTruthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case string:
		return x != ""
	case bool:
		return x
	case float64:
		return x != 0
	}
	return true
}

func pyStr(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprint(v)
}
