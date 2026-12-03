"""Seed a throwaway database for the live Playwright suite.

Run by scripts/e2e-live.sh against an empty Postgres (the Alembic migrations are
applied by `create_app()`, the way the Dockerfile and compose bring the schema
up). Prints TOKEN=, USER= and PASS= lines on stdout; app logging shares stdout,
so the caller greps for those prefixes rather than trusting line positions.

    DATABASE_URL=postgresql+psycopg://news:news@127.0.0.1:5432/news \\
        $NEWS_VENV/bin/python scripts/e2e_seed.py
"""

import os
import sys

# Run as a script, not a module, so the package root has to go on the path --
# same as scripts/backtest_scoring.py and scripts/import_sqlite.py.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import func

USER_NAME = "e2e"
# More than one page of 50 so the paging test actually crosses a boundary.
ARTICLE_COUNT = 60


def body(i: int) -> str:
    """Several paragraphs, none of them padding-shaped.

    The reader modal renders each non-empty line as a <p>, and the regex pass of
    `content_filter` must not mistake any of this for related-links or promo --
    the test asserts the first paragraph is real body text.
    """
    return "\n\n".join((
        f"Officials in district {i} opened the debate on Tuesday after weeks "
        f"of preparatory meetings behind closed doors.",
        "The plan hinges on funding that has not been allocated yet, and both "
        "camps concede the timeline is optimistic at best.",
        "A final decision is expected later this quarter. Analysts said the "
        "outcome will shape similar votes across the region for years.",
    ))


def main() -> None:
    from app import api_tokens, create_app
    from app.auth import register_user
    from app.db import get_db_direct
    from app.models import articles as A
    from app.models import feeds as F

    password = "e2e-" + secrets.token_urlsafe(12)

    # create_app() runs alembic upgrade head on a fresh database.
    app = create_app()
    with app.app_context():
        db = get_db_direct()
        try:
            uid = register_user(db, USER_NAME, password)
            token = api_tokens.issue(db, uid, "live e2e")

            # A feed the reader follows -- feeds are shared, there is no
            # subscription row to seed. last_success_at must be recent or
            # /health reports ingestion as stale and answers 503.
            now = datetime.now(timezone.utc)
            fid = db.execute(
                F.insert().values(
                    url="https://e2e.example.com/rss", title="E2E Wire",
                    last_polled_at=now, last_success_at=now,
                ).returning(F.c.id)
            ).scalar_one()

            for i in range(ARTICLE_COUNT):
                db.execute(A.insert().values(
                    feed_id=fid, guid=f"e2e-{i}",
                    url=f"https://e2e.example.com/a/{i}",
                    title=f"E2E story {i:02d}: the wire keeps moving",
                    published_at=now - timedelta(minutes=i),
                    raw_snippet="Seeded for the live end-to-end suite.",
                    full_text=body(i),
                    summary=f"A seeded summary of seeded event {i}.",
                    score=round(0.5 + (i % 40) / 100, 3),
                    # 'summarized' is what the reading list shows; no
                    # user_article_state row means nothing dismissed or read.
                    status="summarized",
                ))
            db.commit()
        finally:
            db.close()

    print(f"TOKEN={token}")
    print(f"USER={USER_NAME}")
    print(f"PASS={password}")


if __name__ == "__main__":
    main()
