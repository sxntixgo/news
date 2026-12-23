package web

// The signed-cookie session codec this file used to test was deleted with the
// gokit v0.2.0 adoption (sessions are rows now, and nothing reads Flask cookies
// any more). What survives from golden_session.json is the password-hash half:
// Python's hashes must keep verifying forever.

import (
	"encoding/json"
	"os"
	"testing"
)

type golden struct {
	Hashes []struct {
		Password string `json:"password"`
		Hash     string `json:"hash"`
	} `json:"hashes"`
}

func loadGolden(t *testing.T) golden {
	raw, err := os.ReadFile("testdata/golden_session.json")
	if err != nil {
		t.Fatal(err)
	}
	var g golden
	if err := json.Unmarshal(raw, &g); err != nil {
		t.Fatal(err)
	}
	return g
}

func TestWerkzeugHashes(t *testing.T) {
	g := loadGolden(t)
	for _, h := range g.Hashes {
		if !verifyPassword(h.Hash, h.Password) {
			t.Errorf("did not verify %s", h.Hash[:30])
		}
		if verifyPassword(h.Hash, h.Password+"x") {
			t.Errorf("verified a wrong password for %s", h.Hash[:30])
		}
	}
	mine := hashPassword("pw-1234567890")
	if !verifyPassword(mine, "pw-1234567890") || verifyPassword(mine, "nope") {
		t.Error("own hash does not round-trip")
	}
}
