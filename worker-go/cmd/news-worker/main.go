// Command news-worker is the Go port of app/worker.py (see docs/plans/2026-12-04-go-worker-plan.md).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata" // TZ works on distroless, which has no zoneinfo; scheduler cron jobs use it

	"github.com/sxntixgo/news/worker-go/internal/config"
	"github.com/sxntixgo/news/worker-go/internal/db"
	"github.com/sxntixgo/news/worker-go/internal/jobs"
)

// Exit codes follow app/worker.py under argparse: a usage error is 2, and main()
// turns a failed step of --once into a 1 that SystemExit carries out.
const (
	exitOK    = 0
	exitError = 1
	exitUsage = 2
)

// stderr is where every complaint goes; a variable so the flag tests can read it.
var stderr io.Writer = os.Stderr

func main() { os.Exit(run(os.Args[1:])) }

// jobFlags collects a repeatable --job, which is what app/worker.py's action="append" is.
type jobFlags []string

func (j *jobFlags) String() string         { return strings.Join(*j, ",") }
func (j *jobFlags) Set(value string) error { *j = append(*j, value); return nil }

func run(args []string) int {
	fs := flag.NewFlagSet("news-worker", flag.ContinueOnError)
	fs.SetOutput(stderr)
	once := fs.Bool("once", false, "run one full cycle (poll, pipeline, retention, retries) and exit")
	var only jobFlags
	fs.Var(&only, "job", "with --once, run only this job instead of the full cycle (repeatable; one of "+
		strings.Join(jobNames(), ", ")+")")

	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return exitOK // argparse exits 0 on --help, having printed the usage
		}
		return exitUsage // flag has already said which one and why
	}
	for _, name := range only {
		if !jobs.Known(name) {
			// Choices are checked while parsing, so this is flagged before anything else about the command line.
			fmt.Fprintf(stderr, "news-worker: error: argument --job: invalid choice: %q\n", name)
			return exitUsage
		}
	}
	if rest := fs.Args(); len(rest) > 0 {
		fmt.Fprintf(stderr, "news-worker: error: unrecognized arguments: %s\n", strings.Join(rest, " "))
		return exitUsage
	}
	if len(only) > 0 && !*once {
		// Without --once there is no cycle to filter, and the scheduler would run every job
		// while appearing to have been told to run one. Refuse rather than ignore it.
		fmt.Fprintln(stderr, "news-worker: error: --job requires --once")
		return exitUsage
	}

	cfg, err := config.FromEnv()
	if err != nil {
		fmt.Fprintf(stderr, "news-worker: %v\n", err)
		return exitError
	}

	pool, err := db.Open(context.Background(), cfg.DatabaseURL)
	if err != nil {
		fmt.Fprintf(stderr, "news-worker: %v\n", err)
		return exitError
	}
	defer pool.Close()

	logger := config.NewLogger(cfg.LogFormat, os.Stdout)
	slog.SetDefault(logger) // packages that log through slog's default (llm, extract) share the format
	deps := &jobs.Deps{Cfg: cfg, DB: pool, Log: logger}
	if *once {
		return runOnce(context.Background(), deps, jobs.All, only)
	}
	// app/worker.py: the scheduler runs until SIGTERM/SIGINT, then lets running jobs finish.
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	period := time.Duration(cfg.PollIntervalMinutes) * time.Minute
	listening := make(chan struct{})
	go func() { listen(ctx, deps); close(listening) }()
	runScheduler(ctx, deps, jobs.All, schedule(time.Now(), period, time.Local), time.Now)
	<-listening
	deps.Log.Info("Scheduler stopped")
	return exitOK
}

// jobNames lists the ids --job accepts, in registry order.
func jobNames() []string {
	names := make([]string, 0, len(jobs.All))
	for _, j := range jobs.All {
		names = append(names, j.Name)
	}
	return names
}
