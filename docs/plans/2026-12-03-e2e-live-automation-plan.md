# news: run the live Playwright project automatically (e2e phase 4)

Goal: `web/e2e/live.spec.ts` (project `live`) is the only browser suite that crosses
browser → Vite proxy → Flask → Postgres, but today it needs a hand-made token and a hand-seeded
database, so it never runs. Make one command start a throwaway stack, seed it, run it, and tear it down.

## 1. Deliverables
- `scripts/e2e-live.sh`: the one command. Exits non-zero when any test fails.
- `scripts/e2e_seed.py`: seeds the database (allowed to import `app`; it is the backend-specific part).
- `web/package.json` script `"e2e:live": "bash ../scripts/e2e-live.sh"`; a short section in `README.md`.
- Keep `scripts/e2e-token.sh` working (unchanged).

## 2. What `scripts/e2e-live.sh` does
1. Database: `NEWS_E2E_DATABASE_URL` if set (an empty Postgres database the script may own); else
   `docker run -d --rm -e POSTGRES_USER=news -e POSTGRES_PASSWORD=news -e POSTGRES_DB=news
   -p 127.0.0.1:<free port>:5432 postgres:16`, wait for `pg_isready` in the container (60 s).
2. Env for Flask: `DATABASE_URL` (the URL format `app/db.py` expects), random `FLASK_SECRET_KEY`,
   `RUN_SCHEDULER_IN_WEB=0` (or whatever disables the scheduler), `OLLAMA_HOST=http://127.0.0.1:9`
   (no LLM: nothing in the live tests may need one). Never read the repo's `.env`.
3. Migrations the way the Dockerfile/compose do them (read them), then `${NEWS_VENV:-.venv}/bin/python scripts/e2e_seed.py`.
4. Start Flask on `127.0.0.1:5001` (the port `web/vite.config.ts` proxies `/api` to) the way the
   Dockerfile does (gunicorn or `flask run`), from the venv `${NEWS_VENV:-.venv}` (`$NEWS_VENV/bin/…`; the checks run it from a fresh worktree with NEWS_VENV pointing at the main checkout's venv); poll `/health` until 200.
   Refuse to start if :5001 is already in use.
5. `cd web && BN_E2E_TOKEN=<token> BN_E2E_USER=<user> BN_E2E_PASS=<pass> npx playwright test --project=live`
   (Playwright's webServer starts Vite). `BN_E2E_ORIGIN` stays unset, so only the service-worker test skips.
6. Always tear down (trap EXIT): stop Flask, `docker stop` the container.

## 3. Seed (`scripts/e2e_seed.py`)
- One user (username `e2e`, a random password printed for the script) created the way the app creates
  accounts (password hashing via the app's own code), and an API token via `app.api_tokens.issue`
  (see `scripts/e2e-token.sh`).
- One feed the user follows, and ≥ 45 articles in it with distinct titles (> 3 chars) and a body of
  several paragraphs (the reader test reads `p` text), recent timestamps, and whatever scores/flags make
  them show in the user's default list (read the list query in `app/repo/articles.py`).
- The script prints `TOKEN=…`, `USER=…`, `PASS=…` lines for e2e-live.sh to read.

## 4. Done when
- `bash scripts/e2e-live.sh` passes: every test in `live.spec.ts` runs except the service-worker test
  (skipped because `BN_E2E_ORIGIN` is unset), and no container or Flask process is left behind.
- `${NEWS_VENV:-.venv}/bin/pytest tests/ -q` still passes (needs `TEST_DATABASE_URL`; in an environment without
  Postgres, the script's Docker database may be reused for it).

## 5. Out of scope
- Changing app code or the existing specs (if a live test fails because of an app bug, stop and report it).
- CI wiring, the mobile app, LLM behaviour.
