package main

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/sxntixgo/news/worker-go/internal/jobs"
)

// trigger says when a job next fires after a given moment (app/scheduler.py's triggers).
type trigger func(after time.Time) time.Time

// every is APScheduler's "interval" trigger: anchor + k·period, first fire strictly after `after`.
// With no explicit start_date APScheduler anchors at scheduler start, so the first run is one
// period later, never at boot.
func every(period time.Duration, anchor time.Time) trigger {
	return func(after time.Time) time.Time {
		if after.Before(anchor) {
			return anchor
		}
		k := after.Sub(anchor)/period + 1
		return anchor.Add(k * period)
	}
}

// dailyAt is the "cron" trigger with hour and minute: the next hh:mm in the given zone.
func dailyAt(hour, minute int, loc *time.Location) trigger {
	return func(after time.Time) time.Time {
		a := after.In(loc)
		t := time.Date(a.Year(), a.Month(), a.Day(), hour, minute, 0, 0, loc)
		if !t.After(a) {
			t = time.Date(a.Year(), a.Month(), a.Day()+1, hour, minute, 0, 0, loc)
		}
		return t
	}
}

// schedule is init_scheduler's job table. pollEvery is POLL_INTERVAL_MINUTES.
func schedule(start time.Time, pollEvery time.Duration, loc *time.Location) map[string]trigger {
	return map[string]trigger{
		"poll_feeds": every(pollEvery, start),
		// start_date="2000-01-01 00:00:31": fires 31 s past each period boundary, after poll.
		"run_pipeline": every(pollEvery, time.Date(2000, 1, 1, 0, 0, 31, 0, loc)),
		"regen_prefs":  dailyAt(2, 0, loc),
		"retention":    dailyAt(3, 30, loc),
		"retry_paused": every(60*time.Minute, start),
	}
}

// runScheduler runs every job on its trigger until ctx ends, then waits for running jobs
// (scheduler.shutdown(wait=True)). One goroutine per job: like max_instances=1, a job never
// overlaps itself, and a run that overruns its next fire time skips it rather than queueing.
func runScheduler(ctx context.Context, deps *jobs.Deps, all []jobs.Job, triggers map[string]trigger, now func() time.Time) {
	var wg sync.WaitGroup
	names := make([]string, 0, len(all))
	for _, j := range all {
		next, ok := triggers[j.Name]
		if !ok {
			continue
		}
		names = append(names, j.Name)
		wg.Add(1)
		go func(j jobs.Job, next trigger) {
			defer wg.Done()
			for {
				at := next(now())
				timer := time.NewTimer(time.Until(at))
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
				// A shutdown mid-run lets the run finish, as wait=True does.
				if err := j.Run(context.WithoutCancel(ctx), deps); err != nil {
					deps.Log.Error("Job raised", "job", j.Name, "err", err) // _on_job_error
				}
			}
		}(j, next)
	}
	deps.Log.Info("Scheduler started", slog.Any("jobs", names))
	<-ctx.Done()
	wg.Wait()
}
