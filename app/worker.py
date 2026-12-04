"""Scheduler process.

    python -m app.worker
    python -m app.worker --once   # one full cycle of the jobs, then exit
    python -m app.worker --once --job retention   # just that job (repeatable)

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

# The scheduler's job ids (see app/scheduler.py). --job accepts exactly these.
JOB_NAMES = ("poll_feeds", "run_pipeline", "regen_prefs", "retention", "retry_paused")

# What --once runs on its own: regen_prefs is nightly cron work and was never
# part of the cycle, so the contract suite's `--once` stays what it always was.
FULL_CYCLE = ("poll_feeds", "run_pipeline", "retention", "retry_paused")


def _all_steps():
    """Every scheduler job, in the order a full cycle runs them."""
    from app.feeds import poll_all_feeds
    from app.health import retry_paused_feeds
    from app.pipeline import regenerate_preferences, run_pipeline
    from app.retention import run as run_retention

    return [
        ("poll_feeds", poll_all_feeds),
        ("run_pipeline", run_pipeline),
        ("regen_prefs", regenerate_preferences),
        ("retention", run_retention),
        ("retry_paused", retry_paused_feeds),
    ]


def _run_once(app, jobs=None) -> int:
    """Run the cycle (or just `jobs`), in scheduler order.

    A failing step is logged and counted but does not stop the rest: a dead
    feed is no reason to skip retention. The exit code tells the caller."""
    wanted = set(FULL_CYCLE if jobs is None else jobs)
    failed = False
    for name, step in _all_steps():
        if name not in wanted:
            continue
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
    parser.add_argument(
        "--job",
        action="append",
        choices=list(JOB_NAMES),
        help="with --once, run only this job instead of the full cycle (repeatable)",
    )
    # None means "called from a test or another module", not "the CLI": argv
    # must never fall back to sys.argv, which belongs to whoever imported us.
    args = parser.parse_args([] if argv is None else argv)
    if args.job and not args.once:
        # Without --once there is no cycle to filter, and the daemon would
        # start running every scheduled job while appearing to have been told
        # to run one. Refuse instead of ignoring the flag.
        parser.error("--job requires --once")

    app = create_app()
    if args.once:
        return _run_once(app, jobs=args.job)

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
