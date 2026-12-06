"""Golden vectors for the web presenters: run with the news venv from the repo root.

    .venv/bin/python worker-go/scripts/golden_presenters.py
"""
import json

from app import presenters
from app.content_filter import fingerprint

NB = " "
texts = [
    "Headline here\nFirst paragraph.\n- one\n- two\n* three\n\nSecond paragraph.",
    "5 min read\nBody starts.\nRelated: other\nMore links\nhttps://example.com/x",
    "Body.\nhttps://twitter.com/someone/status/12345\nhttps://x.com/a_b/status/9?s=20\n"
    "https://www.instagram.com/p/AbC-1_/\nAdvertisement\nMore body.",
    "Intro text" + " word" * 90 + "\n1\nPage two stuff",
    f"Lectura: 4 min\nTiempo de lectura{NB}3 minutos\nNoticia.\nOtras{NB}noticias\nAlgo",
    "• bullet a\n• bullet b\nSign up for the newsletter\n– dash item\n— em item\nPara.",
    "The description starts like this and goes on\nReal first line.",
    "  indented   \n\t\ttabs\t\n em space line \nsuscríbete ya\nTodos los derechos reservados",
    "Some paragraph we stored as older news.\nAnother paragraph.\nMás  información aquí",
    "",
]
stored = json.dumps([{"h": fingerprint("Some paragraph we stored as older news."), "kind": "older_news"},
                     {"h": fingerprint("Another paragraph."), "kind": "bogus"}])
cases = []
for t in texts:
    clean = presenters.clean_content(t, title="Headline here", description="The description starts like this")
    for mode in ("remove", "off"):
        blocks, n = presenters.content_blocks(clean, mode, stored_asides=stored)
        cases.append({"text": t, "mode": mode, "clean": clean, "blocks": blocks, "asides": n})
times = {s: presenters.extract_reading_time(s) for s in [
    "A 5 min read", "12 minutos de lectura", "lectura: 7 min", "tiempo de lectura", "nothing",
    "3 mins reading", "- 10 min read", "٣ min read"]}
titles = []
for title, clean, flag, on in [("Orig", "Clean", True, True), ("Orig", "Clean", True, False),
                               ("Orig", "Clean", False, True), ("Orig", "  ", True, True),
                               ("Orig", "Orig", True, True), ("Orig", None, None, True)]:
    shown, original = presenters.resolve_title(
        {"title": title, "clean_title": clean, "title_was_clickbait": flag}, on)
    titles.append({"title": title, "clean": clean, "flag": flag, "on": on, "shown": shown, "original": original})
json.dump({"stored": stored, "cases": cases, "times": times, "titles": titles},
          open("worker-go/internal/web/testdata/golden_presenters.json", "w"), ensure_ascii=False, indent=1)
print(len(cases), "cases")
