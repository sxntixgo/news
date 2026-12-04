"""The scheduler process.

Exists so APScheduler is not hosted inside a gunicorn worker, where one
scheduler per worker means every job fires N times.
"""

import signal
import threading
from unittest.mock import MagicMock, patch

import pytest


@patch("app.worker.init_scheduler")
@patch("app.worker.create_app")
def test_main_starts_and_shuts_down_cleanly(mock_create, mock_init, monkeypatch):
    sched = MagicMock()
    sched.get_jobs.return_value = [MagicMock(id="poll_feeds")]
    mock_init.return_value = sched

    # Stop waiting immediately, as SIGTERM would.
    real_event = threading.Event
    monkeypatch.setattr(threading, "Event",
                        lambda: type("E", (), {"wait": lambda s: None,
                                               "set": lambda s: None})())
    from app import worker
    assert worker.main() == 0
    monkeypatch.setattr(threading, "Event", real_event)

    sched.start.assert_called_once()
    sched.shutdown.assert_called_once_with(wait=True)


@patch("app.worker.init_scheduler")
@patch("app.worker.create_app")
def test_signal_handlers_release_the_wait(mock_create, mock_init, monkeypatch):
    """SIGTERM must shut the scheduler down rather than kill it mid-job."""
    sched = MagicMock()
    sched.get_jobs.return_value = []
    mock_init.return_value = sched

    handlers = {}
    monkeypatch.setattr(signal, "signal",
                        lambda sig, fn: handlers.__setitem__(sig, fn))

    class _Event:
        def __init__(self): self.waited = False
        def wait(self):
            self.waited = True
            handlers[signal.SIGTERM](signal.SIGTERM, None)   # arrive during wait
        def set(self): self.stopped = True

    monkeypatch.setattr(threading, "Event", _Event)
    from app import worker
    assert worker.main() == 0
    assert signal.SIGTERM in handlers and signal.SIGINT in handlers
    sched.shutdown.assert_called_once_with(wait=True)


@patch("app.worker.init_scheduler")
@patch("app.worker.create_app")
def test_scheduler_is_shut_down_even_if_waiting_raises(mock_create, mock_init, monkeypatch):
    sched = MagicMock()
    sched.get_jobs.return_value = []
    mock_init.return_value = sched

    class _Boom:
        def wait(self): raise KeyboardInterrupt
        def set(self): pass

    monkeypatch.setattr(threading, "Event", _Boom)
    from app import worker
    try:
        worker.main()
    except KeyboardInterrupt:
        pass
    sched.shutdown.assert_called_once_with(wait=True)


def _recorder(calls, name):
    """A stand-in job that records the order and the argument it was called with."""

    def _step(app):
        calls.append((name, app))

    return _step


@patch("app.worker.init_scheduler")
@patch("app.health.retry_paused_feeds")
@patch("app.retention.run")
@patch("app.pipeline.run_pipeline")
@patch("app.feeds.poll_all_feeds")
@patch("app.worker.create_app")
def test_once_runs_every_job_in_order_and_starts_no_scheduler(
    mock_create, mock_poll, mock_pipeline, mock_retention, mock_retry, mock_init
):
    """--once is one full cycle for the Go port's black-box suite: same jobs,
    same order, same [app] argument as the scheduler would pass."""
    calls = []
    mock_poll.side_effect = _recorder(calls, "poll")
    mock_pipeline.side_effect = _recorder(calls, "pipeline")
    mock_retention.side_effect = _recorder(calls, "retention")
    mock_retry.side_effect = _recorder(calls, "retry")

    from app import worker

    assert worker.main(["--once"]) == 0
    assert [name for name, _ in calls] == ["poll", "pipeline", "retention", "retry"]
    # Every step got the one app instance create_app returned — args=[app].
    assert {arg for _, arg in calls} == {mock_create.return_value}
    mock_init.assert_not_called()


@patch("app.worker.init_scheduler")
@patch("app.health.retry_paused_feeds")
@patch("app.retention.run")
@patch("app.pipeline.run_pipeline")
@patch("app.feeds.poll_all_feeds")
@patch("app.worker.create_app")
def test_once_reports_failure_but_finishes_the_cycle(
    mock_create, mock_poll, mock_pipeline, mock_retention, mock_retry, mock_init
):
    """A step that raises must not abandon the remaining steps — a poll outage
    is no reason to skip retention — but it does decide the exit code."""
    calls = []
    mock_poll.side_effect = _recorder(calls, "poll")

    def _boom(_app):
        raise RuntimeError("model missing")

    mock_pipeline.side_effect = _boom
    mock_retention.side_effect = _recorder(calls, "retention")
    mock_retry.side_effect = _recorder(calls, "retry")

    from app import worker

    assert worker.main(["--once"]) == 1
    assert [name for name, _ in calls] == ["poll", "retention", "retry"]


