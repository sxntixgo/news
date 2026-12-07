package llm

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Mirrors ollama_client.py's preview bounds: a head-only preview truncates the
// answer, because reasoning models put it after their chain of thought.
const (
	previewChars    = 1500
	previewTailChar = 600
)

// fenceRe is _validate_json's fence stripper: ^```(?:json)?\s*|\s*```$ with
// IGNORECASE|MULTILINE, so fences on any line go, not just the outer pair.
var fenceRe = regexp.MustCompile("(?im)^```(?:json)?\\s*|\\s*```$")

// extractJSONObject is ollama_client._extract_json_object: find a JSON object
// inside prose by scanning from the last opening brace backwards, because the
// answer follows the reasoning rather than preceding it. "" means no object —
// Python returns None; byte indexing is safe since every delimiter here is
// ASCII and UTF-8 continuation bytes never collide with them.
func extractJSONObject(text string) string {
	if text == "" {
		return ""
	}
	var starts []int
	for i := 0; i < len(text); i++ {
		if text[i] == '{' {
			starts = append(starts, i)
		}
	}
	for s := len(starts) - 1; s >= 0; s-- {
		start := starts[s]
		depth, inString, escaped := 0, false, false
		for i := start; i < len(text); i++ {
			ch := text[i]
			if inString {
				switch {
				case escaped:
					escaped = false
				case ch == '\\':
					escaped = true
				case ch == '"':
					inString = false
				}
				continue
			}
			switch ch {
			case '"':
				inString = true
			case '{':
				depth++
			case '}':
				depth--
				if depth == 0 {
					return text[start : i+1]
				}
			}
		}
	}
	return ""
}

// validateJSON is ollama_client._validate_json: strip markdown fences, try the
// whole reply as JSON, then a balanced object recovered from it. nil (Python's
// None) unless the result is an object — [1,2] parses but is not one.
func validateJSON(text string) map[string]any {
	stripped := strings.TrimSpace(text)
	if strings.HasPrefix(stripped, "```") {
		stripped = strings.TrimSpace(fenceRe.ReplaceAllString(stripped, ""))
	}
	for _, candidate := range []string{stripped, extractJSONObject(stripped)} {
		if candidate == "" {
			continue
		}
		var data any
		if err := json.Unmarshal([]byte(candidate), &data); err != nil {
			continue
		}
		if obj, ok := data.(map[string]any); ok {
			return obj
		}
	}
	return nil
}

// preview is ollama_client._preview: keep the head and the tail of a long
// reply, because the answer to a reasoning model lives in its last lines.
// Python slices by character; utf8.RuneCountInString keeps that exact.
func preview(text string) string {
	if utf8.RuneCountInString(text) <= previewChars {
		return text
	}
	r := []rune(text)
	head := string(r[:previewChars-previewTailChar])
	tail := string(r[len(r)-previewTailChar:])
	cut := len(r) - (previewChars - previewTailChar) - previewTailChar
	return fmt.Sprintf("%s\n\n... [%d characters omitted] ...\n\n%s", head, cut, tail)
}
