package jobqueue

import "testing"

func TestPayloadRoundTrips(t *testing.T) {
	for _, r := range []Request{{Kind: Poll}, {Kind: Pipeline}, {Kind: RegenPrefs, UserID: 7}} {
		got, err := Parse(r.payload())
		if err != nil || got != r {
			t.Fatalf("Parse(%q) = %+v, %v; want %+v", r.payload(), got, err, r)
		}
	}
}

func TestBadPayloadsAreRejected(t *testing.T) {
	for _, p := range []string{"", "nope", "poll:1", "regen_prefs", "regen_prefs:x", "regen_prefs:0", "regen_prefs:-3"} {
		if _, err := Parse(p); err == nil {
			t.Errorf("Parse(%q) accepted", p)
		}
	}
}
