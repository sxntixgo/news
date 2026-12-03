#!/usr/bin/env bash
#
# Run the live Playwright project against a throwaway stack: Postgres in Docker,
# migrated + seeded Flask on 127.0.0.1:5001 (where web/vite.config.ts proxies
# /api), and Vite via Playwright's own webServer. Everything is torn down on
# exit; a failed test still exits non-zero.
#
#   PW_NO_CHROME_CHANNEL=1 NEWS_VENV=/path/to/.venv bash scripts/e2e-live.sh
#
# The repo's .env is deliberately never read: every variable Flask needs is set
# here, so the suite runs against a known LLM-free configuration whatever happens
# to be in the file. Point NEWS_E2E_DATABASE_URL at an empty Postgres database
# this script may own to skip the container entirely.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="${NEWS_VENV:-$ROOT/.venv}"
PY="$VENV/bin/python"
LOG="$(mktemp)"     # gunicorn's output, shown if /health never answers
DBLOG="$(mktemp)"  # docker run's stderr, kept out of the captured container id
CID=""
FLASK_PID=""

cleanup() {
  rc=$?
  if [[ -n "$FLASK_PID" ]] && kill -0 "$FLASK_PID" 2>/dev/null; then
    kill "$FLASK_PID" 2>/dev/null || true
    wait "$FLASK_PID" 2>/dev/null || true
  fi
  if [[ -n "$CID" ]]; then
    docker stop "$CID" >/dev/null 2>&1 || true
  fi
  rm -f "$LOG" "$DBLOG"
  exit $rc
}
trap cleanup EXIT

# Refuse rather than talk to someone else's Flask on the proxy port.
if (exec 3<>/dev/tcp/127.0.0.1/5001) 2>/dev/null; then
  echo "Refusing to start: 127.0.0.1:5001 is already in use." >&2
  exit 1
fi

if [[ -n "${NEWS_E2E_DATABASE_URL:-}" ]]; then
  DATABASE_URL="$NEWS_E2E_DATABASE_URL"
else
  # Candidates below Linux's ephemeral range (ip_local_port_range, default
  # 32768-60999): a port the kernel auto-assigns to some outbound connection
  # can vanish between the probe and docker run -- and even then docker bind
  # failures just move on to the next candidate.
  PGPORT=""
  ERR=""
  for p in $(seq 25432 25480); do
    (exec 3<>/dev/tcp/127.0.0.1/"$p") 2>/dev/null && continue   # something is listening
    if CID=$(docker run -d --rm \
        -e POSTGRES_USER=news -e POSTGRES_PASSWORD=news -e POSTGRES_DB=news \
        -p "127.0.0.1:$p:5432" postgres:16 2>"$DBLOG"); then
      PGPORT=$p
      break
    fi
    ERR="$(tail -2 "$DBLOG")"
    CID=""
  done
  [[ -n "$PGPORT" ]] || { echo "Could not start Postgres on a free loopback port:" >&2
                         printf '%s\n' "$ERR" >&2; exit 1; }

  for _ in $(seq 1 30); do
    docker exec "$CID" pg_isready -U news -d news >/dev/null 2>&1 && break
    sleep 2
  done
  if ! docker exec "$CID" pg_isready -U news -d news >/dev/null 2>&1; then
    echo "Postgres did not become ready within 60s." >&2
    exit 1
  fi
  DATABASE_URL="postgresql+psycopg://news:news@127.0.0.1:$PGPORT/news"
fi

# The URL format app/db.py expects; the scheduler stays in its own process and
# port 9 (discard) means no live test can ever reach an LLM.
export DATABASE_URL \
  FLASK_SECRET_KEY="$("$PY" -c 'import secrets; print(secrets.token_hex(16))')" \
  RUN_SCHEDULER_IN_WEB=0 \
  OLLAMA_HOST="http://127.0.0.1:9"

# create_app() applies the migrations, so the seeder needs no separate migrate.
SEED="$("$PY" "$ROOT/scripts/e2e_seed.py")"
export BN_E2E_TOKEN="$(sed -n 's/^TOKEN=//p' <<<"$SEED")"
export BN_E2E_USER="$(sed -n 's/^USER=//p' <<<"$SEED")"
export BN_E2E_PASS="$(sed -n 's/^PASS=//p' <<<"$SEED")"
if [[ -z "$BN_E2E_TOKEN" || -z "$BN_E2E_USER" || -z "$BN_E2E_PASS" ]]; then
  echo "Seeding produced no credentials. Last lines of its output:" >&2
  printf '%s\n' "$SEED" | tail -20 >&2
  exit 1
fi

(cd "$ROOT" && exec "$VENV/bin/gunicorn" --bind 127.0.0.1:5001 \
  --workers 1 'app:create_app()') >"$LOG" 2>&1 &
FLASK_PID=$!

for _ in $(seq 1 60); do
  if "$PY" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5001/health', timeout=2)" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
if ! "$PY" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5001/health', timeout=2)" >/dev/null 2>&1; then
  echo "Flask did not answer /health within 60s. Its log:" >&2
  tail -40 "$LOG" >&2
  exit 1
fi

# Set only if the deployed-stack (service worker) test is wanted by hand.
unset BN_E2E_ORIGIN

cd "$ROOT/web"
npx playwright test --project=live
