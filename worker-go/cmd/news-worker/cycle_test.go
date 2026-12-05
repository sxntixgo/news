package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/sxntixgo/news/worker-go/internal/config"
	"github.com/sxntixgo/news/worker-go/internal/jobs"
)

func TestOnceRunsTheFullCycleInOrder(t *testing.T) {
	logs := &bytes.Buffer{}
	if got := runOnce(context.Background(), depsWith(logs), stubbedRegistry(), nil); got != 0 {
		t.Errorf("exit code = %d, want 0", got)
	}

	// app/worker.py FULL_CYCLE in _all_steps order; regen_prefs is nightly cron work.
	got := ranNames(logs.String())
	want := []string{"poll_feeds", "run_pipeline", "retention", "retry_paused"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("ran %v, want %v", got, want)
	}
}

func TestSelectedJobsStillRunInCycleOrder(t *testing.T) {
	logs := &bytes.Buffer{}
	if got := runOnce(context.Background(), depsWith(logs), stubbedRegistry(), []string{"retention", "poll_feeds"}); got != 0 {
		t.Errorf("exit code = %d, want 0", got)
	}
	if got := ranNames(logs.String()); strings.Join(got, ",") != "poll_feeds,retention" {
		t.Errorf("ran %v, want poll_feeds then retention regardless of flag order", got)
	}
}

func TestOneJobRunsEvenOutsideTheFullCycle(t *testing.T) {
	logs := &bytes.Buffer{}
	runOnce(context.Background(), depsWith(logs), stubbedRegistry(), []string{"regen_prefs"})
	if got := ranNames(logs.String()); strings.Join(got, ",") != "regen_prefs" {
		t.Errorf("ran %v, want regen_prefs alone", got)
	}
}

func TestFailingStepIsLoggedAndTheRestStillRun(t *testing.T) {
	logs := &bytes.Buffer{}
	all := []jobs.Job{
		{Name: "first", FullCycle: true, Run: func(context.Context, *jobs.Deps) error { return nil }},
		{Name: "second", FullCycle: true, Run: func(context.Context, *jobs.Deps) error {
			return errors.New("boom")
		}},
		{Name: "third", FullCycle: true, Run: func(context.Context, *jobs.Deps) error { return nil }},
	}

	got := runOnce(context.Background(), depsWith(logs), all, nil)
	if got != 1 {
		t.Errorf("exit code = %d, want 1 when a step failed", got)
	}
	text := logs.String()
	for _, name := range []string{"first", "second", "third"} {
		if !strings.Contains(text, "Running "+name) {
			t.Errorf("%s never ran:\n%s", name, text)
		}
	}
	if !strings.Contains(text, "second failed") || !strings.Contains(text, "boom") {
		t.Errorf("the failure was not logged:\n%s", text)
	}
}

// depsWith returns a Deps whose log lands in w. The registry runs here are
// no-ops, so it needs no database — the real poll_feeds gets one from the
// contract suite instead.
func depsWith(w io.Writer) *jobs.Deps {
	return &jobs.Deps{Log: config.NewLogger("", w)}
}

// stubbedRegistry copies jobs.All with every Run replaced by a no-op, so
// runOnce's ordering rules can be tested without a database. The registry's
// contents are asserted in internal/jobs; poll_feeds' behaviour lives in the
// contract suite — running it for real here would need a live Postgres.
func stubbedRegistry() []jobs.Job {
	stubs := make([]jobs.Job, 0, len(jobs.All))
	for _, j := range jobs.All {
		stubs = append(stubs, jobs.Job{Name: j.Name, FullCycle: j.FullCycle,
			Run: func(context.Context, *jobs.Deps) error { return nil }})
	}
	return stubs
}

// ranNames reads back the jobs runOnce logged, in order.
func ranNames(logs string) []string {
	var names []string
	for _, line := range strings.Split(logs, "\n") {
		_, after, ok := strings.Cut(line, "msg=")
		if !ok {
			continue
		}
		if name, ok := strings.CutPrefix(strings.Trim(after, `"`), "Running "); ok {
			names = append(names, name)
		}
	}
	return names
}
