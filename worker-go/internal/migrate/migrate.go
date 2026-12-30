// Package migrate applies the database migrations with the Go binary itself; since
// Python was dropped on 2026-12-22 it is the only migrator and this chain is the
// sole source of truth. sql/ holds each revision's DDL (its header names the
// Alembic revision it was generated from) and the two data-only revisions run as
// Go steps. A new revision means one SQL file plus one entry in `revisions` here.
// The version table keeps Alembic's name and DDL so databases stamped before the
// cutover — including production, live since 2026-12-21 — adopt this runner as-is.
package migrate

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// revision is one Alembic migration: its id, the embedded SQL file (DDL for all
// but 08, which carries none), and an optional Go data step that runs in the same
// transaction as the version stamp.
type revision struct {
	id   string
	file string
	step func(ctx context.Context, tx pgx.Tx) error
}

// revisions is the chain in Alembic's down_revision order — do not sort it by
// filename: 08 (b3f1c07d4a52) sits between 07 and 09 because that is where the
// revision graph puts it.
var revisions = []revision{
	{"3200ee6cd13a", "sql/01_3200ee6cd13a.sql", nil},
	{"832d3649d98b", "sql/02_832d3649d98b.sql", nil},
	{"1a4ea49edd9e", "sql/03_1a4ea49edd9e.sql", nil},
	{"ab6a87caa616", "sql/04_ab6a87caa616.sql", nil},
	{"0e7efcda2468", "sql/05_0e7efcda2468.sql", nil},
	{"14c87b572311", "sql/06_14c87b572311.sql", nil},
	{"7e07fa49fd95", "sql/07_7e07fa49fd95.sql", nil},
	{"b3f1c07d4a52", "sql/08_b3f1c07d4a52.sql", decodeTitleEntities},
	{"c8a1f5e29b74", "sql/09_c8a1f5e29b74.sql", nil},
	{"d4b8e91c37a2", "sql/10_d4b8e91c37a2.sql", nil},
	{"e5c2a83f7b19", "sql/11_e5c2a83f7b19.sql", nil},
	{"f1a7d92c4e83", "sql/12_f1a7d92c4e83.sql", nil},
	{"3efe4499b052", "sql/13_3efe4499b052.sql", nil},
	{"a7c3d5e9f1b2", "sql/14_a7c3d5e9f1b2.sql", nil},
	{"9d4e6a8c2f71", "sql/15_9d4e6a8c2f71.sql", nil},
	{"c8e5a2d94f17", "sql/16_c8e5a2d94f17.sql", nil},
	{"d2f6b8a4c391", "sql/17_d2f6b8a4c391.sql", nil},
	{"e3a7c9b5d402", "sql/18_e3a7c9b5d402.sql", nil},
	{"f4b8d0c6e513", "sql/19_f4b8d0c6e513.sql", nil},
	{"a5c9e1d7f624", "sql/20_a5c9e1d7f624.sql", nil},
	{"b6d0f2e8a735", "sql/21_b6d0f2e8a735.sql", nil},
	{"4f5ced9b6f5c", "sql/22_4f5ced9b6f5c.sql", nil},
	{"352a7914fce1", "sql/23_352a7914fce1.sql", nil},
}

// advisoryLockKey is this runner's pg_advisory_lock key. Deliberately distinct
// from the pipeline lock (internal/db/lock.go): only two migration runs need to
// serialize against each other, never a migration against a scoring job.
const advisoryLockKey int64 = 7_273_001

// output is where progress lines go; tests swap it to assert the no-op line.
var output io.Writer = os.Stdout

