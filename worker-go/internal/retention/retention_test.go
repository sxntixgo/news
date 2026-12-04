package retention

import "testing"

// app/retention.py retention_days: max(0, int(raw)) with the default on any
// unparsable value. A negative setting clamps to 0, which disables pruning —
// it never becomes a zero-day window that hoovers the table.
func TestRetentionDaysParsing(t *testing.T) {
	for _, tc := range []struct {
		raw  string
		want int
	}{
		{"15", 15},
		{"30", 30},
		{"0", 0},
		{"-3", 0},            // max(0, int(raw)) — disabled, not the window |raw|
		{"", defaultDays},    // int("") raises → default
		{"abc", defaultDays}, // int("abc") raises → default
		{"15.5", defaultDays},
		{" 20 ", 20}, // Python's int() tolerates surrounding space
	} {
		if got := retentionDays(tc.raw); got != tc.want {
			t.Errorf("retentionDays(%q) = %d, want %d", tc.raw, got, tc.want)
		}
	}
}
