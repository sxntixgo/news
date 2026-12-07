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
			if n.Data == "pre" { // code keeps its own lines, as Python's output does
				flush()
				var b strings.Builder
				collect(n, &b)
				for _, ln := range strings.Split(b.String(), "\n") {
					cur.WriteString(ln)
					flush()
				}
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

// collect appends a subtree's raw text, newlines and all.
func collect(n *html.Node, b *strings.Builder) {
	if n.Type == html.TextNode {
		b.WriteString(n.Data)
	}
	if n.Type == html.ElementNode && (n.Data == "br" || n.Data == "lb") {
		b.WriteString("\n")
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		collect(c, b)
	}
}
