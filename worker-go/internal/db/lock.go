package db

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// PipelineLockKey is app/pipeline.py _PIPELINE_LOCK_KEY. Both ports must use the
// same number or a Python and a Go worker happily run the pipeline at once,
// double-summarizing and contending for the same GPU.
const PipelineLockKey = 0x7B5EAD01

// Lock is a held advisory lock plus the connection that holds it. The lock is
// session-scoped, so the connection stays out of the pool until Unlock; handing
// it back early would leave the next borrower holding a lock they never took.
type Lock struct {
	conn *pgxpool.Conn
}

// TryLock takes the pipeline lock without waiting. It reports false when another
// process already holds it, which is how app/pipeline.py skips a run rather than queueing.
func (d *DB) TryLock(ctx context.Context) (*Lock, bool, error) {
	conn, err := d.pool.Acquire(ctx)
	if err != nil {
		return nil, false, err
	}

	var held bool
	err = conn.QueryRow(ctx, "SELECT pg_try_advisory_lock($1)", int64(PipelineLockKey)).Scan(&held)
	if err != nil {
		conn.Release()
		return nil, false, err
	}
	if !held {
		conn.Release()
		return nil, false, nil
	}
	return &Lock{conn: conn}, true, nil
}

// Unlock releases the lock and returns its connection to the pool.
func (l *Lock) Unlock(ctx context.Context) error {
	_, err := l.conn.Exec(ctx, "SELECT pg_advisory_unlock($1)", int64(PipelineLockKey))
	l.conn.Release()
	return err
}
