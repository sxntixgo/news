package web

// First-run setup (gokit setup): until an admin exists, the account that becomes the admin needs
// the one-time code the server printed to its log at startup — reaching a fresh install first is
// not enough. Only the admin-making registration is gated; once an admin exists the gate is done
// for good and registration works as before. Accounts SSO created never count as "the first
// account": an admin they are counts, a plain SSO user does not.

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sxntixgo/gokit/audit"
	"github.com/sxntixgo/gokit/setup"
)

// adminNeededSQL: no admin anyone can sign in as (a password, or SSO-managed). The empty-hash
// owner row the Flask era left behind is not one.
const adminNeededSQL = `SELECT NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND status = 'active' AND (password_hash <> '' OR sso_managed))`

var errSetupUnavailable = errors.New("setup gate unavailable")

func newSetupGate(pool *pgxpool.Pool, sink audit.Sink, log *slog.Logger) *setup.Gate {
	gate, err := setup.New(context.Background(), setup.Config{
		Needed: func(ctx context.Context) (bool, error) {
			var needed bool
			err := pool.QueryRow(ctx, adminNeededSQL).Scan(&needed)
			return needed, err
		},
		Create: func(ctx context.Context, in setup.Input) (string, error) {
			tx, err := pool.Begin(ctx)
			if err != nil {
				return "", err
			}
			defer tx.Rollback(ctx)
			id, err := createFirstAdmin(ctx, tx, in.Login, in.Password)
			if err != nil {
				return "", err
			}
			return strconv.FormatInt(id, 10), tx.Commit(ctx)
		},
		Logf:  func(format string, args ...any) { log.Warn(fmt.Sprintf(format, args...)) },
		Path:  "/register",
		Audit: sink,
	})
	if err != nil {
		log.Error("setup: gate unavailable; creating the first admin is refused until a restart", "err", err)
		return nil
	}
	return gate
}

// createFirstAdmin re-checks "no admin" under the users lock, then claims the Flask-era owner row
// (empty hash, not SSO) or inserts a new admin.
func createFirstAdmin(ctx context.Context, tx pgx.Tx, username, password string) (int64, error) {
	if _, err := tx.Exec(ctx, "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		return 0, err
	}
	var needed bool
	if err := tx.QueryRow(ctx, adminNeededSQL).Scan(&needed); err != nil {
		return 0, err
	}
	if !needed {
		return 0, setup.ErrDone
	}
	username = strings.TrimSpace(username)
	var id int64
	err := tx.QueryRow(ctx, "SELECT id FROM users WHERE password_hash = '' AND NOT sso_managed ORDER BY id LIMIT 1").Scan(&id)
	if err == nil {
		_, err = tx.Exec(ctx, `UPDATE users SET username = $1, password_hash = $2, role = 'admin',
			must_change_password = false WHERE id = $3`, username, hashPassword(password), id)
		return id, err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	err = tx.QueryRow(ctx, "INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'admin') RETURNING id",
		username, hashPassword(password)).Scan(&id)
	return id, err
}

// setupPending: does this registration have to be the code-gated first admin?
func (s *Server) setupPending(ctx context.Context) (bool, error) {
	if s.gate != nil {
		return s.gate.Pending(ctx)
	}
	var needed bool
	err := s.DB.QueryRow(ctx, adminNeededSQL).Scan(&needed)
	return needed, err
}
