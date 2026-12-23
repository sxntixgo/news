package feeds

import (
	"encoding/json"
	"os"
	"testing"
)

// Vectors recorded against the removed Python feeds.py (strip_html, decode_entities:
// raw_snippet,
// feed_content and titles must come out as the Python worker stored them.
func TestTextMatchesPythonGolden(t *testing.T) {
	raw, err := os.ReadFile("testdata/text_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct{ Strip, Decode [][2]string }
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	for _, c := range v.Strip {
		if got := stripHTML(c[0]); got != c[1] {
			t.Errorf("stripHTML(%q) = %q, Python %q", c[0], got, c[1])
		}
	}
	for _, c := range v.Decode {
		if got := decodeEntities(c[0]); got != c[1] {
			t.Errorf("decodeEntities(%q) = %q, Python %q", c[0], got, c[1])
		}
	}
}
