package llm

import (
	"context"
	"log/slog"

	"github.com/jackc/pgx/v5/pgxpool"
)

// app/call_log.py: off by default, bounded, written by whichever process made the call.
const (
	callLogSetting = "ollama_call_log"
	callLogKeep    = 200 // KEEP: a busy pipeline would otherwise fill the disk with prompts
)

// NewCallLog is call_log.install's sink. Each record is written in its own short
// transaction, so a debug log can never roll back real work or be rolled back with it,
// and any failure is logged and swallowed: logging must not break a call.
func NewCallLog(pool *pgxpool.Pool) CallSink {
	return func(r CallRecord) {
		ctx := context.Background()
		if err := writeCall(ctx, pool, r); err != nil {
			slog.Debug("Could not write the Ollama call log", "err", err)
		}
	}
}

func writeCall(ctx context.Context, pool *pgxpool.Pool, r CallRecord) error {
	var enabled string
	err := pool.QueryRow(ctx, "SELECT value FROM settings WHERE key = $1", callLogSetting).Scan(&enabled)
	if err != nil || enabled != "1" { // no row: get_setting's "" default, so off
		return nil
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
		INSERT INTO ollama_calls (action, model, endpoint, ok, status_code, duration_ms,
		                          request_preview, response_preview, error)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		nullStr(r.Action), r.Model, r.Endpoint, r.OK, nullInt(r.StatusCode), r.DurationMS,
		r.RequestPreview, nullStr(r.ResponsePreview), nullStr(r.Err)); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM ollama_calls WHERE id IN (
			SELECT id FROM ollama_calls ORDER BY at DESC OFFSET $1)`, callLogKeep); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Python passes None for these; CallRecord carries zero values, stored as NULL.
func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func nullInt(n int) any {
	if n == 0 {
		return nil
	}
	return n
}
