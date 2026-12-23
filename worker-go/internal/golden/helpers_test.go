// Package golden holds vectors recorded against the Python worker before it was
// deleted on 2026-12-22 (its recorder scripts/golden.py went with it); they are
// tests that hold the Go helpers to them.
package golden

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"testing"

	"github.com/sxntixgo/news/worker-go/internal/affinity"
	"github.com/sxntixgo/news/worker-go/internal/contentfilter"
	"github.com/sxntixgo/news/worker-go/internal/language"
	"github.com/sxntixgo/news/worker-go/internal/pipeline"
	"github.com/sxntixgo/news/worker-go/internal/topics"
)

type goldenCase struct {
	Args   []json.RawMessage          `json:"args"`
	Kwargs map[string]json.RawMessage `json:"kwargs"`
	Out    json.RawMessage            `json:"out"`
}

func helpers(t *testing.T) map[string][]goldenCase {
	t.Helper()
	raw, err := os.ReadFile("testdata/helpers.json")
	if err != nil {
		t.Fatal(err)
	}
	var m map[string][]goldenCase
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func decode[T any](t *testing.T, r json.RawMessage) T {
	t.Helper()
	var v T
	if len(r) > 0 {
		if err := json.Unmarshal(r, &v); err != nil {
			t.Fatalf("decode %s: %v", r, err)
		}
	}
	return v
}

func TestTopicsMatchPython(t *testing.T) {
	g := helpers(t)
	for i, c := range g["topics.normalize"] {
		got, want := topics.Normalize(decode[any](t, c.Args[0])), decode[[]string](t, c.Out)
		if len(got) != 0 || len(want) != 0 {
			if !reflect.DeepEqual(got, want) {
				t.Errorf("topics.normalize case %d (%s) = %q, Python %q", i, c.Args[0], got, want)
			}
		}
	}
	for i, c := range g["topics.apply_rules"] {
		rules := map[string]topics.Rule{}
		for k, v := range decode[map[string]struct {
			Adjustment float64 `json:"adjustment"`
			Muted      bool    `json:"muted"`
		}](t, c.Args[2]) {
			rules[k] = topics.Rule{Adjustment: v.Adjustment, Muted: v.Muted}
		}
		score, muted, reason := topics.ApplyRules(decode[float64](t, c.Args[0]), decode[[]string](t, c.Args[1]), rules)
		want := decode[[]any](t, c.Out)
		wantReason, _ := want[2].(string)
		if math.Abs(score-want[0].(float64)) > 1e-9 || muted != want[1].(bool) || reason != wantReason {
			t.Errorf("topics.apply_rules case %d = (%v, %v, %q), Python %v", i, score, muted, reason, want)
		}
	}
}

func TestAffinityAdjustMatchesPython(t *testing.T) {
	for i, c := range helpers(t)["affinity.adjust"] {
		kind := decode[string](t, c.Kwargs["kind"])
		score, reason := affinity.Adjust(decode[float64](t, c.Args[0]), decode[[]string](t, c.Args[1]),
			decode[map[string]float64](t, c.Args[2]), kind, decode[map[string]float64](t, c.Kwargs["kind_affinity_map"]))
		want := decode[[]any](t, c.Out)
		wantReason, _ := want[1].(string)
		if math.Abs(score-want[0].(float64)) > 1e-9 || reason != wantReason {
			t.Errorf("affinity.adjust case %d = (%v, %q), Python %v", i, score, reason, want)
		}
	}
}

func TestLanguageMatchesPython(t *testing.T) {
	g := helpers(t)
	for i, c := range g["language.detect"] {
		if got, want := language.Detect(decode[string](t, c.Args[0])), decode[string](t, c.Out); got != want {
			t.Errorf("language.detect case %d = %q, Python %q", i, got, want)
		}
	}
	for i, c := range g["language.same_language"] {
		got := language.SameLanguage(decode[string](t, c.Args[0]), decode[string](t, c.Args[1]))
		if want := decode[bool](t, c.Out); got != want {
			t.Errorf("language.same_language case %d = %v, Python %v", i, got, want)
		}
	}
}

func TestContentFilterMatchesPython(t *testing.T) {
	g := helpers(t)
	for i, c := range g["content_filter.fingerprint"] {
		if got, want := contentfilter.Fingerprint(decode[string](t, c.Args[0])), decode[string](t, c.Out); got != want {
			t.Errorf("fingerprint case %d = %q, Python %q", i, got, want)
		}
	}
	for i, c := range g["content_filter.spans_from_llm"] {
		pairs := contentfilter.SpansFromLLM(decode[map[string]any](t, c.Args[0]), decode[[]string](t, c.Args[1]))
		want := decode[[][2]string](t, c.Out)
		got := make([][2]string, len(pairs))
		for j, p := range pairs {
			got[j] = [2]string{p.H, p.Kind}
		}
		if len(got) != 0 || len(want) != 0 {
			if !reflect.DeepEqual(got, want) {
				t.Errorf("spans_from_llm case %d = %v, Python %v", i, got, want)
			}
		}
	}
	for i, c := range g["content_filter.dump_spans"] {
		in := decode[[][2]string](t, c.Args[0])
		pairs := make([]contentfilter.Pair, len(in))
		for j, p := range in {
			pairs[j] = contentfilter.Pair{H: p[0], Kind: p[1]}
		}
		got, want := contentfilter.DumpSpans(pairs), decode[*string](t, c.Out)
		if (got == nil) != (want == nil) || (got != nil && *got != *want) {
			t.Errorf("dump_spans case %d = %v, Python %v", i, got, want)
		}
	}
}

func TestTitleHelpersMatchPython(t *testing.T) {
	g := helpers(t)
	for i, c := range g["pipeline.llm_bool"] {
		if got, want := pipeline.LLMBool(decode[any](t, c.Args[0])), decode[bool](t, c.Out); got != want {
			t.Errorf("llm_bool case %d (%s) = %v, Python %v", i, c.Args[0], got, want)
		}
	}
	for i, c := range g["pipeline._clean_title_from"] {
		title, flag := pipeline.CleanTitleFrom(decode[map[string]any](t, c.Args[0]), decode[string](t, c.Args[1]))
		want := decode[[]any](t, c.Out)
		wantTitle, _ := want[0].(string)
		if title != wantTitle || float64(flag) != want[1].(float64) {
			t.Errorf("_clean_title_from case %d = (%q, %d), Python %v", i, title, flag, want)
		}
	}
}
