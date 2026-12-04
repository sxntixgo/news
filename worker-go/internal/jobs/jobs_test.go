package jobs

import (
	"context"
	"testing"
)

func TestRegistryMatchesAppWorker(t *testing.T) {
	// app/worker.py JOB_NAMES and FULL_CYCLE, in _all_steps order.
	want := []Job{
		{Name: "poll_feeds", FullCycle: true},
		{Name: "run_pipeline", FullCycle: true},
		{Name: "regen_prefs"}, // nightly cron work, not part of --once
		{Name: "retention", FullCycle: true},
		{Name: "retry_paused", FullCycle: true},
	}
	if len(All) != len(want) {
		t.Fatalf("registry has %d jobs, want %d", len(All), len(want))
	}
	for i, w := range want {
		got := All[i]
		if got.Name != w.Name || got.FullCycle != w.FullCycle {
			t.Errorf("All[%d] = {%q fullcycle:%v}, want {%q fullcycle:%v}",
				i, got.Name, got.FullCycle, w.Name, w.FullCycle)
		}
		if got.Run == nil {
			t.Errorf("job %q has no Run", got.Name)
		}
	}
}

func TestKnownRejectsUnknownNames(t *testing.T) {
	for _, name := range []string{"poll_feeds", "run_pipeline", "regen_prefs", "retention", "retry_paused"} {
		if !Known(name) {
			t.Errorf("Known(%q) = false", name)
		}
	}
	for _, name := range []string{"", "Poll_Feeds", "prune", "poll feeds"} {
		if Known(name) {
			t.Errorf("Known(%q) = true", name)
		}
	}
}

func TestStubsSucceed(t *testing.T) {
	// poll_feeds is implemented now — feeds' own tests and the contract suite
	// judge it; what remains must still shrug off an empty Deps.
	for _, j := range All {
		if j.Name == "poll_feeds" {
			continue
		}
		if err := j.Run(context.Background(), &Deps{}); err != nil {
			t.Errorf("%s: %v", j.Name, err)
		}
	}
}
