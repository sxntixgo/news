#!/usr/bin/env bash
# Prove the Go runner and Alembic build the SAME schema.
#   bash scripts/migrations-equal.sh
# Creates two throwaway databases on the server named by NEWS_GO_TEST_DATABASE_URL,
# builds one with the repo's own pinned Alembic and one with `news-api migrate`, then
# diffs their pg_dump --schema-only output. Two normalizations only: the \connect line
# (it names the throwaway database, which differs by construction) and pg_dump 18's
# \restrict/\unrestrict fencing tokens (random strings; absent on 17). Everything else
# that differs is a real schema difference and fails the script.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/.." && pwd)
: "${NEWS_GO_TEST_DATABASE_URL:=postgres://todo:todo@127.0.0.1:5433/todo}"
# A linked git worktree has no .venv; the main checkout (via the common dir) does.
venv=${NEWS_VENV:-$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/../.venv}

base=${NEWS_GO_TEST_DATABASE_URL%/*} # strip the database name: we talk to the server
go_db=m1eq_go_$$
al_db=m1eq_al_$$
bin=$(mktemp -d)/news-api
cleanup() {
  rm -rf "$(dirname "$bin")"
  for d in "$go_db" "$al_db"; do
    psql "$base/postgres" -qc "DROP DATABASE IF EXISTS $d WITH (FORCE)" 2>/dev/null || true
  done
}
trap cleanup EXIT

psql "$base/postgres" -qc "CREATE DATABASE $go_db"
psql "$base/postgres" -qc "CREATE DATABASE $al_db"

# The Go side: the actual shipping binary, the actual subcommand.
(cd "$here" && go build -o "$bin" ./cmd/news-api)
DATABASE_URL="$base/$go_db" "$bin" migrate

# The Python side: the reference runner, pinned version, online mode. SQLAlchemy wants
# its driver scheme; the server and credentials are identical.
cd "$repo"
DATABASE_URL="postgresql+psycopg://${base#*://}/$al_db" \
  "${venv?no news venv at $venv — set NEWS_VENV}/bin/alembic" -c alembic.ini upgrade head > /dev/null

dump() { pg_dump --schema-only --no-owner --no-privileges "$1" \
  | grep -v -e '^\\connect' -e '^\\restrict' -e '^\\unrestrict'; }
if diff -u <(dump "$base/$al_db") <(dump "$base/$go_db"); then
  echo "OK: Go-migrated schema is byte-identical to Alembic's (after the two normalizations)"
fi
