// Package language is app/language.py: Spanish vs English from function words, unsure by default.
package language

import (
	"regexp"
	"strings"
)

const minHits = 2

var (
	spanishChars = regexp.MustCompile(`[ñÑ¿¡áéíóúÁÉÍÓÚ]`)
	// [^\W\d_] under Python's Unicode \w: letters and non-decimal numbers.
	words = regexp.MustCompile(`[\p{L}\p{Nl}\p{No}]+`)
)

func setOf(xs []string) map[string]bool {
	m := make(map[string]bool, len(xs))
	for _, x := range xs {
		m[x] = true
	}
	return m
}

// Detect is language.detect: "es", "en", or "" when the evidence supports neither.
func Detect(text string) string {
	if text == "" {
		return ""
	}
	es, en := 0, 0
	for _, w := range words.FindAllString(text, -1) {
		w = strings.ToLower(w)
		if spanish[w] {
			es++
		}
		if english[w] {
			en++
		}
	}
	if spanishChars.MatchString(text) && en <= es {
		return "es"
	}
	if es >= minHits && es > en {
		return "es"
	}
	if en >= minHits && en > es {
		return "en"
	}
	return ""
}

// SameLanguage is language.same_language: true unless both are identified and disagree.
func SameLanguage(original, candidate string) bool {
	a, b := Detect(original), Detect(candidate)
	return a == "" || b == "" || a == b
}
