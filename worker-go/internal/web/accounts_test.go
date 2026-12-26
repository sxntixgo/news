package web

import (
	"context"
	"testing"

	"github.com/sxntixgo/gokit/accounts"
	"github.com/sxntixgo/gokit/accounts/accountstest"
)

func TestAccountStoreConformance(t *testing.T) {
	s, ctx := New(migratedDB(t), "accounts-test", discardLogger()), context.Background()
	accountstest.Conformance(t, func(t *testing.T) (accounts.Store, string, string) {
		_, err := s.DB.Exec(ctx, "DELETE FROM users")
		must2(t, err)
		must2(t, accountStore{s}.SetRegistrationOpen(ctx, true))
		var admin, waiting int64
		must2(t, s.DB.QueryRow(ctx, "INSERT INTO users (username, password_hash, role) VALUES ('ada', 'x', 'admin') RETURNING id").Scan(&admin))
		must2(t, s.DB.QueryRow(ctx, "INSERT INTO users (username, password_hash, role, status) VALUES ('will', 'x', 'user', 'waiting') RETURNING id").Scan(&waiting))
		return accountStore{s}, userIDString(admin), userIDString(waiting)
	})
}
