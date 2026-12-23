package migrate

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// These tests run against a real Postgres 17 (no in-memory mode exists, and the
// whole point is the real DDL). Each creates and drops a throwaway database on
// the server named by NEWS_GO_TEST_DATABASE_URL.

var dbSeq atomic.Int64

func adminURL(t *testing.T) string {
	t.Helper()
	url := os.Getenv("NEWS_GO_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NEWS_GO_TEST_DATABASE_URL not set — skipping migrate integration tests")
	}
	return url
}

// newDB creates a throwaway database and returns its URL with a connected pool.
func newDB(t *testing.T) (string, *pgxpool.Pool) {
	t.Helper()
	admin := adminURL(t)
	name := fmt.Sprintf("m1_%d_%d", os.Getpid(), dbSeq.Add(1))
	url := admin[:strings.LastIndex(admin, "/")] + "/" + name

	ctx := context.Background()
	if err := adminExec(ctx, admin, "CREATE DATABASE "+name); err != nil {
		t.Fatalf("create %s: %v", name, err)
	}
	t.Cleanup(func() {
		_ = adminExec(context.Background(), admin, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
	})

	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatalf("connect %s: %v", name, err)
	}
	t.Cleanup(pool.Close)
	return url, pool
}

func adminExec(ctx context.Context, url, stmt string) error {
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	_, err = conn.Exec(ctx, stmt)
	return err
}

// captureOutput redirects the package's progress lines into a buffer for one test.
func captureOutput(t *testing.T) *bytes.Buffer {
	t.Helper()
	buf := &bytes.Buffer{}
	old := output
	output = buf
	t.Cleanup(func() { output = old })
	return buf
}

func versionAt(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	var v string
	if err := pool.QueryRow(context.Background(), `SELECT version_num FROM alembic_version`).Scan(&v); err != nil {
		t.Fatalf("read alembic_version: %v", err)
	}
	return v
}

func tableExists(t *testing.T, pool *pgxpool.Pool, table string) bool {
	t.Helper()
	var name *string
	if err := pool.QueryRow(context.Background(), `SELECT to_regclass($1)::text`, "public."+table).Scan(&name); err != nil {
		t.Fatalf("to_regclass(%s): %v", table, err)
	}
	return name != nil && *name == table
}

// --- dumps for the data steps --------------------------------------------------

// prefsDump is the data comparison for the preferences rewrite step.
// updated_at is excluded: it defaults to now() and legitimately differs
// between two runs minutes apart.
func prefsDump(t *testing.T, url string) string {
	t.Helper()
	return queryDump(t, url, `SELECT user_id, profile_text FROM preferences ORDER BY user_id`)
}

func queryDump(t *testing.T, url, q string) string {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatalf("connect for data dump: %v", err)
	}
	defer conn.Close(ctx)
	rows, err := conn.Query(ctx, q)
	if err != nil {
		t.Fatalf("query %q: %v", q, err)
	}
	defer rows.Close()
	var sb strings.Builder
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			t.Fatal(err)
		}
		parts := make([]string, len(vals))
		for i, v := range vals {
			parts[i] = fmt.Sprint(v)
		}
		fmt.Fprintf(&sb, "%s\n", strings.Join(parts, "|"))
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return sb.String()
}

// --- runner behaviour ----------------------------------------------------------

func TestUpFromEmpty(t *testing.T) {
	_, pool := newDB(t)
	buf := captureOutput(t)

	if err := Up(context.Background(), pool); err != nil {
		t.Fatalf("Up: %v", err)
	}
	if n := strings.Count(buf.String(), "applied "); n != len(revisions) {
		t.Errorf("applied lines = %d, want %d:\n%s", n, len(revisions), buf.String())
	}
	if got, want := versionAt(t, pool), revisions[len(revisions)-1].id; got != want {
		t.Errorf("alembic_version = %q, want %q", got, want)
	}
	for _, tbl := range []string{"articles", "feeds", "users", "preferences", "ollama_calls"} {
		if !tableExists(t, pool, tbl) {
			t.Errorf("table %s missing after Up", tbl)
		}
	}
}

func TestUpRerunIsNoOp(t *testing.T) {
	_, pool := newDB(t)
	ctx := context.Background()
	if err := Up(ctx, pool); err != nil {
		t.Fatalf("first Up: %v", err)
	}
	buf := captureOutput(t)
	if err := Up(ctx, pool); err != nil {
		t.Fatalf("second Up: %v", err)
	}
	if got := buf.String(); got != "No migrations to apply.\n" {
		t.Errorf("rerun output = %q, want exactly the no-op line", got)
	}
}

