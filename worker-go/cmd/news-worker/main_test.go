package main

import (
	"bytes"
	"strings"
	"testing"
)

// capture points the command's error stream at a buffer for one test.
func capture(t *testing.T) *bytes.Buffer {
	t.Helper()
	buf := &bytes.Buffer{}
	prev := stderr
	stderr = buf
	t.Cleanup(func() { stderr = prev })
	return buf
}

func TestNoFlagsRefusesSchedulerMode(t *testing.T) {
	out := capture(t)
	if got := run(nil); got != 2 {
		t.Errorf("exit code = %d, want 2", got)
	}
	if !strings.Contains(out.String(), "scheduler mode not implemented yet") {
		t.Errorf("output = %q, want the scheduler-mode notice", out.String())
	}
}

func TestUnknownJobIsAUsageError(t *testing.T) {
	out := capture(t)
	if got := run([]string{"--once", "--job", "prune"}); got != 2 {
		t.Errorf("exit code = %d, want 2", got)
	}
	if !strings.Contains(out.String(), "prune") {
		t.Errorf("output %q does not name the rejected job", out.String())
	}
}

func TestEveryJobNameIsAccepted(t *testing.T) {
	// Rejecting a registered id would mean --once could not reproduce one scheduled job.
	// Acceptance is what this tests — the real poll_feeds legitimately fails (exit 1,
	// never 2) without a reachable database here; its behaviour is the contract suite's.
	for _, name := range []string{"poll_feeds", "run_pipeline", "regen_prefs", "retention", "retry_paused"} {
		capture(t)
		if got := run([]string{"--once", "--job", name}); got == exitUsage {
			t.Errorf("run(--once --job %s) rejected a registered id with exit 2", name)
		}
	}
}

func TestJobRequiresOnce(t *testing.T) {
	out := capture(t)
	if got := run([]string{"--job", "retention"}); got != 2 {
		t.Errorf("exit code = %d, want 2", got)
	}
	if !strings.Contains(out.String(), "--job requires --once") {
		t.Errorf("output = %q, want the requires-once error", out.String())
	}
}

func TestUnrecognizedArgumentIsAUsageError(t *testing.T) {
	capture(t)
	if got := run([]string{"--once", "retention"}); got != 2 {
		t.Errorf("exit code = %d, want 2", got)
	}
}

func TestUnknownFlagIsAUsageError(t *testing.T) {
	capture(t)
	if got := run([]string{"--nope"}); got != 2 {
		t.Errorf("exit code = %d, want 2", got)
	}
}