@patch("app.worker.init_scheduler")
@patch("app.feeds.poll_all_feeds")
@patch("app.worker.create_app")
def test_without_once_the_scheduler_path_is_untouched(
    mock_create, mock_poll, mock_init, monkeypatch
):
    """No flag means the daemon as before: scheduler up, no inline jobs."""
    sched = MagicMock()
    sched.get_jobs.return_value = []
    mock_init.return_value = sched

    monkeypatch.setattr(threading, "Event", lambda: type(
        "E", (), {"wait": lambda s: None, "set": lambda s: None})())
    from app import worker

    assert worker.main([]) == 0
    mock_poll.assert_not_called()
    sched.start.assert_called_once()


# --job: run only the named scheduler steps (--once required). The daily
# preference rebuild is cron-only in the scheduler, so it stays out of the
# default cycle and is reachable only by name. Every step is recorded the way
# the tests above record theirs; a step missing from `calls` was not run.


@patch("app.worker.init_scheduler")
@patch("app.health.retry_paused_feeds")
@patch("app.retention.run")
@patch("app.pipeline.regenerate_preferences")
@patch("app.pipeline.run_pipeline")
@patch("app.feeds.poll_all_feeds")
@patch("app.worker.create_app")
def test_once_without_job_still_excludes_the_nightly_rebuild(
    mock_create, mock_poll, mock_pipeline, mock_regen, mock_retention, mock_retry, mock_init
):
    """--once is unchanged by the arrival of --job: same four steps, same order."""
    calls = []
    mock_poll.side_effect = _recorder(calls, "poll")
    mock_pipeline.side_effect = _recorder(calls, "pipeline")
    mock_regen.side_effect = _recorder(calls, "regen")
    mock_retention.side_effect = _recorder(calls, "retention")
    mock_retry.side_effect = _recorder(calls, "retry")

    from app import worker

    assert worker.main(["--once"]) == 0
    assert [name for name, _ in calls] == ["poll", "pipeline", "retention", "retry"]
    mock_init.assert_not_called()


@patch("app.worker.init_scheduler")
@patch("app.health.retry_paused_feeds")
@patch("app.retention.run")
@patch("app.pipeline.regenerate_preferences")
@patch("app.pipeline.run_pipeline")
@patch("app.feeds.poll_all_feeds")
@patch("app.worker.create_app")
def test_job_runs_only_that_step(
    mock_create, mock_poll, mock_pipeline, mock_regen, mock_retention, mock_retry, mock_init
):
    calls = []
    mock_poll.side_effect = _recorder(calls, "poll")
    mock_pipeline.side_effect = _recorder(calls, "pipeline")
    mock_regen.side_effect = _recorder(calls, "regen")
    mock_retention.side_effect = _recorder(calls, "retention")
    mock_retry.side_effect = _recorder(calls, "retry")

    from app import worker

    assert worker.main(["--once", "--job", "regen_prefs"]) == 0
    assert [name for name, _ in calls] == ["regen"]
    # The one app instance create_app returned, as every step gets.
    assert calls[0][1] is mock_create.return_value


@patch("app.worker.init_scheduler")
@patch("app.health.retry_paused_feeds")
@patch("app.retention.run")
@patch("app.pipeline.regenerate_preferences")
@patch("app.pipeline.run_pipeline")
@patch("app.feeds.poll_all_feeds")
@patch("app.worker.create_app")
def test_job_is_repeatable_and_runs_in_scheduler_order(
    mock_create, mock_poll, mock_pipeline, mock_regen, mock_retention, mock_retry, mock_init
):
    """Names repeat, and they run in scheduler order however they are typed."""
    calls = []
    mock_poll.side_effect = _recorder(calls, "poll")
    mock_regen.side_effect = _recorder(calls, "regen")
    mock_retry.side_effect = _recorder(calls, "retry")

    from app import worker

    assert worker.main(["--once", "--job", "retry_paused", "--job", "poll_feeds"]) == 0
    assert [name for name, _ in calls] == ["poll", "retry"]


@patch("app.worker.init_scheduler")
@patch("app.worker.create_app")
def test_unknown_job_name_is_an_argparse_error(mock_create, mock_init, capsys):
    from app import worker

    with pytest.raises(SystemExit) as excinfo:
        worker.main(["--once", "--job", "not_a_job"])
    assert excinfo.value.code == 2
    assert "invalid choice" in capsys.readouterr().err
    mock_create.assert_not_called()


@patch("app.worker.init_scheduler")
@patch("app.worker.create_app")
def test_job_without_once_is_an_argparse_error(mock_create, mock_init):
    """--job alone would otherwise be quietly ignored by a daemon running all
    its scheduled jobs — an error beats a flag that does nothing."""
    from app import worker

    with pytest.raises(SystemExit) as excinfo:
        worker.main(["--job", "retention"])
    assert excinfo.value.code == 2
    mock_create.assert_not_called()
    mock_init.assert_not_called()
