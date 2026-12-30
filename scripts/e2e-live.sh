#!/usr/bin/env bash
#
# Run the live Playwright project against a throwaway stack: Postgres in Docker,
# migrated + seeded Go news-api on 127.0.0.1:5001 (where web/vite.config.ts proxies
# /api), and Vite via Playwright's own webServer. Everything is torn down on
# exit; a failed test still exits non-zero. Python left the stack on 2026-12-22;
# what boots here is exactly what moon runs (worker-go/cmd/news-api).
#
#   PW_NO_CHROME_CHANNEL=1 bash scripts/e2e-live.sh
#
# The repo's .env is deliberately never read: every variable news-api needs is
# set here, so the suite runs against a known LLM-free configuration whatever
# happens to be in the file. Point NEWS_E2E_DATABASE_URL at an empty Postgres
# database this script may own to skip the container entirely.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG="$(mktemp)"     # news-api's output, shown if /health never answers
DBLOG="$(mktemp)"   # docker run's stderr, kept out of the captured container id
CID=""
API_PID=""

cleanup() {
  rc=$?
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
    wait "$API_PID" 2>/dev/null || true
  fi
  if [[ -n "$CID" ]]; then
    docker stop "$CID" >/dev/null 2>&1 || true
  fi
  rm -f "$LOG" "$DBLOG"
  exit $rc
}
trap cleanup EXIT

# Refuse rather than talk to someone else's API on the proxy port.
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
  DATABASE_URL="postgres://news:news@127.0.0.1:$PGPORT/news"
fi

# The server stays LLM-free: port 9 (discard) means no live test can reach one,
# and the scheduler is a separate binary that is simply never started here.
export PORT=5001   # where web/vite.config.ts proxies /api; news-api defaults to 5000
export DATABASE_URL \
  APP_SECRET="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')" \
  OLLAMA_HOST="http://127.0.0.1:9"

# Build once; the same binary migrates and serves, as in production.
BIN="$ROOT/.tmp-e2e/news-api"
mkdir -p "$ROOT/.tmp-e2e"
(cd "$ROOT/worker-go" && go build -o "$BIN" ./cmd/news-api)
"$BIN" migrate

"$BIN" >"$LOG" 2>&1 &
API_PID=$!

# Any HTTP response means the server is up: /health answers 503 while ingestion
# looks stale (nothing has polled yet), and that is a healthy process here.
for _ in $(seq 1 60); do
  if curl -so /dev/null --max-time 2 http://127.0.0.1:5001/health; then break; fi
  sleep 1
done
if ! curl -so /dev/null --max-time 2 http://127.0.0.1:5001/health; then
  echo "news-api did not answer /health within 60s. Its log:" >&2
  tail -40 "$LOG" >&2
  exit 1
fi

# Seed over the real API where there is one (the first registration claims the
# bootstrap owner and becomes admin, with the setup code the server printed to
# its log; the token and feed go through the JSON API) and over psql for the
# corpus, exactly like a backfill.
SETUP_CODE="$(sed -n 's/.*enter code \([0-9A-Z-]*\).*/\1/p' "$LOG" | tail -1)"
[ -n "$SETUP_CODE" ] || { echo "news-api printed no setup code. Its log:" >&2; tail -40 "$LOG" >&2; exit 1; }
USER_NAME="e2e"
PASS="e2e-$(head -c 9 /dev/urandom | od -An -tx1 | tr -d ' \n')"
JAR="$(mktemp)"
curl -sf -c "$JAR" -o /dev/null http://127.0.0.1:5001/register
curl -sf -b "$JAR" -c "$JAR" -o /dev/null \
  --data-urlencode "username=$USER_NAME" \
  --data-urlencode "password=$PASS" \
  --data-urlencode "confirm=$PASS" \
  --data-urlencode "setup_code=$SETUP_CODE" \
  http://127.0.0.1:5001/register
BN_E2E_TOKEN="$(curl -sf -b "$JAR" -H 'Content-Type: application/json' \
  -d '{"name":"live e2e"}' http://127.0.0.1:5001/api/v1/me/tokens \
  | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')"
curl -sf -b "$JAR" -H 'Content-Type: application/json' \
  -d '{"url":"https://e2e.example.com/rss","title":"E2E Wire"}' \
  http://127.0.0.1:5001/api/v1/feeds >/dev/null
rm -f "$JAR"
export BN_E2E_TOKEN USER_NAME PASS
if [[ -z "$BN_E2E_TOKEN" ]]; then
  echo "Token issuance produced nothing. Last lines of the server log:" >&2
  tail -20 "$LOG" >&2
  exit 1
fi

# More than one page of 50 so the paging test actually crosses a boundary.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO articles (feed_id, guid, url, title, published_at, raw_snippet,
                      full_text, summary, score, status)
SELECT f.id, 'e2e-' || i, 'https://e2e.example.com/a/' || i,
       format('E2E story %s: the wire keeps moving', lpad(i::text, 2, '0')),
       now() - make_interval(mins => i),
       'Seeded for the live end-to-end suite.',
       'Officials in district ' || i || ' opened the debate on Tuesday after weeks'
         || E'\n\nThe plan hinges on funding that has not been allocated yet, and both'
         || E'\n\nA final decision is expected later this quarter. Analysts said the',
       'A seeded summary of seeded event ' || i || '.',
       0.5 + (i % 40) / 100.0, 'summarized'
FROM generate_series(0, 59) AS i, feeds f WHERE f.url = 'https://e2e.example.com/rss';
-- Scores are each reader's own: the seeded ones are the follower's (the e2e user).
INSERT INTO article_scores (user_id, article_id, score, status)
SELECT fs.user_id, a.id, a.score, 'scored'
FROM articles a JOIN feed_subscriptions fs ON fs.feed_id = a.feed_id WHERE a.guid LIKE 'e2e-%';
UPDATE feeds SET last_polled_at = now(), last_success_at = now();
SQL

# Set only if the deployed-stack (service worker) test is wanted by hand.
unset BN_E2E_ORIGIN
export BN_E2E_USER="$USER_NAME" BN_E2E_PASS="$PASS"

cd "$ROOT/web"
npx playwright test --project=live