func TestUpUnknownRevision(t *testing.T) {
	_, pool := newDB(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, ensureVersionTable); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO alembic_version (version_num) VALUES ('ffffffffffff')`); err != nil {
		t.Fatal(err)
	}

	err := Up(ctx, pool)
	if err == nil || !strings.Contains(err.Error(), "unknown revision") {
		t.Fatalf("Up at unknown revision: got %v, want an unknown-revision error", err)
	}
	// Nothing applied — not even the first revision's tables.
	if tableExists(t, pool, "articles") {
		t.Error("articles was created despite the refused run")
	}
	if v := versionAt(t, pool); v != "ffffffffffff" {
		t.Errorf("stamp changed to %q", v)
	}
}

func TestConcurrentUpsSerialize(t *testing.T) {
	_, pool := newDB(t)
	buf := captureOutput(t)

	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Add(1)
		go func() { defer wg.Done(); errs[i] = Up(context.Background(), pool) }()
	}
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Fatalf("concurrent Up %d: %v", i, err)
		}
	}
	// Exactly one runner did the work; the other waited on the advisory lock and
	// then found head. Total applied lines therefore equals the chain length.
	got := buf.String()
	if n := strings.Count(got, "applied "); n != len(revisions) {
		t.Errorf("total applied lines = %d, want %d (double-apply or interleaving):\n%s", n, len(revisions), got)
	}
	if !strings.Contains(got, "No migrations to apply.") {
		t.Errorf("losing runner printed no no-op line:\n%s", got)
	}
}

func TestUpFailsLoudlyOnBrokenRevision(t *testing.T) {
	// Sanity on the transaction rule: if a revision's SQL dies mid-file, neither
	// its objects nor its stamp survive. Done by pointing applyRevision at a
	// hand-made revision whose second statement is invalid.
	_, pool := newDB(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, ensureVersionTable); err != nil {
		t.Fatal(err)
	}
	rev := revision{id: "deadbeefdead", file: "sql/04_ab6a87caa616.sql"} // valid file…
	// …but stamped as a first INSERT twice would violate the PK; instead break it
	// directly with an injected bad statement via step():
	rev.step = func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `CREATE TABLE should_not_survive (x int); SELECT 1/0;`)
		return err
	}
	if err := applyRevision(ctx, pool, rev, ""); err == nil {
		t.Fatal("expected failure from divide-by-zero step")
	}
	if tableExists(t, pool, "should_not_survive") {
		t.Error("object from the failed revision survived its rolled-back transaction")
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM alembic_version`).Scan(&n); err != nil || n != 0 {
		t.Errorf("stamp table rows = %d (err %v), want 0 — the stamp must roll back with the DDL", n, err)
	}
}

// --- adoption: databases stamped mid-chain ---------------------------------------

func TestUpResumesFromStampedRevision(t *testing.T) {
	_, pool := newDB(t)
	partial := "7e07fa49fd95" // the 7th revision
	upTo(t, pool, partial)

	buf := captureOutput(t)
	if err := Up(context.Background(), pool); err != nil {
		t.Fatalf("Up at stamped %s: %v", partial, err)
	}
	if n := strings.Count(buf.String(), "applied "); n != len(revisions)-7 {
		t.Errorf("applied lines = %d, want %d:\n%s", n, len(revisions)-7, buf.String())
	}
	if got, want := versionAt(t, pool), revisions[len(revisions)-1].id; got != want {
		t.Errorf("version = %q, want head %q", got, want)
	}
}

// --- data steps on a half-migrated database ----------------------------------------

// seedAtC8a seeds one owner, one plain reader and the singleton preferences row at
// revision c8a1f5e29b74 (the one right before d4b8e91c37a2 rewrites that table).
func seedAtC8a(t *testing.T, url string, withOwner bool) {
	t.Helper()
	stmts := `INSERT INTO preferences (id, profile_text) VALUES (1, 'shared profile');`
	if withOwner {
		stmts = `INSERT INTO users (username, password_hash, role) VALUES ('owner', 'x', 'admin'), ('second', 'y', 'user');
` + stmts
	}
	if err := adminExec(context.Background(), url, stmts); err != nil {
		t.Fatalf("seed: %v", err)
	}
}

