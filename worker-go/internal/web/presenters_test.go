package web

import (
	"encoding/json"
	"os"
	"testing"
)

func TestPresentersMatchPython(t *testing.T) {
	raw, err := os.ReadFile("testdata/golden_presenters.json")
	if err != nil {
		t.Fatal(err)
	}
	var g struct {
		Stored string `json:"stored"`
		Cases  []struct {
			Text   string          `json:"text"`
			Mode   string          `json:"mode"`
			Clean  string          `json:"clean"`
			Blocks json.RawMessage `json:"blocks"`
			Asides int             `json:"asides"`
		} `json:"cases"`
		Times  map[string]*string `json:"times"`
		Titles []struct {
			Title    string  `json:"title"`
			Clean    *string `json:"clean"`
			Flag     *bool   `json:"flag"`
			On       bool    `json:"on"`
			Shown    string  `json:"shown"`
			Original *string `json:"original"`
		} `json:"titles"`
	}
	if err := json.Unmarshal(raw, &g); err != nil {
		t.Fatal(err)
	}
	for _, c := range g.Cases {
		clean := cleanContent(c.Text, "Headline here", "The description starts like this")
		if clean != c.Clean {
			t.Errorf("clean_content(%q)\n got %q\nwant %q", c.Text, clean, c.Clean)
			continue
		}
		blocks, n := contentBlocks(clean, c.Mode, []byte(g.Stored))
		got, _ := json.Marshal(blocks)
		var a, b any
		json.Unmarshal(got, &a)
		json.Unmarshal(c.Blocks, &b)
		ga, _ := json.Marshal(a)
		gb, _ := json.Marshal(b)
		if string(ga) != string(gb) || n != c.Asides {
			t.Errorf("content_blocks(%q, %s)\n got %s (%d)\nwant %s (%d)", clean, c.Mode, ga, n, gb, c.Asides)
		}
	}
	for in, want := range g.Times {
		got := readingTime(in)
		if (want == nil) != (got == nil) || (want != nil && got.(string) != *want) {
			t.Errorf("reading time %q: got %v want %v", in, got, want)
		}
	}
	for _, c := range g.Titles {
		shown, orig := resolveTitle(c.Title, c.Clean, c.Flag, c.On)
		if shown != c.Shown || (orig == nil) != (c.Original == nil) {
			t.Errorf("resolve_title %+v: got %q %v", c, shown, orig)
		}
	}
}
