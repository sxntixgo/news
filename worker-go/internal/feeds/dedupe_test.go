package feeds

import "testing"

// Expected values are the Python app/dedupe.py outputs, generated with:
//
//	canonical_url("https://example.com/a/b/")                  -> https://example.com/a/b
//	canonical_url("https://www.Example.COM/a?utm_source=x&b=2") -> https://example.com/a?b=2
//	canonical_url("http://example.com:8080/p?ref=nl#frag")      -> https://example.com:8080/p
//	url_key("https://example.com/a")                             -> u:c4ed1c218d14a0f1
//	similarity("Ronaldo scores winner in final",
//	           "Ronaldo scores the winner in the final")        -> 1.0

func TestCanonicalURL(t *testing.T) {
	cases := []struct{ in, want string }{
		{"https://example.com/a/b/", "https://example.com/a/b"},
		{"https://www.Example.COM/a?utm_source=x&b=2", "https://example.com/a?b=2"},
		{"http://example.com:8080/p?ref=nl#frag", "https://example.com:8080/p"},
		{"", ""},
	}
	for _, c := range cases {
		if got := canonicalURL(c.in); got != c.want {
			t.Errorf("canonicalURL(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestURLKeyMatchesPython(t *testing.T) {
	if got := urlKey("https://example.com/a"); got != "u:c4ed1c218d14a0f1" {
		t.Errorf("urlKey = %q, want u:c4ed1c218d14a0f1", got)
	}
	// The trailing slash and the www. are noise: same key for both spellings.
	if urlKey("https://www.example.com/a/") != urlKey("https://example.com/a") {
		t.Error("urlKey differs for two spellings of one URL")
	}
}

func TestTitleTokens(t *testing.T) {
	got := titleTokens("The quick brown fox jumps") // "the" is a stopword
	want := map[string]bool{"quick": true, "brown": true, "fox": true, "jumps": true}
	if len(got) != len(want) {
		t.Fatalf("titleTokens = %v, want %v", got, want)
	}
	for w := range want {
		if !got[w] {
			t.Errorf("titleTokens missing %q (have %v)", w, got)
		}
	}
}

func TestSimilarity(t *testing.T) {
	// Identical after stopword removal: the Python oracle says 1.0.
	if s := similarity("Ronaldo scores winner in final", "Ronaldo scores the winner in the final"); s != 1.0 {
		t.Errorf("similarity = %v, want 1.0", s)
	}
	// Fewer than MIN_TOKENS significant words on either side is never a match.
	if s := similarity("Alpha beta", "Alpha beta gamma delta"); s != 0.0 {
		t.Errorf("similarity below MIN_TOKENS = %v, want 0.0", s)
	}
}
