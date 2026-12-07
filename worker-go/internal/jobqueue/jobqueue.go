// Package jobqueue hands work from the web server to the worker over Postgres NOTIFY.
//
// Flask ran a manual poll, a rescore and a profile rebuild on a thread inside the web process.
// The Go API does not: the extraction chain those jobs need links go-dateparser, whose
// language tables alone hold ~40 MB from start-up on. The API sends a notification and the
// worker, which carries that chain anyway, runs the job. Fire and forget, like the thread:
// with no worker listening the scheduled run picks the work up within the poll interval.
package jobqueue

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"
)

// Channel is the LISTEN/NOTIFY channel.
const Channel = "news_jobs"

// Kinds of work.
const (
	Poll       = "poll"        // poll every feed, then run the pipeline (POST /poll)
	Pipeline   = "pipeline"    // score and summarize what is queued (POST /rescore-hidden)
	RegenPrefs = "regen_prefs" // one reader's preference profile (POST /me/preferences/regenerate)
)

// Request is one unit of work.
type Request struct {
	Kind   string
	UserID int // RegenPrefs only
}

func (r Request) payload() string {
	if r.Kind == RegenPrefs {
		return RegenPrefs + ":" + strconv.Itoa(r.UserID)
	}
	return r.Kind
}

// Parse reads a notification payload.
func Parse(payload string) (Request, error) {
	kind, arg, _ := strings.Cut(payload, ":")
	switch kind {
	case Poll, Pipeline:
		if arg == "" {
			return Request{Kind: kind}, nil
		}
	case RegenPrefs:
		if id, err := strconv.Atoi(arg); err == nil && id > 0 {
			return Request{Kind: kind, UserID: id}, nil
		}
	}
	return Request{}, fmt.Errorf("unknown job request %q", payload)
}

type execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// Send queues r for the worker.
func Send(ctx context.Context, db execer, r Request) error {
	_, err := db.Exec(ctx, "SELECT pg_notify($1, $2)", Channel, r.payload())
	return err
}
