package main

import (
	"context"

	"github.com/sxntixgo/news/worker-go/internal/jobs"
)

// runOnce runs one cycle, in registry order — app/worker.py _run_once.
//
// With no --job it runs the full cycle; with them, only those jobs, still in
// registry order so a selected subset behaves like the slice of a real cycle. A
// failing step is logged and counted but does not stop the rest: a dead feed is
// no reason to skip retention. The exit code tells the caller.
func runOnce(ctx context.Context, deps *jobs.Deps, all []jobs.Job, only []string) int {
	wanted := make(map[string]bool, len(all))
	if len(only) == 0 {
		for _, job := range all {
			if job.FullCycle {
				wanted[job.Name] = true
			}
		}
	} else {
		for _, name := range only {
			wanted[name] = true
		}
	}

	failed := false
	for _, job := range all {
		if !wanted[job.Name] {
			continue
		}
		deps.Log.Info("Running " + job.Name)
		if err := job.Run(ctx, deps); err != nil {
			failed = true
			deps.Log.Error(job.Name+" failed", "err", err)
		}
	}
	if failed {
		return exitError
	}
	return exitOK
}
