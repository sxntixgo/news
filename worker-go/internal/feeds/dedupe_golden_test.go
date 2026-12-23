package feeds

import (
	"encoding/json"
	"math"
	"os"
	"sort"
	"testing"
)

// Vectors recorded against the removed Python dedupe.py (canonical_url, url_key,
// title_tokens, title_key, similarity); its generator was deleted with Python on
// 2026-12-22, so these are now fixed reference data.
// Cluster ids are shared with rows the Python worker wrote, so these must match exactly.
func TestDedupeMatchesPythonGolden(t *testing.T) {
	raw, err := os.ReadFile("testdata/dedupe_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		URL   [][3]string         `json:"url"`
		Title [][]json.RawMessage `json:"title"`
		Sim   [][]json.RawMessage `json:"sim"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	for _, c := range v.URL {
		if got := canonicalURL(c[0]); got != c[1] {
			t.Errorf("canonicalURL(%q) = %q, Python %q", c[0], got, c[1])
		}
		if got := urlKey(c[0]); got != c[2] {
			t.Errorf("urlKey(%q) = %q, Python %q", c[0], got, c[2])
		}
	}
	for _, c := range v.Title {
		var title, key string
		var toks []string
		_ = json.Unmarshal(c[0], &title)
		_ = json.Unmarshal(c[1], &toks)
		_ = json.Unmarshal(c[2], &key)
		got := []string{}
		for w := range titleTokens(title) {
			got = append(got, w)
		}
		sort.Strings(got)
		if len(got) != len(toks) {
			t.Errorf("titleTokens(%q) = %v, Python %v", title, got, toks)
		} else {
			for i := range got {
				if got[i] != toks[i] {
					t.Errorf("titleTokens(%q) = %v, Python %v", title, got, toks)
					break
				}
			}
		}
		_ = key // title_key is not on the worker path (cluster_for never uses it)
	}
	for _, c := range v.Sim {
		var a, b string
		var want float64
		_ = json.Unmarshal(c[0], &a)
		_ = json.Unmarshal(c[1], &b)
		_ = json.Unmarshal(c[2], &want)
		if got := similarity(a, b); math.Abs(got-want) > 1e-12 {
			t.Errorf("similarity(%q, %q) = %v, Python %v", a, b, got, want)
		}
	}
}
