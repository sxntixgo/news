"""The running worker (no --once) does what the web server asks for over NOTIFY
(worker-go/internal/jobqueue), and finishes on SIGTERM."""

import os
import shlex
import signal
import subprocess
import time

from conftest import REPO, sql
from test_scoring import answer_scoring, seed


def wait_for(check, what: str, seconds: float = 20):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if check():
            return
        time.sleep(0.05)
    raise AssertionError(f"never happened: {what}")


def test_a_request_runs_at_once_and_a_bad_one_is_ignored(db, db_url, web, tmp_path):
    answer_scoring(web)
    cmd = [c for c in shlex.split(os.environ["NEWS_WORKER_CMD"]) if c != "--once"]
    out = tmp_path / "worker.log"
    with out.open("w") as log:
        worker = subprocess.Popen(cmd, cwd=REPO / "worker-go", stdout=log, stderr=log, env={
            **os.environ, "DATABASE_URL": db_url, "OLLAMA_HOST": web.base, "FLASK_SECRET_KEY": "worker-contract"})
    try:
        wait_for(lambda: "Listening for job requests" in out.read_text(), "the worker listens")
        seed(db, web, "Story One")
        sql(db, "SELECT pg_notify('news_jobs', 'make coffee')")
        sql(db, "SELECT pg_notify('news_jobs', 'pipeline')")
        wait_for(lambda: sql(db, "SELECT status FROM articles") == [{"status": "scored"}], "the article is scored")
        user = sql(db, "INSERT INTO users (username, password_hash) VALUES ('ana', 'x') RETURNING id")[0]["id"]
        sql(db, "INSERT INTO votes (user_id, value, title_snapshot) VALUES (:u, 1, 'A story')", u=user)
        web.ollama(lambda payload: "Likes stories.")
        sql(db, f"SELECT pg_notify('news_jobs', 'regen_prefs:{user}')")
        wait_for(lambda: sql(db, "SELECT profile_text AS p FROM preferences") == [{"p": "Likes stories."}], "the profile")
    finally:
        worker.send_signal(signal.SIGTERM)
        code = worker.wait(timeout=20)
    assert code == 0, out.read_text()
    assert "unknown job request" in out.read_text()
