package llm

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// testPool connects to a database migrated by the Python migrations; skipped without one.
func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("NEWS_GO_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NEWS_GO_TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	reset := func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM ollama_calls")
		_, _ = pool.Exec(context.Background(), "DELETE FROM settings WHERE key = $1", callLogSetting)
	}
	reset()
	t.Cleanup(reset)
	return pool
}

func callCount(t *testing.T, pool *pgxpool.Pool) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), "SELECT count(*) FROM ollama_calls").Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestCallLogIsOffByDefault(t *testing.T) {
	pool := testPool(t)
	NewCallLog(pool)(CallRecord{Model: "m", Endpoint: "e", OK: true})
	if n := callCount(t, pool); n != 0 {
		t.Fatalf("rows = %d, want 0 while the setting is unset", n)
	}
}

func TestCallLogWritesOneRowPerCallWithPythonNulls(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, "INSERT INTO settings (key, value) VALUES ($1, '1')", callLogSetting); err != nil {
		t.Fatal(err)
	}
	NewCallLog(pool)(CallRecord{Action: "scoring", Model: "m", Endpoint: "http://x", OK: false,
		DurationMS: 12, RequestPreview: "prompt", Err: "Could not reach the endpoint after 3 attempts."})

	var action, model, endpoint, req, errMsg string
	var ok bool
	var status, resp *string
	var ms int
	err := pool.QueryRow(ctx, `SELECT action, model, endpoint, ok, status_code::text, duration_ms,
		request_preview, response_preview, error FROM ollama_calls`).
		Scan(&action, &model, &endpoint, &ok, &status, &ms, &req, &resp, &errMsg)
	if err != nil {
		t.Fatal(err)
	}
	if action != "scoring" || model != "m" || endpoint != "http://x" || ok || ms != 12 || req != "prompt" ||
		errMsg != "Could not reach the endpoint after 3 attempts." {
		t.Fatalf("row = %q %q %q %v %d %q %q", action, model, endpoint, ok, ms, req, errMsg)
	}
	if status != nil || resp != nil {
		t.Fatalf("status_code/response_preview = %v/%v, want NULL like Python's None", status, resp)
	}
}

func TestCallLogKeepsTheNewest200(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, "INSERT INTO settings (key, value) VALUES ($1, '1')", callLogSetting); err != nil {
		t.Fatal(err)
	}
	sink := NewCallLog(pool)
	for i := 0; i < 205; i++ {
		sink(CallRecord{Model: "m", Endpoint: "e", OK: true, DurationMS: int64(i)})
	}
	if n := callCount(t, pool); n != callLogKeep {
		t.Fatalf("rows = %d, want %d", n, callLogKeep)
	}
	var oldest int
	if err := pool.QueryRow(ctx, "SELECT min(duration_ms) FROM ollama_calls").Scan(&oldest); err != nil {
		t.Fatal(err)
	}
	if oldest != 5 {
		t.Fatalf("oldest kept call = %d, want 5 (the first five trimmed)", oldest)
	}
}
