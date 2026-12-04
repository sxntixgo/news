// Package db owns the Postgres connection pool and the two pieces of shared
// state the worker needs before any job runs: settings and the pipeline lock.
package db

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DB wraps the pool app/db.py's engine is: one per process, handed to every job.
type DB struct {
	pool *pgxpool.Pool
}

// Open builds a pool for a pgx DSN (config.Config.DatabaseURL). It does not
// connect: like SQLAlchemy's lazy engine, the first query dials.
func Open(ctx context.Context, dsn string) (*DB, error) {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}
	return &DB{pool: pool}, nil
}

// Close releases every connection in the pool.
func (d *DB) Close() { d.pool.Close() }

// GetSetting reads settings.value, or def when the key has no row — app/db.py get_setting.
func (d *DB) GetSetting(ctx context.Context, key, def string) (string, error) {
	var value string
	err := d.pool.QueryRow(ctx, `SELECT value FROM settings WHERE key = $1`, key).Scan(&value)
	if errors.Is(err, pgx.ErrNoRows) {
		return def, nil
	}
	if err != nil {
		return "", err
	}
	return value, nil
}
