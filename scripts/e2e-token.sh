#!/usr/bin/env bash
#
# Mint an API token for the live end-to-end suite.
#
#   export BN_E2E_TOKEN=$(scripts/e2e-token.sh)
#   cd web && npx playwright test --project=live
#
# Deliberately a real token against the running stack: the live suite exists to
# exercise what the mocked suites cannot -- auth, the proxy, serialization and
# the real query path -- so faking the credential would defeat it.
#
# The api container is distroless (no shell), so the row goes in through the
# Postgres container instead: the server authenticates tokens by their SHA-256
# hex digest (worker-go/internal/web/auth.go), which we compute here and hand
# to psql. Since Python was dropped on 2026-12-22 this is the whole recipe.
set -euo pipefail

TOKEN="$(openssl rand -hex 32)"
HASH="$(printf '%s' "$TOKEN" | sha256sum | cut -c1-64)"

docker compose exec -T db psql -U "${POSTGRES_USER:-betterread}" -d "${POSTGRES_DB:-betterread}" \
  -v ON_ERROR_STOP=1 -Atq <<SQL >/dev/null
INSERT INTO api_tokens (user_id, name, token_hash, created_at)
SELECT id, 'live e2e', '$HASH', now() FROM users ORDER BY id LIMIT 1;
SQL

echo "$TOKEN"
