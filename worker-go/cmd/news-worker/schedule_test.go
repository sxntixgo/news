package main

import (
	"testing"
	"time"
)

func TestIntervalFiresOnePeriodAfterStartThenEveryPeriod(t *testing.T) {
	start := time.Date(2026, 12, 5, 10, 7, 12, 0, time.UTC)
	next := every(30*time.Minute, start)
	if got := next(start); !got.Equal(start.Add(30 * time.Minute)) {
		t.Errorf("first fire %v, want start+30m", got)
	}
	if got := next(start.Add(45 * time.Minute)); !got.Equal(start.Add(60 * time.Minute)) {
		t.Errorf("after an overrun %v, want the next boundary (start+60m), not a queued one", got)
	}
}

func TestPipelineIsAnchoredAt31SecondsPastThePeriod(t *testing.T) {
	tr := schedule(time.Now(), 30*time.Minute, time.UTC)["run_pipeline"]
	got := tr(time.Date(2026, 12, 5, 10, 7, 12, 0, time.UTC))
	if want := time.Date(2026, 12, 5, 10, 30, 31, 0, time.UTC); !got.Equal(want) {
		t.Errorf("pipeline fires %v, want %v", got, want)
	}
	got = tr(time.Date(2026, 12, 5, 10, 30, 31, 0, time.UTC))
	if want := time.Date(2026, 12, 5, 11, 0, 31, 0, time.UTC); !got.Equal(want) {
		t.Errorf("fire time is exclusive: got %v, want %v", got, want)
	}
}

func TestDailyJobsFireAtTheirHourInTheSchedulerZone(t *testing.T) {
	loc := time.FixedZone("ART", -3*3600)
	tr := schedule(time.Now(), 30*time.Minute, loc)
	before := time.Date(2026, 12, 5, 1, 0, 0, 0, loc)
	if got, want := tr["regen_prefs"](before), time.Date(2026, 12, 5, 2, 0, 0, 0, loc); !got.Equal(want) {
		t.Errorf("regen_prefs %v, want %v", got, want)
	}
	after := time.Date(2026, 12, 5, 3, 30, 0, 0, loc)
	if got, want := tr["retention"](after), time.Date(2026, 12, 6, 3, 30, 0, 0, loc); !got.Equal(want) {
		t.Errorf("retention at exactly 03:30 must wait a day: %v, want %v", got, want)
	}
}

func TestEveryJobHasATrigger(t *testing.T) {
	tr := schedule(time.Now(), 30*time.Minute, time.UTC)
	for _, name := range jobNames() {
		if tr[name] == nil {
			t.Errorf("job %s has no trigger: it would never run in scheduler mode", name)
		}
	}
}
