#!/bin/bash
# news devcontainer setup, run on create by the shared /opt/devcontainer/install.sh. Idempotent.
set -euo pipefail
# .venv is a Docker volume (devcontainer.json): the host folder's venv stays untouched.
sudo chown "$(id -u):$(id -g)" .venv
uv venv --allow-existing --python 3.11 .venv          # the Dockerfile's and CI's Python
uv pip install --python .venv/bin/python -q -r requirements.txt
# Tests need a real Postgres 16 (CI: postgres:16-alpine service); TEST_DATABASE_URL is set in devcontainer.json.
/opt/devcontainer/bin/pg-setup 16 betterread betterread betterread
# SPA deps for Linux (web/node_modules is a Docker volume) and the browsers its Playwright projects use.
sudo chown "$(id -u):$(id -g)" web/node_modules
(cd web && npm ci --no-audit --no-fund && npx playwright install --with-deps chromium webkit)
echo "news: ready — tests: .venv/bin/pytest tests/, cd web && npx playwright test"
