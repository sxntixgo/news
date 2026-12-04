# news: port the worker (app/worker.py) to Go

Why: on moon the worker is the largest Python process of all apps (news-worker 186.8 MiB, 2026-12-04,
`docker stats`); the web tier is 91.5 MiB. The worker has no HTTP surface, so it can be swapped alone
while the Flask web app stays as it is. Python keeps the schema (alembic) and the web app.

## What the worker does (app/scheduler.py)
| Job | Python | When |
|---|---|---|
| poll_feeds | feeds.poll_all_feeds (feedparser) | every POLL_INTERVAL_MINUTES (30) |
| run_pipeline | pipeline.run_pipeline: extract body (trafilatura → browser UA → readability → YouTube transcript), language, content filter, dedupe, LLM scoring (batched, then one by one), summaries, asides, clean titles, call log | every 30 min, 31 s after poll, under a Postgres advisory lock |
| regen_prefs | pipeline.regenerate_preferences | daily 02:00 |
| retention | retention.run | daily 03:30 |
| retry_paused | health.retry_paused_feeds | hourly |
About 2.8k lines of Python across pipeline, feeds, extract, youtube, retention, dedupe, language,
content_filter, ollama_client, prompts, llm_config, prompt_overrides, call_log, affinity, topics,
user_topics, kinds, health.

## The gate: a worker contract suite (phase 0, before any Go)
Black box, like todo's HTTP contract suite, but the interface is the database:
- `worker-contract/` (pytest): a migrated Postgres, a local fake feed server (RSS/Atom fixtures and
  article pages) and a fake Ollama (deterministic answers by prompt kind, records every request).
- Runs the worker for one cycle through a new `--once` flag (`python -m app.worker --once`:
  poll → pipeline → retention → retry_paused, then exit; the Go binary takes the same flag), selected
  by `NEWS_WORKER_CMD`.
- Asserts on rows only: articles created and deduped, bodies and extraction source, language, filter
  decisions, scores and reasons, summaries, clean titles, feed health (errors, auto-pause, retry),
  call log, retention deletions, and what was sent to Ollama (model, prompt kind, batch shapes).
Pass on Python first; it is then the acceptance test for Go.

## Extraction is the one place Go cannot be identical
trafilatura → github.com/markusmobius/go-trafilatura (a port of the same algorithm), readability →
go-readability, feedparser → github.com/mmcdole/gofeed. The contract suite checks extraction with
"contains the article's key sentences, no navigation/boilerplate", not byte equality. Before cut-over,
`cmd/extract-compare` runs both extractors over the last ~200 stored article URLs and reports
similarity; the threshold for going ahead is agreed then.

## Phases (each a set of tiny opencode tasks, gated by the suite)
0. `--once` in Python + worker contract suite, green on Python.
1. Go skeleton (`worker-go/`): config (same env vars), pgx, advisory lock, scheduler (same times,
   misfire grace), `--once`; feeds polling + dedupe + feed health + retry_paused; retention.
2. Extraction chain, YouTube transcripts, language, content filter.
3. Ollama client, prompts (text ported verbatim, golden tests from Python), llm_config and
   prompt overrides, scoring (batched + fallback), summaries, asides, clean titles, call log,
   preferences regeneration.
4. moon: build `news-worker-go`; swap it for the Python worker (only one runs; advisory lock as a
   guard), extraction comparison on real URLs, memory, a week of use; rollback = start the Python
   worker again.

## Not in scope
The Flask web app and API (75 routes), the schema, the frontend.
