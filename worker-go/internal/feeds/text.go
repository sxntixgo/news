package feeds

import (
	"strings"

	"golang.org/x/net/html"
)

// stripHTML returns the text of an HTML fragment with every run of whitespace
// collapsed to a single space — app/feeds.py strip_html (an HTMLParser that
// keeps handle_data and nothing else, so tags vanish but character references
// decode).
func stripHTML(raw string) string {
	var text strings.Builder
	z := html.NewTokenizer(strings.NewReader(raw))
	for {
		switch z.Next() {
		case html.TextToken:
			text.Write(z.Text()) // Text() decodes entities once, like handle_data
		case html.ErrorToken:
			return strings.Join(strings.Fields(text.String()), " ")
		}
	}
}

// decodeEntities undoes exactly one layer of HTML escaping in a plain-text
// field — app/feeds.py decode_entities. Publishers double-encode (the XML
// carries &amp;#8217;, the XML parser hands us &#8217;), and a loop would
// mangle titles whose "&amp;" is literal text. Angle brackets survive: they
// are real headlines ("Using <div> in HTML"), not markup to strip.
func decodeEntities(raw string) string {
	if raw == "" {
		return raw
	}
	return html.UnescapeString(raw)
}

// truncateRunes keeps the first n runes — Python's [:n] on str, which counts
// characters rather than bytes.
func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
