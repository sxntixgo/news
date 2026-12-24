# Better News — Codebase Guide

## What this is
Single-user, self-hosted RSS reader with LLM-powered relevance ranking.
**Everything is Go and React**: `news-api` (`worker-go/cmd/news-api`; the JSON API, the sign-in
pages, and the built SPA via `WEB_DIR`) and `news-worker` (`worker-go/cmd/news-worker`, the
scheduler), plus a one-shot `news-api migrate`. The database is Postgres (`betterread` in moon's
shared Postgres 17); the LLM endpoint is `http://ollama-proxy:11434` on moon (edge Caddy, adds
the bearer token, forwards to LM Studio on atlas). Python was **deleted on 2026-12-22**: the
Flask app, the Python worker, Alembic and `tests/` are gone; what remains of Python is the two
black-box contract suites (`api-contract/`, `worker-contract/`) under CI. Production has run
Go-only on moon since 2026-12-21.

## Key files
- `worker-go/cmd/news-api/main.go` — API process: config, router, `migrate` subcommand. Start here.
- `worker-go/internal/config/` — every environment variable in one place (`config.Load`).
- `worker-go/internal/db/` — pgx pool + `GetSetting`/`SetSetting`. Queries live with their
  feature (`internal/web`, `internal/feeds`, …), always keyed by `user_id`: article rows are
  shared, read state is not.
