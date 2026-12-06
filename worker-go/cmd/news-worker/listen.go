package main

import (
	"context"
	"time"

	"github.com/sxntixgo/news/worker-go/internal/jobqueue"
	"github.com/sxntixgo/news/worker-go/internal/jobs"
)

// listen runs the work the web server hands over (internal/jobqueue) until ctx ends. One
// request at a time, on one dedicated connection, re-dialled after an error. The pipeline's
// advisory lock keeps a requested run from overlapping a scheduled one.
func listen(ctx context.Context, deps *jobs.Deps) {
	for ctx.Err() == nil {
		if err := listenOnce(ctx, deps); err != nil && ctx.Err() == nil {
			deps.Log.Warn("job listener: reconnecting", "err", err)
			select {
			case <-ctx.Done():
			case <-time.After(5 * time.Second):
			}
		}
	}
}

func listenOnce(ctx context.Context, deps *jobs.Deps) error {
	conn, err := deps.DB.Pool().Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, "LISTEN "+jobqueue.Channel); err != nil {
		return err
	}
	deps.Log.Info("Listening for job requests", "channel", jobqueue.Channel)
	for {
		n, err := conn.Conn().WaitForNotification(ctx)
		if err != nil {
			conn.Conn().Close(context.Background()) // never hand a connection mid-LISTEN back to the pool
			return err
		}
		req, err := jobqueue.Parse(n.Payload)
		if err != nil {
			deps.Log.Warn("job listener: ignored", "err", err)
			continue
		}
		runRequest(context.WithoutCancel(ctx), deps, req) // a shutdown lets the run finish, like the scheduler
	}
}

func runRequest(ctx context.Context, deps *jobs.Deps, req jobqueue.Request) {
	deps.Log.Info("Requested job", "kind", req.Kind, "user", req.UserID)
	var err error
	switch req.Kind {
	case jobqueue.Poll:
		if err = jobs.PollFeeds(ctx, deps); err == nil {
			err = jobs.RunPipeline(ctx, deps)
		}
	case jobqueue.Pipeline:
		err = jobs.RunPipeline(ctx, deps)
	case jobqueue.RegenPrefs:
		_, err = jobs.Runner(deps).RegenerateFor(ctx, req.UserID)
	}
	if err != nil {
		deps.Log.Error("Requested job failed", "kind", req.Kind, "err", err)
	}
}
