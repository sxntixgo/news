package web

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

type golden struct {
	Secret  string `json:"secret"`
	Cookies []struct {
		Session map[string]any `json:"session"`
		Cookie  string         `json:"cookie"`
	} `json:"cookies"`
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

func TestDecodesFlaskCookies(t *testing.T) {
	g := loadGolden(t)
	c := newSessionCodec(g.Secret, 0)
	for _, k := range g.Cookies {
		got, err := c.Decode(k.Cookie)
		if err != nil {
			t.Fatalf("%s: %v", k.Cookie, err)
		}
		a, _ := json.Marshal(got)
		b, _ := json.Marshal(k.Session)
		if string(a) != string(b) {
			t.Errorf("decoded %s, want %s", a, b)
		}
	}
}

func TestRefusesForgedExpiredAndOtherSecrets(t *testing.T) {
	g := loadGolden(t)
	cookie := g.Cookies[0].Cookie
	if _, err := newSessionCodec("another-secret", 0).Decode(cookie); err == nil {
		t.Error("accepted a cookie signed with another secret")
	}
	if _, err := newSessionCodec(g.Secret, 0).Decode(cookie[:len(cookie)-2] + "AA"); err == nil {
		t.Error("accepted a forged signature")
	}
	if _, err := newSessionCodec(g.Secret, time.Second).Decode(cookie); err == nil {
		t.Error("accepted an expired cookie")
	}
}

func TestRoundTripIncludingCompression(t *testing.T) {
	c := newSessionCodec("s", time.Hour)
	for _, s := range []map[string]any{
		{"user_id": 3, "_permanent": true},
		{"oidc_pending": map[string]any{"state": string(make([]byte, 0)) + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "verifier": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}},
	} {
		enc, err := c.Encode(s)
		if err != nil {
			t.Fatal(err)
		}
		dec, err := c.Decode(enc)
		if err != nil {
			t.Fatalf("%s: %v", enc, err)
		}
		a, _ := json.Marshal(dec)
		b, _ := json.Marshal(s)
		if string(a) != string(b) {
			t.Errorf("round trip %s != %s", a, b)
		}
	}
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
