package extract

import (
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func TestNodeTextPutsEachBlockOnItsOwnLineAndKeepsCodeLines(t *testing.T) {
	doc, err := html.Parse(strings.NewReader(`<div><h2>Title</h2><p>One  <b>bold</b>
	sentence.</p><p>Two.</p><pre>a = 1
b = 2</pre><ul><li>x</li><li>y<br>z</li></ul></div>`))
	if err != nil {
		t.Fatal(err)
	}
	got := nodeText(doc)
	want := "Title\nOne bold sentence.\nTwo.\na = 1\nb = 2\nx\ny\nz"
	if got != want {
		t.Errorf("nodeText =\n%q\nwant\n%q", got, want)
	}
}
