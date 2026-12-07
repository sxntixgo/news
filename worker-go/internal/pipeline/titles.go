// Package pipeline is app/pipeline.py: scoring and summarizing new articles.
package pipeline

import (
	"log/slog"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/sxntixgo/news/worker-go/internal/language"
)

const maxCleanTitleChars = 200

var falseyStrings = map[string]bool{"": true, "false": true, "no": true, "0": true, "none": true, "null": true}

// LLMBool is llm_bool: a model's boolean, where the string "false" must not read as true.
func LLMBool(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return !falseyStrings[strings.ToLower(strings.TrimSpace(x))]
	case float64:
		return x != 0
	case []any:
		return len(x) > 0
	case map[string]any:
		return len(x) > 0
	}
	return true
}

// pyStrOr is str(v or "") for a decoded JSON value.
func pyStrOr(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case bool:
		if x {
			return "True"
		}
		return ""
	case float64:
		if x == 0 {
			return ""
		}
		return strconv.FormatFloat(x, 'g', -1, 64)
	}
	return ""
}

// CleanTitleFrom is _clean_title_from: (clean title, was_clickbait), or ("", 0) whenever the
// rewrite should not be shown. "" is stored as NULL.
func CleanTitleFrom(result map[string]any, original string) (string, int) {
	if !LLMBool(result["was_clickbait"]) {
		return "", 0
	}
	candidate := strings.TrimSpace(pyStrOr(result["clean_title"]))
	if candidate == "" || candidate == strings.TrimSpace(original) {
		return "", 0
	}
	if n := utf8.RuneCountInString(candidate); n > maxCleanTitleChars {
		slog.Warn("Discarding clean_title", "chars", n, "limit", maxCleanTitleChars)
		return "", 0
	}
	if !language.SameLanguage(original, candidate) {
		slog.Warn("Discarding clean_title: not the language of the original", "candidate", candidate, "original", original)
		return "", 0
	}
	return candidate, 1
}
