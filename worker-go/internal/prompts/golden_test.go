package prompts

import (
	"encoding/json"
	"os"
	"testing"
)

// goldenCase is one recorded Python call. The recorder (scripts/golden.py) was
// deleted with Python on 2026-12-22; these vectors are now fixed reference data.
type goldenCase struct {
	Args   []json.RawMessage          `json:"args"`
	Kwargs map[string]json.RawMessage `json:"kwargs"`
	Out    json.RawMessage            `json:"out"`
}

func load(t *testing.T, file string) map[string][]goldenCase {
	t.Helper()
	raw, err := os.ReadFile("../golden/testdata/" + file)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string][]goldenCase
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func str(t *testing.T, r json.RawMessage) string {
	t.Helper()
	var s string
	if r != nil {
		if err := json.Unmarshal(r, &s); err != nil {
			t.Fatal(err)
		}
	}
	return s
}

func strs(t *testing.T, r json.RawMessage) []string {
	t.Helper()
	var s []string
	if r != nil && string(r) != "null" {
		if err := json.Unmarshal(r, &s); err != nil {
			t.Fatal(err)
		}
	}
	return s
}

func overrides(t *testing.T, r json.RawMessage) Overrides {
	t.Helper()
	o := Overrides{}
	if r != nil && string(r) != "null" {
		if err := json.Unmarshal(r, &o); err != nil {
			t.Fatal(err)
		}
	}
	return o
}

func check(t *testing.T, fn string, i int, got string, c goldenCase) {
	t.Helper()
	if want := str(t, c.Out); got != want {
		t.Errorf("%s case %d differs from Python.\n--- Go ---\n%s\n--- Python ---\n%s", fn, i, got, want)
	}
}

func TestPromptsMatchPythonByteForByte(t *testing.T) {
	g := load(t, "prompts.json")
	for i, c := range g["scoring_prompt"] {
		check(t, "scoring_prompt", i, Scoring(str(t, c.Args[0]), str(t, c.Args[1]), str(t, c.Args[2]),
			strs(t, c.Kwargs["vocabulary"]), overrides(t, c.Kwargs["overrides"])), c)
	}
	for i, c := range g["batch_scoring_prompt"] {
		var raw []struct {
			ID             int
			Title, Snippet string
		}
		if err := json.Unmarshal(c.Args[1], &raw); err != nil {
			t.Fatal(err)
		}
		items := make([]Item, len(raw))
		for j, r := range raw {
			items[j] = Item{r.ID, r.Title, r.Snippet}
		}
		check(t, "batch_scoring_prompt", i, BatchScoring(str(t, c.Args[0]), items,
			strs(t, c.Kwargs["vocabulary"]), overrides(t, c.Kwargs["overrides"])), c)
	}
	for i, c := range g["summarization_prompt"] {
		check(t, "summarization_prompt", i, Summarization(str(t, c.Args[0])), c)
	}
	for i, c := range g["summarization_with_title_prompt"] {
		check(t, "summarization_with_title_prompt", i, SummarizationWithTitle(str(t, c.Args[0]), str(t, c.Args[1])), c)
	}
	for i, c := range g["aside_prompt"] {
		check(t, "aside_prompt", i, Aside(strs(t, c.Args[0])), c)
	}
	for i, c := range g["transcript_summarization_prompt"] {
		check(t, "transcript_summarization_prompt", i, TranscriptSummarization(str(t, c.Args[0]), str(t, c.Args[1])), c)
	}
	for i, c := range g["profile_prompt"] {
		check(t, "profile_prompt", i, Profile(strs(t, c.Args[0]), strs(t, c.Args[1]),
			strs(t, c.Kwargs["boosted"]), strs(t, c.Kwargs["hidden"]), str(t, c.Kwargs["evidence"]),
			overrides(t, c.Kwargs["overrides"])), c)
	}
}

func TestKindsMatchPython(t *testing.T) {
	g := load(t, "helpers.json")
	for i, c := range g["kinds.normalize"] {
		var raw any
		_ = json.Unmarshal(c.Args[0], &raw)
		if got, want := NormalizeKind(raw, nil), str(t, c.Out); got != want {
			t.Errorf("kinds.normalize case %d (%s) = %q, Python %q", i, c.Args[0], got, want)
		}
	}
	for i, c := range g["kinds.parse"] {
		var want [][2]string
		_ = json.Unmarshal(c.Out, &want)
		got := ParseKinds(str(t, c.Args[0]))
		if len(got) != len(want) {
			t.Errorf("kinds.parse case %d = %v, Python %v", i, got, want)
			continue
		}
		for j := range got {
			if got[j].Slug != want[j][0] || got[j].Desc != want[j][1] {
				t.Errorf("kinds.parse case %d = %v, Python %v", i, got, want)
			}
		}
	}
}

// The pipeline always renders with load()'s full override set, whose kinds slot is the default
// text: that path must produce the same block as the built-in one.
func TestDefaultKindsTextRendersLikeTheBuiltInBlock(t *testing.T) {
	if got := PromptBlockFrom(ParseKinds(defaultKindsText())); got != PromptBlock() {
		t.Errorf("default kinds text renders differently:\n%s\n---\n%s", got, PromptBlock())
	}
}
