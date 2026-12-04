package health

import (
	"testing"
	"time"
)

// The backoff ladder from app/health.py RETRY_BACKOFF_HOURS, indexed by
// failures past AUTO_PAUSE_AFTER_FAILURES (5). A feed that keeps failing is
// probed ever more slowly rather than hammered or abandoned.
func TestBackoffWidensWithFailures(t *testing.T) {
	for _, tc := range []struct {
		failures int
		want     time.Duration
	}{
		{0, time.Hour}, // never clamped below the base window (max(0, f-5))
		{4, time.Hour},
		{5, time.Hour}, // just auto-paused: the base window
		{6, 4 * time.Hour},
		{7, 12 * time.Hour},
		{8, 24 * time.Hour},
		{99, 24 * time.Hour}, // the ladder's top is its cap
	} {
		if got := backoff(tc.failures); got != tc.want {
			t.Errorf("backoff(%d) = %v, want %v", tc.failures, got, tc.want)
		}
	}
}

// dueForRetry is app/health.py due_for_retry: a feed never probed is always
// due; otherwise its own window must have elapsed — at the boundary inclusive.
func TestDueForRetry(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	at := func(d time.Duration) *time.Time {
		v := now.Add(-d)
		return &v
	}
	rows := []pausedFeed{
		{id: 1, failures: 5, lastPolled: nil},                  // never probed → due
		{id: 2, failures: 5, lastPolled: at(3 * time.Hour)},    // past the 1h base → due
		{id: 3, failures: 5, lastPolled: at(30 * time.Minute)}, // inside it → not
		{id: 4, failures: 7, lastPolled: at(5 * time.Hour)},    // needs 12h → not
		{id: 5, failures: 8, lastPolled: at(24 * time.Hour)},   // due exactly at the boundary
	}

	var got []int
	for _, f := range dueForRetry(rows, now) {
		got = append(got, f.id)
	}
	want := []int{1, 2, 5}
	if len(got) != len(want) {
		t.Fatalf("due = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("due = %v, want %v", got, want)
		}
	}
}
