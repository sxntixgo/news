package extract

import (
	"regexp"
	"strings"

	"golang.org/x/net/html"
)

// blockTags end a line, as Python trafilatura's txt output puts each paragraph, heading,
// list item, quote and table row on its own line. go-trafilatura's ContentText joins them
// with spaces instead, which would leave the reader (content_filter, aside detection) with
// one paragraph per article.
var blockTags = map[string]bool{
	"p": true, "div": true, "h1": true, "h2": true, "h3": true, "h4": true, "h5": true, "h6": true,
	"head": true, "li": true, "ul": true, "ol": true, "blockquote": true, "quote": true, "pre": true,
	"code": false, "tr": true, "table": true, "list": true, "item": true, "section": true,
	"article": true, "figure": true, "figcaption": true, "dd": true, "dt": true, "hr": true,
}

var spacesRE = regexp.MustCompile(`\s+`)

// nodeText renders a node as lines: one per block element, whitespace collapsed inside.
func nodeText(n *html.Node) string {
	var lines []string
	var cur strings.Builder
	flush := func() {
		if s := strings.TrimSpace(spacesRE.ReplaceAllString(cur.String(), " ")); s != "" {
			lines = append(lines, s)
		}
		cur.Reset()
	}
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		switch n.Type {
		case html.TextNode:
			cur.WriteString(n.Data)
			return
		case html.ElementNode:
			if n.Data == "br" || n.Data == "lb" {
				flush()
				return
			}
		}
		block := n.Type == html.ElementNode && blockTags[n.Data]
		if block {
			flush()
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
		if block {
			flush()
		}
	}
	walk(n)
	flush()
	return strings.Join(lines, "\n")
}
