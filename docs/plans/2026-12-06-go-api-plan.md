# news: port the web API (Flask, `news` container) to Go

Why: on moon `news` (gunicorn, 1 process × 4 threads) holds ~92 MiB; a Go server ~10–20 MiB. The
worker is already Go (`worker-go/`, live since 2026-12-05); the API joins the same module
(`worker-go/cmd/news-api`) and reuses its packages (db, llm, prompts, topics, pipeline for /poll).

Scope: everything `app/__init__.py` serves except `/static` — 66 routes under `/api/v1`, and the
HTML pages `/login`, `/register`, `/logout`, `/login/sso[/callback]`, `/health`. Not in scope: the
SPA (`web/`, served by `news-web`), the schema and migrations (alembic stays with Python until the
very end; see cut-over).

## The gate: an HTTP contract suite (phase 0, before any Go)
`api-contract/`, pytest, black box: starts the server named by `NEWS_API_CMD` (default: the Flask
app) on a fresh database cloned from a migrated template, talks HTTP only, asserts status codes,
JSON bodies and database effects. Response shapes are checked against `shared/api.ts` with the
parser from `tests/test_api_contract.py`, so the suite and both clients read one contract. SSO runs
against a fake OpenID provider served by the harness. Green on Python first; then it judges Go.

## Sessions must be interchangeable
Side by side means a browser signed in on Python keeps working on Go and back. Flask's cookie is
itsdangerous (`URLSafeTimedSerializer`, salt `cookie-session`, HMAC-SHA1, zlib when shorter,
`TaggedJSONSerializer`). The Go side reads and writes that format; golden vectors come from Python.

## Phases
0. Contract suite, green on Python.
1. Go skeleton: config (same env), router, JSON errors for unknown routes/methods/panics, Flask
   session cookie, bearer tokens, `api_auth`/`api_admin`, `/health`, `/api/v1/auth/*` (with the
   shared lockout), `/me*`.
2. Articles: list (filters, paging, `_visible`, user topic stances, `diagnosis`), detail
   (presenters: `resolve_title`, `content_blocks` = content_filter pass 1), vote/save/dismiss/read,
   dismiss-all, search, export (Markdown/zip).
3. Feeds, folders, OPML, topics and stances; `/status`, `/poll`, `/rescore-hidden` (worker packages).
4. Settings (14 endpoints), admin users, insights, Ollama call log.
5. HTML pages (templates ported to html/template) and SSO.
6. moon: `news-api-go` beside `news`, a cookie switch at Caddy as with todo, the live web suite
   against Go, then the switch. Python keeps running migrations until they move to Go (or a
   one-shot alembic container), and is the rollback.

Written by Claude directly (as the worker port was): opencode on atlas overflows on tasks this size.
