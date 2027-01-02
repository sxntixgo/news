# Better News

A single-user, self-hosted RSS reader with **LLM-powered relevance ranking**. It polls your feeds, uses a local [Ollama](https://ollama.com/) model to score each article against a profile it learns from your likes/dislikes, and surfaces what's actually worth reading — with generated summaries so you can decide fast.

Go API + worker, React SPA front end, Postgres storage, runs in Docker.

## Features

- **LLM relevance scoring** — every article is scored 0–1 against a preference profile; low-scoring items are hidden automatically.
- **Learned preferences** — the profile is rebuilt from your like/dislike votes, so ranking improves as you use it.
- **Generated summaries** — articles above the threshold get an LLM summary.
- **React SPA** — one API (`/api/v1`), one contract (`shared/api.ts`) shared with the mobile client; the Go binary serves the built SPA itself.
- **Feed management** — tag/group feeds in the sidebar, OPML import & export.
- **Reader mode** — in-app reader modal with full-text extraction (ordered chain: feed content, HTTP fetch + readability), falling back to feed-provided content.
- **PWA-ready** — manifest + service worker for install-to-homescreen.
- **Background polling** — `news-worker` polls feeds and runs the scoring/summary pipeline on an interval, as its own static binary.
- **Retention** — old articles are pruned on a schedule; favorites and your voting history are never touched.
- **Personal topic preferences** — boost or hide topics from your profile; it changes only your list, never anyone else's.
- **iPhone and iPad app** (`mobile/`) — the same list; it opens with the last articles when the server does not answer.
- **Without a connection** the web app opens and says so; articles and votes need the server.
- **Markdown export** — your saves, likes or everything, as files with YAML front matter.
- **Padding removal** — related-story rails, newsletter pitches and older-news recaps are folded away in the reader. Collapsed, never deleted.
- **Clickbait-free headlines** — optional: the summarizer rewrites headlines that withhold their point, and shows the original underneath. Costs no extra LLM calls.
- **Prompt-injection aware** — article text is wrapped in XML delimiters and scoring is constrained to JSON output.

## Architecture

```
Browser (SPA) ──► news-api (Go) ──┐
                  ├─ /api/v1      ├──► Postgres
                  ├─ sign-in pages│
                  └─ built SPA    │
        news-worker (Go) ─────────┘
              ├─ feed poll + dedupe
              ├─ pipeline ──► Ollama (score + summarize)
              └─ retention (prune old articles)
```

- **news-api** (`worker-go/cmd/news-api`) serves the JSON API, the server-rendered sign-in pages and the built SPA from one static binary; `WEB_DIR` points at the SPA build.
- **news-worker** (`worker-go/cmd/news-worker`) runs the scheduler: polling, scoring, summarization, retention.
- **Ollama** (or any server with the OpenAI-compatible API, such as LM Studio) runs on the host or any reachable host and does all the LLM work. The worker calls `/v1/chat/completions` and `/v1/models`; `OLLAMA_HOST` is the server's base URL without `/v1`.
- **Postgres** persists feeds, articles, votes, preferences and settings; migrations are owned by `news-api migrate` (see below).

See [`CLAUDE.md`](CLAUDE.md) for a detailed codebase guide (key files, routes, DB schema, article status flow).

## Requirements

- Docker + Docker Compose
- [Ollama](https://ollama.com/) running and reachable, with at least one model pulled (e.g. `ollama pull llama3.2:3b`)

> Ollama must listen on all interfaces so the container can reach it. Set `OLLAMA_HOST=0.0.0.0:11434` in the environment **before** starting Ollama.

## Quick start

```bash
git clone https://github.com/sxntixgo/rss-reader.git
cd rss-reader

cp .env.example .env      # then edit .env — at minimum set APP_SECRET and OLLAMA_HOST

docker compose up --build
```

`up` runs the one-shot `migrate` service first (the server never migrates itself), then starts `api` and `worker`. The app is served on **http://localhost:5001** (mapped from the container's port 5000 in `docker-compose.yml`).

## Configuration

Copy `.env.example` to `.env` and adjust. Key variables:

| Variable | Default | Description |
|---|---|---|
| `OLLAMA_HOST` | `http://host.docker.internal:11434` | Ollama endpoint reachable from the container (overridable in Settings) |
| `OLLAMA_TIMEOUT` | `180` | Seconds per Ollama call; bump for larger models |
| `SCORING_MODEL` | `llama3.2:3b` | Model used for relevance scoring (overridable in Settings) |
| `SUMMARY_MODEL` | `llama3.2:3b` | Model used for summaries (overridable in Settings) |
| `SCORE_THRESHOLD` | `0.35` | Articles below this score are hidden |
| `POLL_INTERVAL_MINUTES` | `30` | How often feeds are polled |
| `ARCHIVE_URL` | `https://web.archive.org` | Where a page the site refuses to serve the worker (a bot wall) is read from instead: the Wayback Machine's latest copy. `off` never asks |
| `BLUESKY_API` | `https://public.api.bsky.app` | Where a Bluesky post is read (its page needs JavaScript), with the article it links to. `off` reads posts from the feed alone |
| `APP_SECRET` | — | **Set this to a random string** (name kept for compatibility; it seals the SSO client secret saved in the app and the short-lived SSO flow cookie — sessions themselves are server-side rows) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI` | — | Single sign-on, until an admin saves it in the app (Settings → Single sign-on) |
| `FEEDBACK_URL`, `FEEDBACK_KEY`, `FEEDBACK_LIST` | — | The Feedback button: a todo app's `…/api/v1/feedback` and a todo API token with only *Feedback: Send*. What people write (with up to three screenshots) becomes a task in that todo app's Feedback list; the key stays on the server. Only the start: an admin sets the address, the key, the receiving list (`FEEDBACK_LIST` to start; empty is the list named Feedback) and an On/Off switch in Settings, Feedback (saved with the key sealed by `APP_SECRET`), and that wins from then on. Off hides the button and the server refuses sends |
| `OIDC_NAME` | `SSO` | What the sign-in button calls it |
| `PUBLIC_URL` | — | The app's address; with it, `OIDC_REDIRECT_URI` can be left out (`PUBLIC_URL/login/sso/callback`) |

Additional tuning vars (`SCORING_SNIPPET_CHARS`, `SCORING_BATCH_SIZE`, `LOG_FORMAT`) are documented in `CLAUDE.md`. With an https `PUBLIC_URL` or `OIDC_REDIRECT_URI` the session cookie is marked `Secure`, so sign-in then works only over https.

### Phone sign-in

The phone app signs in with `POST /api/v1/auth/login` and `"client":"mobile"`
(optionally `"device":"Pixel 8"`, recorded on the session row), which answers
`{"token": …, "user": …}` and sets **no** browser cookie; every later call carries that token as
`Authorization: Bearer …`. With SSO configured, the app opens `GET /login/sso?client=mobile&code_challenge=…`
(S256 challenge, required), the provider's callback hands the app a one-time code on its private
scheme — `betternews://auth?code=…` — and `POST /api/v1/auth/sso/exchange` with `{code, code_verifier}`
turns it into the same `{token, user}` answer. Codes live two minutes and die on first use. Authentik needs
nothing new: it only ever redirects to the web callback, and news itself sends the phone on to
`betternews://auth`. Bearer sign-outs answer 204 and end exactly that session; a browser session cookie
still answers `{"ok": true}` as before.


### Hiding article padding

**Settings → Server → Article padding** controls what the reader does with
related-story rails, newsletter pitches and recaps of older coverage:

| Mode | Behaviour |
|---|---|
| `remove` (default) | Folded into a `N sections hidden — show` line |
| `highlight` | Framed and labelled, collapsed |
| `off` | Everything rendered inline |

**Nothing is ever deleted** — both active modes only collapse, so a misjudged
paragraph is always one click away. Pattern matching handles the formulaic cases
for free. The optional *"use the LLM to spot older-news recaps"* checkbox catches
the semantic ones at the cost of **one extra Ollama call per article**.

### Rewriting clickbait headlines

**Settings → Server → Headlines** turns on headline rewriting. The summarizer judges
whether a headline withholds its point to force a click and, if so, rewrites it to
state what the article reports — reusing the summarization call, so it costs nothing
extra. The published headline is never overwritten: it stays in the database and is
shown beneath the rewrite, so you can always see what changed. Only headlines the
model flags are touched, and it applies to articles summarized from then on.

### Choosing a model per job

**Settings → Server** has two parts. *Connection* sets the host and port
(overriding `OLLAMA_HOST`), with a Test-connection button. *Model per job* lists
the five things the app asks the model to do — relevance scoring, article summaries,
video summaries, padding detection and the preference profile — and lets
each use a different model, chosen from what your server reports installed.

The requirements really do differ: scoring runs on every article and needs
dependable JSON across a batch; summaries need fluent prose in the article's
language; transcripts are long. A model set here but **not installed on the
server is flagged in red**, because that mismatch otherwise fails silently on
every call.

### Changing the Ollama endpoint without a rebuild

**Settings → Server → Connection** sets the host and port at runtime, overriding
`OLLAMA_HOST`. **Test connection** probes the values in the form *before* saving and
reports what it found — reachable and how many models are installed, or the actual
error ("connection refused", "timed out", an HTTP status). Clear both fields to fall
back to the environment variable. Changes apply on the next pipeline run; no restart.

## Usage

1. Add feeds (or import an OPML file) from the **Manage Feeds** page.
2. Click **Refresh** to poll feeds and run the pipeline; the page updates as scoring completes.
3. **Like / dislike** articles to teach the ranker, then regenerate the profile from Preferences.
4. Tag feeds to group them in the sidebar.

## Development

The stack is Go plus Node; the only Python left is the two black-box contract
suites (`api-contract/`, `worker-contract/`), which never import anything — they
boot a built binary and talk HTTP.

```bash
(cd worker-go && gofmt -l . && go vet ./... && go test ./...)   # unit tests
cd web && npm run typecheck && npm run build                    # SPA + contract types
cd mobile && npm run typecheck && npm test                      # pure functions
```

`go test ./...` skips the DB-backed migrate suite unless
`NEWS_GO_TEST_DATABASE_URL` points at a Postgres it may create databases on. The
contract suites need `TEST_DATABASE_URL` (same privileges) and a
Python with `pytest httpx requests sqlalchemy "psycopg[binary]" werkzeug`:

```bash
NEWS_API_CMD=<path-to-news-api-build> pytest api-contract -q      # or unset: conftest builds it
NEWS_WORKER_CMD="<path-to-news-worker> --once" pytest worker-contract -q
```

### Schema migrations

`worker-go/internal/migrate/` is the **only** migrator: every revision as embedded
SQL (`sql/NN_*.sql`), applied by a one-shot command:

```bash
cd worker-go && go run ./cmd/news-api migrate   # or: news-api migrate in a container
```

It stamps Alembic's own `alembic_version` table — created with Alembic's exact DDL
when missing — so databases migrated by the old Python runner are adopted as-is,
and an unknown stamp aborts rather than guessing. **The server never migrates
itself on boot** — run `migrate` as a one-shot (compose: the `migrate` service)
before api/worker start; concurrent runs are serialized by an advisory lock.

### Live end-to-end suite

The Playwright `live` project is the only browser suite that crosses
browser → Vite proxy → news-api → Postgres. One command starts a throwaway stack,
seeds it, runs the suite and tears everything down:

```bash
bash scripts/e2e-live.sh
```

It needs Docker (for Postgres), Go, `psql`, `curl` and `npm ci` run in `web/` —
no Python, no Ollama, no `.env`. Set `NEWS_E2E_DATABASE_URL` to an empty Postgres
database to skip the container. The service-worker test still needs the deployed
stack and is skipped unless you set `BN_E2E_ORIGIN` yourself; `scripts/e2e-token.sh`
remains for pointing the suite at a running install by hand.

## License

[MIT](LICENSE). Security problems: [SECURITY.md](SECURITY.md). Changes: [CONTRIBUTING.md](CONTRIBUTING.md).
