// Package jobs is the worker's job registry: the scheduler ids --job accepts,
// in the order app/scheduler.py registers them and app/worker.py runs them.
package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/sxntixgo/news/worker-go/internal/config"
	"github.com/sxntixgo/news/worker-go/internal/db"
	"github.com/sxntixgo/news/worker-go/internal/feeds"
	"github.com/sxntixgo/news/worker-go/internal/health"
	"github.com/sxntixgo/news/worker-go/internal/llm"
	"github.com/sxntixgo/news/worker-go/internal/pipeline"
	"github.com/sxntixgo/news/worker-go/internal/retention"
)

// Deps is what a job needs to run: resolved config, the database, the logger.
type Deps struct {
	Cfg config.Config
	DB  *db.DB
	Log *slog.Logger
}

// Func runs one job. An error fails that step only — app/worker.py logs it and
// still runs the rest of the cycle, because a dead feed is no reason to skip retention.
type Func func(ctx context.Context, d *Deps) error

// Job is one scheduler job: the id --job takes, whether --once includes it in the
// full cycle, and what to run.
type Job struct {
	Name      string
	FullCycle bool
	Run       Func
}

// All is every job in the order a full cycle runs them (app/worker.py _all_steps).
// FullCycle follows app/worker.py FULL_CYCLE: regen_prefs is nightly cron work and
// was never part of --once.
var All = []Job{
	{Name: "poll_feeds", FullCycle: true, Run: pollFeeds},
	{Name: "run_pipeline", FullCycle: true, Run: runPipeline},
	{Name: "regen_prefs", Run: regenPrefs},
	{Name: "retention", FullCycle: true, Run: runRetention},
	{Name: "retry_paused", FullCycle: true, Run: retryPaused},
}

// Known reports whether name is one of the registry's job ids.
func Known(name string) bool {
	for _, j := range All {
		if j.Name == name {
			return true
		}
	}
	return false
}

// pollFeeds is app/feeds.py poll_all_feeds: it dials its own connection per
// cycle (internal/db exposes no query API for jobs yet, and the task's file
// list does not let me add one). A feed that fails is recorded inside the
// poller — an error here means the database itself was unreachable.
func pollFeeds(ctx context.Context, d *Deps) error { return feeds.Poll(ctx, d.Cfg.DatabaseURL, d.Log) }

// The remaining steps are stubs until their own tasks land; each names what it will call.
func runner(d *Deps) *pipeline.Runner {
	client := llm.NewClient(time.Duration(d.Cfg.OllamaTimeout)*time.Second, d.Cfg.OllamaHost)
	client.Sink = llm.NewCallLog(d.DB.Pool())
	return &pipeline.Runner{Cfg: d.Cfg, DB: d.DB, LLM: client, Log: d.Log}
}

// runPipeline is app/pipeline.py run_pipeline: score new articles, then summarize.
func runPipeline(ctx context.Context, d *Deps) error {
	_, err := runner(d).Run(ctx)
	return err
}

// regenPrefs is app/pipeline.py regenerate_preferences: every voter's profile.
func regenPrefs(ctx context.Context, d *Deps) error {
	_, err := runner(d).RegeneratePreferences(ctx)
	return err
}

// runRetention is app/retention.py run: prune past the ingest window, inert
// until Settings confirms it. It dials its own connection per cycle like
// pollFeeds does — internal/db exposes no query API for jobs yet.
func runRetention(ctx context.Context, d *Deps) error {
	return retention.Run(ctx, d.Cfg.DatabaseURL, d.Log)
}

// retryPaused is app/health.py retry_paused_feeds: probe the paused feeds whose
// backoff elapsed, reusing feeds.Poll for the fetch itself.
func retryPaused(ctx context.Context, d *Deps) error {
	return health.RetryPaused(ctx, d.Cfg.DatabaseURL, d.Log)
}

// Exported for the web server, which starts the same work from a button (POST /poll,
// /rescore-hidden, /me/preferences/regenerate) on a background goroutine, as the Flask app
// does on a thread.

// PollFeeds polls every feed once.
func PollFeeds(ctx context.Context, d *Deps) error { return pollFeeds(ctx, d) }

// RunPipeline scores and summarizes whatever is waiting.
func RunPipeline(ctx context.Context, d *Deps) error { return runPipeline(ctx, d) }

// Runner is a pipeline runner wired like the worker's.
func Runner(d *Deps) *pipeline.Runner { return runner(d) }