func TestPreferenceRewriteStep(t *testing.T) {
	cases := []struct {
		name      string
		withOwner bool
		want      string // prefsDump after the rewrite: user_id|profile_text rows
	}{
		// The row survives and claims the oldest account's id.
		{"owner exists", true, "1|shared profile\n"},
		// The step's else-branch: no accounts, nothing to own a profile.
		{"no users at all", false, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			goURL, goPool := newDB(t)
			upTo(t, goPool, "c8a1f5e29b74")
			seedAtC8a(t, goURL, tc.withOwner)
			if err := Up(context.Background(), goPool); err != nil {
				t.Fatalf("Go Up to head: %v", err)
			}
			if got := prefsDump(t, goURL); got != tc.want {
				t.Errorf("preferences = %q, want %q", got, tc.want)
			}
		})
	}
}

// seedArticlesAt7e07 seeds the entity-title corpus at 7e07fa49fd95 (the revision
// right before b3f1c07d4a52). g2/g4 must survive untouched — a bare "&" and an
// unknown entity are not double-encoding.
func seedArticlesAt7e07(t *testing.T, url string) {
	t.Helper()
	const stmts = `
INSERT INTO feeds (id, url) VALUES (1, 'https://example.com/rss');
INSERT INTO articles (feed_id, guid, url, title, clean_title) VALUES
	(1, 'g1', 'https://e.com/1', 'Ben &amp;amp; Jerry&apos;s', NULL),
	(1, 'g2', 'https://e.com/2', 'Tom & Jerry', 'plain & simple'),
	(1, 'g3', 'https://e.com/3', 'Match: A &#8217; B', 'Clean &#39;x&#39; &quot;y&quot;'),
	(1, 'g4', 'https://e.com/4', '&foo; bar;', NULL),
	(1, 'g5', 'https://e.com/5', 'A&nbsp;B', '&#8217;quoted&#8217;');`
	if err := adminExec(context.Background(), url, stmts); err != nil {
		t.Fatalf("seed articles: %v", err)
	}
}

func TestEntityDecodeStep(t *testing.T) {
	goURL, goPool := newDB(t)
	upTo(t, goPool, "7e07fa49fd95")
	seedArticlesAt7e07(t, goURL)
	if err := Up(context.Background(), goPool); err != nil {
		t.Fatalf("Go Up to head: %v", err)
	}

	// What the step must actually produce (the task's common-entity list).
	want := map[int64]string{
		1: "Ben &amp; Jerry's", // one layer peeled, &amp;amp; → &amp;, &apos; → '
		2: "Tom & Jerry",       // bare & untouched
		3: "Match: A \u2019 B", // &#8217; (U+2019); &#39;/&quot; decode in clean_title
		4: "&foo; bar;",        // unknown entity left alone despite matching LIKE
		5: "A\u00a0B",          // &nbsp; → U+00A0
	}
	got := map[int64]string{}
	cleanGot := map[int64]string{}
	rows, err := goPool.Query(context.Background(), `SELECT id, title, COALESCE(clean_title, '') FROM articles`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var title, clean string
		if err := rows.Scan(&id, &title, &clean); err != nil {
			t.Fatal(err)
		}
		got[id] = title
		cleanGot[id] = clean
	}
	for id, w := range want {
		if got[id] != w {
			t.Errorf("article %d title = %q, want %q", id, got[id], w)
		}
	}
	if cleanGot[3] != "Clean 'x' \"y\"" || cleanGot[5] != "’quoted’" {
		t.Errorf("clean_title decode: 3=%q 5=%q", cleanGot[3], cleanGot[5])
	}
	if cleanGot[2] != "plain & simple" {
		t.Errorf("untouched row changed clean_title to %q", cleanGot[2])
	}
}

// upTo drives the Go runner only as far as rev, reusing applyRevision — what the
// parity tests need to seed mid-chain. The public API is Up (always head); this
// exists because a test that cannot stop halfway cannot set up a half-migrated
// fixture.
func upTo(t *testing.T, pool *pgxpool.Pool, rev string) {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, ensureVersionTable); err != nil {
		t.Fatal(err)
	}
	idx := -1
	for i, r := range revisions {
		if r.id == rev {
			idx = i
			break
		}
	}
	if idx < 0 {
		t.Fatalf("unknown revision %q", rev)
	}
	for i := 0; i <= idx; i++ {
		prevID := ""
		if i > 0 {
			prevID = revisions[i-1].id
		}
		if err := applyRevision(ctx, pool, revisions[i], prevID); err != nil {
			t.Fatalf("apply %s: %v", revisions[i].id, err)
		}
	}
}
