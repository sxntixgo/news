package llm

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

// Vectors recorded against the removed Python ollama_client.py; its generator was
// deleted with Python on 2026-12-22, so these are now fixed reference data.
// The scorer and summarizer parse their replies through these, so the Go port
// must recover exactly what Python recovered — byte-exact strings for the
// scanner, and the same parsed fields (floats within 1e-9) for the validator.
func TestHelpersMatchPythonGolden(t *testing.T) {
	raw, err := os.ReadFile("../golden/testdata/helpers.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}

	for _, c := range loadCases(t, doc["ollama_client._extract_json_object"]) {
		want := ""
		if string(c.Out) != "null" {
			if err := json.Unmarshal(c.Out, &want); err != nil {
				t.Fatalf("extract case out %s: %v", c.Out, err)
			}
		}
		if got := extractJSONObject(arg(t, c)); got != want {
			t.Errorf("extractJSONObject(%q) = %q, Python %q", arg(t, c), got, want)
		}
	}

	for _, c := range loadCases(t, doc["ollama_client._validate_json"]) {
		var want map[string]any
		if string(c.Out) != "null" {
			if err := json.Unmarshal(c.Out, &want); err != nil {
				t.Fatalf("validate case out %s: %v", c.Out, err)
			}
		}
		got := validateJSON(arg(t, c))
		if want == nil {
			if got != nil {
				t.Errorf("validateJSON(%q) = %v, Python nil", arg(t, c), got)
			}
			continue
		}
		if !sameMap(got, want) {
			t.Errorf("validateJSON(%q) = %v, Python %v", arg(t, c), got, want)
		}
	}
}

type goldenCase struct {
	Args []string        `json:"args"`
	Out  json.RawMessage `json:"out"`
}

func loadCases(t *testing.T, raw json.RawMessage) []goldenCase {
	t.Helper()
	var cases []goldenCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	return cases
}

func arg(t *testing.T, c goldenCase) string {
	t.Helper()
	if len(c.Args) != 1 {
		t.Fatalf("expected one argument, got %v", c.Args)
	}
	return c.Args[0]
}

// sameMap compares parsed JSON values as Python would see them: floats within
// the 1e-9 tolerance the task allows, strings exactly.
func sameMap(got, want map[string]any) bool {
	if got == nil || len(got) != len(want) {
		return false
	}
	for k, w := range want {
		g, ok := got[k]
		if !ok {
			return false
		}
		switch wantVal := w.(type) {
		case float64:
			gotVal, ok := g.(float64)
			if !ok || math.Abs(gotVal-wantVal) > 1e-9 {
				return false
			}
		default:
			if g != w {
				return false
			}
		}
	}
	return true
}
