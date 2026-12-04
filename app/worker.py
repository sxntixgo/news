"""Scheduler process.

    python -m app.worker
    python -m app.worker --once   # one full cycle of the jobs, then exit

Runs polling, the pipeline and retention outside the web tier. APScheduler is
in-process, so hosting it inside gunicorn means one scheduler per worker and
every job firing N times. Giving it its own process lets the web tier scale
without duplicating work.

Jobs still take the Postgres advisory lock (`pipeline._try_advisory_lock`), so
even two schedulers cannot run the pipeline concurrently.
"""

import argparse
import logging
import signal
import sys
import threading

from app import create_app
from app.scheduler import init_scheduler

log = logging.getLogger(__name__)


def _run_once(app) -> int:
    """One full cycle, in the order and with the arguments the scheduler uses.

    A failing step is logged and counted but does not stop the rest: a dead
    feed is no reason to skip retention. The exit code tells the caller."""
    from app.feeds import poll_all_feeds
    from app.health import retry_paused_feeds
    from app.pipeline import run_pipeline
    from app.retention import run as run_retention

    steps = [
        ("poll_feeds", poll_all_feeds),
        ("run_pipeline", run_pipeline),
        ("retention", run_retention),
        ("retry_paused", retry_paused_feeds),
    ]

    failed = False
    for name, step in steps:
        log.info("Running %s", name)
        try:
            step(app)
        except Exception:
            failed = True
            log.exception("%s failed", name)
    return 1 if failed else 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.worker")
    parser.add_argument(
        "--once",
        action="store_true",
        help="run one full cycle (poll, pipeline, retention, retries) and exit",
    )
    # None means "called from a test or another module", not "the CLI": argv
    # must never fall back to sys.argv, which belongs to whoever imported us.
    args = parser.parse_args([] if argv is None else argv)

    app = create_app()
    if args.once:
        return _run_once(app)

    scheduler = init_scheduler(app)
    scheduler.start()
    log.info("Scheduler started: %s", [j.id for j in scheduler.get_jobs()])

    stop = threading.Event()

    def _shutdown(signum, _frame):
        log.info("Signal %s — shutting scheduler down", signum)
        stop.set()

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    try:
        stop.wait()
    finally:
        scheduler.shutdown(wait=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
