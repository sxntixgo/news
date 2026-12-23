#!/usr/bin/env bash
# Run the worker contract suite (../worker-contract) against the Go worker.
#   bash scripts/contract.sh [pytest args, e.g. worker-contract/test_feeds.py -k etag]
# Needs TEST_DATABASE_URL (a Postgres the suite can create databases on) and pytest on PATH (or
# NEWS_PYTEST=/path/to/pytest). The scratch database is migrated by `news-api migrate` —
# there are no Python migrations any more.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/.." && pwd)
pytest=${NEWS_PYTEST:-pytest}
: "${TEST_DATABASE_URL:=postgresql+psycopg://betterread:betterread@127.0.0.1:15461/betterread}"
bin=$(mktemp -d)/news-worker
trap 'rm -rf "$(dirname "$bin")"' EXIT
(cd "$here" && go build -o "$bin" ./cmd/news-worker)
args=("$@"); [ ${#args[@]} -eq 0 ] && args=(worker-contract)
cd "$repo"
NEWS_WORKER_CMD="$bin --once" TEST_DATABASE_URL="$TEST_DATABASE_URL" \
  "$pytest" -q -p no:cacheprovider -o addopts="" "${args[@]}"
