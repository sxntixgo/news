package feeds

import (
	"strings"
	"testing"
)

func TestStripHTML(t *testing.T) {
	cases := []struct{ in, want string }{
		{"<p>Hello <b>world</b></p>", "Hello world"},
		{"  Plain description. ", "Plain description."},
		{"A &amp; B &#8217;s", "A & B ’s"},         // entities decoded once, like HTMLParser does
		{"multi\n line\t text", "multi line text"}, // \s+ collapsed to one space, then trimmed
		{"<div>Using <span>x</span></div>", "Using x"},
	}
	for _, c := range cases {
		if got := stripHTML(c.in); got != c.want {
			t.Errorf("stripHTML(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestDecodeEntities(t *testing.T) {
	// One pass: the double-encoded case feeds.py fixes, and nothing more.
	if got := decodeEntities("Tile&#8217;s best &amp; more"); got != "Tile’s best & more" {
		t.Errorf("decodeEntities = %q", got)
	}
	if got := decodeEntities(""); got != "" {
		t.Errorf("decodeEntities(\"\") = %q", got)
	}
}

func TestTruncateRunes(t *testing.T) {
	if got := truncateRunes("hello", 500); got != "hello" {
		t.Errorf("truncateRunes short = %q", got)
	}
	long := strings.Repeat("é", 600) // multi-byte: a byte slice would cut a rune in half
	if got := truncateRunes(long, 500); got != strings.Repeat("é", 500) {
		t.Errorf("truncateRunes(600 runes, 500) = %d runes, want 500", len([]rune(got)))
	}
}
