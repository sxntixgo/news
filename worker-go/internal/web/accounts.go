package web

// Settings, Users (/api/v1/admin/accounts): who has an account, who waits for an admin, and
// whether people may register. The rules and the routes are gokit's accounts package, over this
// app's users table. A new password is this app's own addition.

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/sxntixgo/gokit/accounts"
)

const (
	accountsPath = apiPrefix + "/admin/accounts"
	// registrationKey is a settings key: registration is open unless an admin closed it.
	registrationKey = "registration_closed"
)

func (s *Server) newAccounts() *accounts.Manager {
	return accounts.New(accounts.Config{
		Store: accountStore{s},
		SSO:   s.oidcConfigured,
		EndSessions: func(ctx context.Context, id string) error {
			_, err := s.sessions.EndUser(ctx, id)
			return err
		},
		Audit: s.auditSink,
	})
}

// manageAccounts hands a request to gokit. It is for somebody who signed in: an admin's API
// token may do everything else an admin does, but not decide who gets in.
func (s *Server) manageAccounts(c *ctx) {
	me := c.currentUserID()
	if me == 0 {
		c.error("Sign in to manage the accounts; an API token can't.", 403)
		return
	}
	s.accounts.Handler(accountsPath, func(*http.Request) string { return userIDString(me) }).ServeHTTP(c.w, c.r)
}

// accountStore is the users table as gokit's rules see it.
type accountStore struct{ s *Server }

var _ accounts.Store = accountStore{}

const accountCols = "id, username, role, status, sso_managed, created_at"

func scanAccount(row pgx.Row) (accounts.Account, error) {
	var a accounts.Account
	var id int64
	err := row.Scan(&id, &a.Login, &a.Role, &a.Status, &a.SSO, &a.Created)
	if errors.Is(err, pgx.ErrNoRows) {
		err = accounts.ErrNotFound
	}
	a.ID = userIDString(id)
	return a, err
}

func (t accountStore) List(ctx context.Context) ([]accounts.Account, error) {
	rows, err := t.s.DB.Query(ctx, "SELECT "+accountCols+" FROM users ORDER BY id")
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (accounts.Account, error) { return scanAccount(row) })
}

func (t accountStore) Get(ctx context.Context, id string) (accounts.Account, error) {
	n, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return accounts.Account{}, accounts.ErrNotFound
	}
	return scanAccount(t.s.DB.QueryRow(ctx, "SELECT "+accountCols+" FROM users WHERE id = $1", n))
}

func (t accountStore) SetRole(ctx context.Context, id string, role accounts.Role) error {
	return t.one(ctx, "UPDATE users SET role = $2 WHERE id = $1", id, string(role))
}

func (t accountStore) SetStatus(ctx context.Context, id string, status accounts.Status) error {
	return t.one(ctx, "UPDATE users SET status = $2 WHERE id = $1", id, string(status))
}

func (t accountStore) Delete(ctx context.Context, id string) error {
	return t.one(ctx, "DELETE FROM users WHERE id = $1", id)
}

func (t accountStore) RegistrationOpen(ctx context.Context) (bool, error) {
	return !t.s.flag(ctx, registrationKey), nil
}

func (t accountStore) SetRegistrationOpen(ctx context.Context, open bool) error {
	closed := ""
	if !open {
		closed = "1"
	}
	return t.s.setSetting(ctx, t.s.DB, registrationKey, closed)
}

func (t accountStore) one(ctx context.Context, query, id string, args ...any) error {
	n, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return accounts.ErrNotFound
	}
	tag, err := t.s.DB.Exec(ctx, query, append([]any{n}, args...)...)
	if err == nil && tag.RowsAffected() == 0 {
		return accounts.ErrNotFound
	}
	return err
}

const passwordAlphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

// newPassword gives an account a password made here, shown once to the admin who passes it on.
func (s *Server) newPassword(c *ctx) {
	ctx := c.Context()
	id := c.intParam("id")
	target := s.userByID(ctx, s.DB, id)
	if target == nil {
		c.error("There is no such account.", 404)
		return
	}
	password := randomString(14, passwordAlphabet)
	_, err := s.DB.Exec(ctx, "UPDATE users SET password_hash = $1, must_change_password = true WHERE id = $2",
		hashPassword(password), id)
	must(err)
	s.Log.Info("Admin gave a new password", "id", id)
	c.json(map[string]any{"username": target.Username, "password": password})
}
