#!/bin/bash
# news devcontainer setup, run on create by the shared /opt/devcontainer/install.sh. Idempotent.
set -euo pipefail
# .venv is a Docker volume (devcontainer.json): the host folder's venv stays untouched.
sudo chown "$(id -u):$(id -g)" .venv
uv venv --allow-existing --python 3.11 .venv          # same Python CI runs the contract suites on
# The only Python left is the black-box suites (api-contract/, worker-contract/); requirements.txt
# died with the Flask app on 2026-12-22, so this list is the whole manifest (matches ci.yml).
uv pip install --python .venv/bin/python -q pytest httpx requests sqlalchemy 'psycopg[binary]' werkzeug
# Tests need a real Postgres 16 (CI: postgres:16-alpine service); TEST_DATABASE_URL is set in devcontainer.json.
/opt/devcontainer/bin/pg-setup 16 betterread betterread betterread
# SPA deps for Linux (web/node_modules is a Docker volume) and the browsers its Playwright projects use.
sudo chown "$(id -u):$(id -g)" web/node_modules
(cd web && npm ci --no-audit --no-fund && npx playwright install --with-deps chromium webkit)
echo "news: ready — tests: (cd worker-go && go test ./...), .venv/bin/pytest api-contract, NEWS_WORKER_CMD=<cmd> .venv/bin/pytest worker-contract"