- `worker-go/internal/web/` — **the JSON API** (`/api/v1`) plus the surviving HTML routes
  (`/login`, `/register`, `/logout`, `/health`, OIDC callback). `router.go` is the whole route
  table; `auth.go` holds the bearer-token-or-session guard (`@api_auth`'s successor) and the
  admin check — a malformed `Authorization` header is a 401, never a silent fallback to the
  cookie. `pages.go` renders sign-in from Go templates embedded in the binary; `spa.go` serves
  `WEB_DIR`; `sessions.go` wires gokit's server-side sessions (`sessions` table) and audit trail
  (`audit_events`, 180 days, swept hourly by `StartMaintenance`).
- `worker-go/internal/web/presenters.go` — **what the reader sees**, decided once for every
  client: which headline after de-clickbait, which passages fold as padding, reading time. Its
  output is pinned by golden fixtures (`internal/web/testdata/`). A handler that formats for
  display is in the wrong file.
- Handlers live beside what they serve (there is no separate `internal/api` package): **all
  article SQL** — including the Markdown export — is in `internal/web/articles.go`, feed SQL in
  `internal/feeds/write.go`.
- `worker-go/internal/pipeline/` — LLM scoring + summarization runs, serialized via a process-wide
  lock. `last_llm_error()` semantics survive: a run reporting `0 scored` in ~0s is a **failing**
  run, and why is recorded for `/insights` and the empty list.
- `worker-go/internal/llm/` — All LLM HTTP calls, over the OpenAI-compatible API
  (`/v1/chat/completions`, `/v1/models`). `Generate()` (with retries), `ListModels()`, `Probe()`.
  JSON jobs ask for `response_format: json_object` and retry without it when the server rejects
  it; the JSON is then recovered by scanning from the *last* opening brace (reasoning models
  quote the schema first, answer last). Follows redirects — a proxy that upgrades HTTP→HTTPS
  otherwise fails every call with a 308.
- **Every LLM job and its model** are registered in `internal/web/llmconfig.go` (the per-action
  settings registry); adding a `Generate()` call means registering an action there, and the
  Settings UI offers it.
- `worker-go/internal/prompts/` — The LLM prompts: **templates, not prose**.
  `templates_gen.go` came from the removed Python module; its generator is gone with it, so
  edit here deliberately. Interpolating six values by hand means dropping one renders a prompt
  that still looks reasonable and no longer contains the article — the golden vectors in
  `internal/golden/testdata/` are what catch that.
- **Scoring rules hierarchy**: subject match is the primary signal; style/"depth" is a tiebreak
  that must never push a stated interest below 0.5. Without it the scorer gave **0.00 to a
  tournament named in the reader's own profile**. For the same reason `profile_prompt` is
  forbidden from describing writing style.
- **Measure scoring changes, do not eyeball them.** Votes are labelled data: `internal/affinity`
  and `internal/kinds` were swept against real votes (see below), not taste.
- `worker-go/internal/contentfilter/` — Detects article padding (related rails, promos,
  older-news recaps). Pass 1 is regex at render time; pass 2 is an optional LLM call stored as
  content *fingerprints*, never character offsets. **Both active modes only fold — nothing is
  ever dropped.**
- `worker-go/internal/feeds/` — feed polling, canonicalization and dedupe (`poll.go`, `dedupe.go`).
  `PollAll` is the entry point. Vectors pinned by `testdata/*_vectors.json`.
- `worker-go/internal/jobs/` — what the scheduler runs: poll, pipeline, retention (APScheduler's
  successor; intervals from config/settings).
- `worker-go/internal/extract/` — ordered extraction chain (feed content → HTTP fetch + Go
  readability); the winning rung is stored on `articles.extract_source`. YouTube transcripts
  included. Trafilatura left with Python; the live-vs-fixture pages are what keep it honest:
  **the old fixture generator was deleted with Python, so a fixture can no longer be refreshed** —
  replace fixtures from saved HTML by hand if the extractor legitimately changes.
- `worker-go/internal/affinity/` + **kinds** — **the reader's own votes as a scoring signal, and
  the strongest one there is.** Measured on 2,149 real votes, held out 5-fold: the LLM relevance
  score separated likes from dislikes at **AUC 0.524** (a coin flip); per-topic like-rates
  managed **0.756**. A 50/50 blend scored 0.632 — *worse than affinity alone* — which is why
  `Adjust()` replaces the score rather than nudging it. Guards matter: below 40 votes, or 8 of
  either kind, it stays out of the way. **Kinds are the second axis** (fixture, live,
  match-report, …, a *closed* vocabulary): topic affinity alone could not separate
  `boca-juniors` (48% like rate — noise) because it holds fixtures and transfers; broadcast
  listings run 12.5% against 39.4%. `KIND_WEIGHT = 0.45` splits the two axes, swept on real
  votes (plateau 0.40–0.50).
- **Tags are the training data.** Affinity predicts at AUC 0.657 on a one-tag article, 0.780 on
  three or four; rare tags carry twice the signal. The prompts ask for 4–8 with at least two
  specific, and "known topics" is **not** a menu — preferring common tags pushed toward exactly
  the generic ones that carry least signal. `votes.topics_snapshot` freezes the tags at vote
  time so retention can prune freely.
- `worker-go/internal/topics/` — topic slugs + aliases (`tables_gen.go`, generator deleted with
  Python) + the **admin** mute/boost rules, which change the stored score for everyone.
- **Per-user topic stances** (internal/web): scores are shared, so these never re-score — they
  filter and reorder one user's list at read time (`NOT_HIDDEN` / `BOOST` SQL). Any new
  article-listing query must apply them too, or the list and the unread count disagree.
- `/insights` ranking-accuracy queries live in `internal/web/admin.go`.
- `worker-go/internal/health/` — feed auto-recovery + the ingestion-aware `/health`.
- **The Ollama call log** (`internal/llm/calllog.go`) records each request/response, off by
  default, bounded to the most recent 200, in the database because api and worker are separate
  processes. It keeps the **tail** of long responses — that is where a reasoning model puts its answer.
- **Why the reading list is empty** (diagnosis computed in `internal/web/llmconfig.go`, carried on
  the article response), ordered by what to act on first (no feeds → Ollama unreachable → model
  not installed → waiting → all hidden → caught up). The list only shows `status='summarized'`,
  so poll → score → summarize must all complete; a blank page for every one of those states is
  how a misconfigured model went unnoticed three times.
- `worker-go/internal/retention/` — pruning + bulk clear-read. **Touches `articles` and per-user
  state only** (asserted in its test).
- `worker-go/internal/migrate/` — **the sole migrator**: every schema revision as embedded SQL
  (`sql/NN_<n>.sql`) plus the row-touching steps (title entities, per-user preferences), applied
  by **`news-api migrate`** (one-shot; exits non-zero on failure). It stamps Alembic's own
  `alembic_version` table with its exact DDL so databases migrated by the old Python runner are
  adopted as-is. An unknown stamp aborts rather than guessing; a session advisory lock serializes
  concurrent runs. **The server never self-migrates** — run `migrate` as a one-shot before
  web/worker start (compose: the `migrate` service). The former Python chain was deleted on
  2026-12-22; **a new revision is one numbered SQL file here, in this chain only.**

## Running locally
```
docker compose up --build          # db → migrate → api + worker
```
Requires: Ollama running and reachable with `OLLAMA_HOST=0.0.0.0:11434` (env var set before
starting Ollama). For dev outside Docker: `cd web && npm run dev`, and the Go binaries against a
local Postgres (`go run ./cmd/news-api`, `go run ./cmd/news-worker`).

## Environment variables
See `.env.example`. Copy to `.env` before first run. Required vars:
- `OLLAMA_HOST` — default `http://host.docker.internal:11434`. Overridable at runtime via Settings → Ollama → Connection (`settings.ollama_host` + `settings.ollama_port`); the env var is the fallback when either is blank.
- `OLLAMA_TIMEOUT` — seconds per Ollama call, default `180`. Bump for 8b+ models on remote/slower hardware.
- `SCORING_MODEL` / `SUMMARY_MODEL` — default `llama3.2:3b`, overridable via Settings (per-job registry wins).
- `SCORE_THRESHOLD` — float 0-1, default `0.35`
- `POLL_INTERVAL_MINUTES` — default `30`. Also: `SCORING_SNIPPET_CHARS` (2000), `SCORING_BATCH_SIZE` (8), `LOG_FORMAT=json`, `WEB_DIR`, `STATIC_DIR` (default `static`).
- `FLASK_SECRET_KEY` — set to a random string. The name is historical: sessions are server-side rows since 2026-12-23 (gokit); the key now only seals the short-lived SSO flow cookie (`news_oidc`, key HMAC-SHA256(secret, "news-oidc-flow")).

## DB schema
`worker-go/internal/migrate/sql/` is now the source of truth for columns and types (each file
mirrors one former Alembic revision). `news-api migrate` creates missing tables on an empty DB.

**`articles.status` is the pipeline lifecycle only** — `new → scored → hidden | summarized`. What a *person* thinks of an article (liked/disliked/dismissed/read/saved) lives in `user_article_state`, keyed by `(user_id, article_id)`. Conflating them is how one user's dismiss removes an article from everyone's list.

`votes` is the durable training record: user-scoped, carrying `title_snapshot`/`summary_snapshot`
(and `topics_snapshot`), with `article_id` nullable `ON DELETE SET NULL`, so the preference
profile and affinity survive any amount of pruning.

`seen_guids` tombstones every ingested `(feed_id, guid)` so a retention-deleted article is not
re-ingested by the next poll — the `UNIQUE(feed_id, guid)` constraint can't do that job, it lives
on the row that was deleted.

Search is a generated `tsvector` column with a GIN index (no triggers). Adding a field to the
index is one line in a new migration. **`clean_title` is not in the FTS index** — search matches
the original wording, which is usually what you remember anyway.

Article status flow:
```
new → scored → summarized → liked | disliked | dismissed
           └→ hidden  (score < threshold, skip summarization)
```
`dismissed` is set in bulk via `POST /dismiss-all` and per-article by a swipe-left. Votes are
kept in the `votes` table even after dismiss.

**The dismissed pile is its own list.** `GET /articles` excludes it; `?dismissed=1` returns only
it, paged like anything else. This has been wrong in both directions: filtering dismissed out
entirely made a dismissal indistinguishable from an article that never arrived; putting them back
inline made `dismiss-all` bury the list. **Search does not apply it** — someone searching for an
article they remember is not asking whether they dismissed it. The Saved list does not apply it
either: a save is a keep. `dismiss-all` stamps everything the on-screen filter matched, saved
included, so list and `sidebar_counts` must move together.

`articles.clean_title` / `title_was_clickbait` hold the de-clickbaited headline (Settings →
Reader → Headlines). **`articles.title` is never overwritten.** The rewrite displays only when
the setting is on *and* `title_was_clickbait`; `clean_title IS NULL` means "never processed".
`internal/web/presenters.go` is the single place that decides.

`articles.feed_content` stores the feed-provided body (`<content:encoded>` for RSS, `<content>`
for Atom). Used as a fallback when the HTTP fetch returns nothing. `articles.read_at` is set when
the user first opens the reader modal.

## Accounts and roles
Registration is **open**, and the **first account created becomes admin**; the rest are plain
users. The first registration *claims the bootstrap owner row* rather than creating a parallel
account, so pre-accounts reading history stays attached. There is also optional OIDC SSO for the
login screen (`OIDC_ISSUER` et al.).

Feeds, articles and scores are shared. Read state, saves and votes are per-user
(`user_article_state`, `votes.user_id`). The preference profile is shared — readable by everyone,
writable by admins.

The admin check covers settings, feed management, pipeline triggers, user admin, insights and the
call log. **Hiding a control in the SPA is not gating an endpoint — do both**; the API contract
suite asserts a plain reader gets a JSON 403 from every admin endpoint, parametrised so a new one
cannot be forgotten.

Sessions: server-side (gokit `session.Manager`, row per sign-in, 30d idle / 90d absolute), revocable;
the browser holds an HttpOnly + `SameSite=Strict` cookie with a random token. Machines use API tokens: SHA-256-hashed per-device bearer tokens
for phones (high-entropy random needs no slow KDF). A valid `bn_` API token wins when both credentials are present; a *malformed* header is a 401 rather than a silent fallback, and a **session** token in the header alongside a session cookie is a 401 too — one request never claims two identities. Password hashing accepts bcrypt and
legacy formats written by the old app forever (`internal/web/passwords.go`).

**Phone sign-in** (`internal/web/sso_mobile.go` + `auth.go`/`oidc.go`): `POST /api/v1/auth/login` with
`"client":"mobile"` (optional `"device"`, ≤64 chars → session row `phone: <device>`) starts a gokit
session through a discarding ResponseWriter — the token comes back in the JSON as `{token, user}` and
**no cookie is set**; every later call sends it as `Authorization: Bearer` (any bearer value that is
not `bn_…` counts only if the session middleware resolved it). Mobile SSO: the app opens
`GET /login/sso?client=mobile&code_challenge=<43-char S256>` (required; refused on the web flow, whose
PKCE stays server-side), the callback exchanges the IdP login for a **one-time code** — 2 minutes,
SHA-256-stored in `sso_codes` (migration `c8e5a2d94f17`), deleted on first use either way — and
redirects exactly `betternews://auth?code=…`; `POST /api/v1/auth/sso/exchange` with `{code,
code_verifier, device}` checks the verifier against the stored challenge in constant time and answers
the same `{token, user}`. Refusals on both legs redirect to `betternews://auth?error=<short code>` or
answer 400 `{"error":"invalid_code"}` with a `signin.failed`/`sso_exchange` audit row; an hourly sweep
drops expired codes. Authentik needs no extra redirect URI: it only redirects to the web callback,
and the server sends the phone on to `betternews://auth` (do not register that scheme there). Bearer logout answers 204 and ends exactly that session; bearer-audited
calls record method `bearer`.

## Routes

**HTML — five, all public** (`router.go`): `GET|POST /login`, `GET|POST /register`,
`GET|POST /logout`, `GET /health` (the container healthcheck curls it; 503 while ingestion is
stale), and the OIDC callback when SSO is configured. Sign-in pages render from templates
embedded in the binary and share `static/auth.css`; a browser with no session needs somewhere to
land that does not depend on the SPA bundle having loaded.

**JSON — `/api/v1`**, in `internal/web/`: `articles` (list, detail, vote, save, dismiss,
dismiss-all, search, export), `feeds` (+ OPML), `me` (password, tokens, preferences), `auth`
(login, register, logout, sso/exchange), `topics`, `status`, `poll`, `rescore-hidden`, `settings` (fourteen
bespoke endpoints on purpose — half are not stores at all: probes, prunes, computes), `admin`
(users, insights, ollama-log). Errors are JSON at every status.

Read `shared/api.ts` for the shapes — `api-contract/test_api_contract.py` parses it and asserts
the API sends exactly those fields, so a rename cannot silently break both clients.

## LLM notes
- **Five distinct jobs use the LLM**: relevance scoring (batched, JSON), article summaries (plus
  the clickbait rewrite — same request), video transcript summaries, padding detection (JSON), and
  the preference-profile rebuild. Each takes its model from the per-action registry, resolving
  setting → legacy `scoring_model`/`summary_model` → env default.
- The Settings panel lists the models the server actually reports and **flags a configured model
  that is not installed** — that exact mismatch (`ministral-3:14b`) made every scoring call fail
  silently for six weeks.
- **A run reporting `0 scored` in ~0s is a failing run, not an idle one.** Failures return fast,
  and batching means few calls. The last error is shown on `/insights` and the empty reading list.
- **De-clickbait rides on the summarization call** (one JSON response with `{summary,
  was_clickbait, clean_title}`, no extra calls). **Invariant: a malformed response must never cost
  the summary** — on unusable JSON it retries with the plain-text prompt and stores
  `clean_title=NULL`. If you add a fourth field here, keep that fallback.
- **Aside detection (pass 2) is a separate call**, behind `content_filter_llm`, best-effort: any
  failure falls back to the regex pass. Stored as fingerprints in `articles.aside_spans` — block
  splitting at render time may change, offsets would rot.
- Rewrites that are empty, unflagged, unchanged or too long degrade to the original title.
- Article content is wrapped in XML delimiters (`<article_snippet>`, `<article_content>`) to
  mitigate prompt injection; the golden vectors assert the delimiters survive every editable slot.
- `Generate()` returns an error on failure — all callers must handle it gracefully (skip, log,
  continue). It retries connect/timeout errors up to max attempts. Ollama calls are serialized
  intentionally — concurrent requests contend for GPU VRAM.
- **Batched scoring.** A batch is only accepted if *every* requested id comes back — a partial
  answer means the model lost track; anything else falls back to one call per article.
  `SCORING_BATCH_SIZE=1` reproduces single-call behaviour exactly.
- `pipeline_runs` records every run (counts, duration, lock skips) and feeds `/insights`.

## Frontend
- **`web/` is the reader**: Vite + React + TypeScript, served at `/` by news-api itself
  (`WEB_DIR`). `shared/api.ts` is the one API contract, imported by both `web/` and `mobile/`.
- **`web/src/index.css` is the design system** — ~30 tokens whose *structure* still follows
  `job-application-tracker`, but whose values are the warm cream-and-gold redesign. Three theme
  blocks that must agree: light `:root`, `[data-theme=dark]`, and a `prefers-color-scheme`
  fallback repeating the dark declarations — it covers first paint before `theme.ts` stamps
  `data-theme`, and a token missing from it flashes the wrong colour. **`App.css` contains no hex
  literal and no literal radius**, `e2e/design-system.spec.ts` asserts that plus every used
  `var(--token)` being defined — a typo there is silent.
- **Token names outlive their values**: unreferenced tokens are deleted when the rationale
  expires; `--color-surface-2` stays because a focused row still paints with it.
- **Source Serif 4 is self-hosted** in `public/fonts/`, never linked — this box is LAN-only and a
  Google Fonts `<link>` hangs first paint whenever the WAN is down. `font-display: swap`.
- **`components/Modal.tsx` is the only modal** (focus trap, `aria-modal`, focus restoration; its
  focusable filter skips elements with no layout box — the OPML file input). The drawer groups are
  four unlabelled sections plus a footer; separation is a hairline rule on
  `--color-hairline-strong` (~1.3:1), not spacing alone and never `--color-divider` (~1.15:1,
  invisible to the pixel suite) — `design-system.spec.ts` asserts the computed colour *and* its
  contrast. All feeds / Saved / Hidden share one type tier **and a left edge** (Hidden's collapse
  caret moved to the trailing edge rather than indenting the label). Both feed lists collapse via
  the same `useCollapsed()` hook and `sidebar-collapsed` key (`'all'` vs `'hidden'` vs tag keys).
- **The drawer is its own component**, `components/Drawer.tsx`: every prop required, none made
  optional to quiet the compiler.
- **One header** (`components/Toolbar.tsx`): Refresh, Mark all read, Search as text; sticky at
  z-index 15, `.drawer-toggle` inside it. The coarse-pointer tap floor exempts controls whose
  shape carries meaning (`.toggle` takes a 44px target from `::after`, `.segment` 32px).
- **The article card is two rows**: `.article-head` with the photo floated right and text wrapping
  around it (`display: flow-root`; flex reserved a dead column), over one `.article-meta` line.
  The headline stays `<span role="button">` — a real button can never wrap a float. Score is a
  bare gold number, **no pills on the card**; actions are words; tags are one plain text topic
  behind `[data-tags='on']`, capped at 13ch by design not breakpoint. Read state is opacity `.8`
  plus muted ink — no background tints (the old `.55` compounded to 1.64:1 contrast); the spec
  measures **effective** contrast through the ancestor chain, and its fixture includes a read
  article because that was the unmeasurable state for months.
- **Whitespace separates the stories — nothing else does.** The between-card gap and each card's
  own rhythm were halved *together* (14/18/10→7/9/5) so the ratio that matters — separation vs.
  the largest gap inside a card — stayed ≥3:1 on phone and desktop; `mobile.spec.ts` measures it.
- **Single-story mode** (`components/SingleStory.tsx`, "One at a time") renders only
  `article.summary`; an alternative to the list, not a replacement; capped at 420px and centred,
  with that override **last in App.css on purpose** (a media query adds no specificity).
- **The reader's headline is the one in the list, a step up** (16→18px desktop); `reading.spec.ts`
  asserts the relationship, not magic numbers.
- **Desktop is a reading measure**: `#article-list` capped at 760px; one `@media (min-width: 900px)`
  block owns the layout below which it collapses fully to the phone layout.
- **Four display preferences, all per-device localStorage**: `theme`, `density`, `photos`, `tags`;
  plus `sidebar-collapsed`. Nothing credential-shaped is ever stored — auth is an HttpOnly cookie
  the page cannot read, which is why the shell asks `/api/v1/me` who it is.
- **Every action needs a visible control**, not only a command-palette entry (asserted in
  `design-system.spec.ts`, including that a plain reader sees none of the admin ones).
- **The PWA is real**: `public/manifest.webmanifest`, app-shell `public/sw.js`, registration in
  production only. The base path is `/` (the old UI's `/app/` and its service-worker scope are
  gone; the SPA shell still unregisters stale workers under its own scope — scoping matters:
  unregistering by origin destroyed the app's own worker). `e2e/live.spec.ts` proves this against
  the deployed stack (`BN_E2E_TOKEN=unused BN_E2E_ORIGIN=https://news.example npx playwright test
  --project=live --grep "service worker"`), and needs a browser launched with
  `--ignore-certificate-errors`: Chrome fetches SW scripts outside `ignoreHTTPSErrors`.
- **An empty list says why.** `GET /api/v1/articles` carries a `diagnosis` on an empty *first*
  page (`no_feeds`, `ollama_unreachable`, `model_missing`, `processing`, `all_hidden`,
  `caught_up`). The server decides wording; the client decides which screen the button opens.
- Charts on `/insights` are hand-rolled SVG (`components/BarChart.tsx`); `react` and `react-dom`
  are the only dependencies and it stays that way.

## Tests

Four suites, and it matters which is which:

| Suite | Command | Crosses the network? |
|---|---|---|
| Go unit + API/worker contract | `(cd worker-go && go test ./...)` then `pytest api-contract worker-contract -q` | Contract: real Postgres, Ollama stubbed in-process |
| Web (mocked) | `cd web && npm run e2e` | No — the API is stubbed with `page.route` |
| Web (live) | `bash scripts/e2e-live.sh` | **Yes** — browser → Vite proxy → news-api (Go binary) → Postgres |
| Mobile | `cd mobile && npm run typecheck && npm test` | No — pure functions only |

The Go unit suite covers the ported logic; DB-backed migrate tests skip unless
`NEWS_GO_TEST_DATABASE_URL` points at a server they may create databases on. The
contract suites boot **the compiled binaries** (`NEWS_API_CMD`/`NEWS_WORKER_CMD`, else `go build`):
each test gets its own freshly migrated database and the Ollama stub runs in-process. They need
`TEST_DATABASE_URL`. Their Python deps: `pytest httpx requests sqlalchemy "psycopg[binary]"
werkzeug` (the last only for verifying legacy password hashes forever).

**The web suite runs on three projects: `desktop`, `phone` and `safari`.** `phone` is iPhone
*metrics* on Chromium; `safari` is real WebKit — the engine the reader actually uses, which found
three genuine bugs the day it was switched on (double-rendered articles from a stale `nextOffset`,
a focus trap that leaked because WebKit's Tab skips buttons, a swipe helper that could not build a
`TouchEvent`). **Do not drop `webkit` from the CI browser install.** Two Playwright details: a
top-level `use.channel` is inherited and cannot be un-set (set it per Chromium project), and tests
must key phone-only setup on `isMobile`, never on `project.name`.

**`e2e/visual.spec.ts` is pixel coverage, not DOM coverage.** It screenshots the four redesign
surfaces at two widths in both themes, masking relative timestamps. **Its known blind spot:**
`toHaveScreenshot`'s 0.2 per-pixel YIQ threshold sits above this palette's hairline-vs-page delta
(~0.085), so a low-contrast rule can move or vanish with every snapshot green — verify such
changes by measuring (the drawer rules do, in `design-system.spec.ts`). Regenerate baselines with
`npx playwright test visual.spec.ts --update-snapshots`, but only after a human has looked.

CI runs Go unit + both contract suites, the web mocked suite and mobile on every push; **it also
runs `npm run build`**, which is not redundant with typecheck: neither bundles, and invalid CSS
that Vite serves in dev once broke `docker build` with three green checks. **Never edit CSS
selector lists programmatically without stripping comments first.** The live suite is not in CI;
it needs a stack and a real token (it now boots Go binaries itself via `scripts/e2e-live.sh`).

**The live suite exists because the others share a blind spot.** An app-wide session guard once
answered every `/api/v1` call with a 302 to `/login`, valid token and all, and a thousand passing
tests saw nothing. It skips loudly without `BN_E2E_TOKEN`.

`api-contract/test_api_contract.py` parses `shared/api.ts` and asserts the API sends exactly those
fields. `web/npm run typecheck` covers **both** `src/` and `e2e/` — it did not cover `e2e/` for a
long time, which left fixtures claiming shapes they no longer had.

## Retention
`retention_days` (default 15) prunes articles past the window. **Ships inert** —
`retention_confirmed` must be set in Settings first, because the default window is shorter than
most existing corpora and the first run would otherwise delete nearly everything. Favorites are
never pruned; votes carry snapshots so the preference profile survives any pruning.

Retention keys on `created_at` (ingest time), never `published_at` — feeds carry wrong and future
publication dates.

## Migrations history
The old SQLite importer and the Alembic/Python chain were deleted with Python on 2026-12-22; any
existing Postgres is already at head and `news-api migrate` adopts it via the shared stamp table.