// Up brings the database to the last of revisions, printing one line per
// applied revision or "No migrations to apply.". A stamped version this binary
// does not know is an error and nothing is applied: skipping ahead of an unknown
// revision would run later DDL against a schema it was not written for, and
// downgrades through Go revisions do not exist.
func Up(ctx context.Context, pool *pgxpool.Pool) error {
	// One connection, held on a session advisory lock for the whole run: two
	// containers booting at once must not interleave DDL. Session-scoped (not
	// xact) because the lock has to outlive every per-revision transaction; the
	// defer unlocks even if applying a revision panics, and releasing the conn
	// back to the pool after that would hand out an still-locked connection —
	// so unlock runs before release (LIFO: acquired first, released last).
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("migrate: acquire connection: %w", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, "SELECT pg_advisory_lock($1)", advisoryLockKey); err != nil {
		return fmt.Errorf("migrate: advisory lock: %w", err)
	}
	defer func() {
		_, _ = conn.Exec(context.WithoutCancel(ctx), "SELECT pg_advisory_unlock($1)", advisoryLockKey)
	}()

	current, err := currentVersion(ctx, pool)
	if err != nil {
		return err
	}
	start := 0
	if current != "" {
		i := slices.IndexFunc(revisions, func(r revision) bool { return r.id == current })
		if i < 0 {
			return fmt.Errorf("migrate: database is at unknown revision %q; this binary knows up to %q and cannot downgrade", current, revisions[len(revisions)-1].id)
		}
		start = i + 1
	}

	for i := start; i < len(revisions); i++ {
		prevID := ""
		if i > 0 {
			prevID = revisions[i-1].id
		}
		if err := applyRevision(ctx, pool, revisions[i], prevID); err != nil {
			return fmt.Errorf("migrate: revision %s: %w", revisions[i].id, err)
		}
		fmt.Fprintf(output, "applied %s\n", revisions[i].id)
	}
	if start == len(revisions) {
		fmt.Fprintln(output, "No migrations to apply.")
	}
	return nil
}

// UpFromURL connects to rawURL (either DSN scheme spelling is accepted) and runs
// Up. The "+psycopg" fix mirrors config.pgxDSN for the same reason: that scheme
// belongs to SQLAlchemy, not pgx.
func UpFromURL(ctx context.Context, rawURL string) error {
	if rawURL == "" {
		return errors.New("migrate: DATABASE_URL is not set")
	}
	dsn := strings.Replace(rawURL, "postgresql+psycopg", "postgres", 1)
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return fmt.Errorf("migrate: connect: %w", err)
	}
	defer pool.Close()
	return Up(ctx, pool)
}

// applyRevision runs one revision's SQL plus its data step and the version stamp
// in a single transaction: either the schema change and alembic_version move
// together or neither does. The stamp is UPDATE ... WHERE version_num = prevID —
// if another runner moved the stamp concurrently, zero rows update and the whole
// transaction rolls back instead of double-applying.
func applyRevision(ctx context.Context, pool *pgxpool.Pool, rev revision, prevID string) (err error) {
	// A panic mid-DDL must still return an error so Up unwinds normally; the
	// registered tx.Rollback below runs first and aborts the transaction.
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()

	sql, err := migrationSQL(rev.file)
	if err != nil {
		return err
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }() // no-op once committed

	if hasStatements(sql) {
		if _, err := tx.Exec(ctx, sql); err != nil {
			return err
		}
	}
	if rev.step != nil {
		if err := rev.step(ctx, tx); err != nil {
			return err
		}
	}
	if prevID == "" {
		if _, err := tx.Exec(ctx, "INSERT INTO alembic_version (version_num) VALUES ($1)", rev.id); err != nil {
			return err
		}
	} else if _, err := tx.Exec(ctx, "UPDATE alembic_version SET version_num = $1 WHERE version_num = $2", rev.id, prevID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Alembic's own stamp-table DDL, copied verbatim: every pre-cutover database —
// production included — carries exactly this table, which is what lets this
// runner adopt a database stamped by the old one.
const ensureVersionTable = `CREATE TABLE IF NOT EXISTS alembic_version (
    version_num VARCHAR(32) NOT NULL,
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
)`

// currentVersion creates the stamp table if Alembic never ran here and reports
// the single stamped revision, or "" for an empty table — what env.py calls
// "no version" and treats as base. Two rows is corruption, not a state to pick
// a revision out of.
func currentVersion(ctx context.Context, pool *pgxpool.Pool) (string, error) {
	if _, err := pool.Exec(ctx, ensureVersionTable); err != nil {
		return "", fmt.Errorf("migrate: create alembic_version: %w", err)
	}
	var version *string
	var n int
	if err := pool.QueryRow(ctx, "SELECT max(version_num), count(*) FROM alembic_version").Scan(&version, &n); err != nil {
		return "", fmt.Errorf("migrate: read alembic_version: %w", err)
	}
	if n > 1 {
		return "", fmt.Errorf("migrate: alembic_version holds %d rows; expected at most one revision", n)
	}
	if version == nil {
		return "", nil
	}
	return *version, nil
}
