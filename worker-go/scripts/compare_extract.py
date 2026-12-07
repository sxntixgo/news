"""Compare the Go extractor with Python's on real pages, the same HTML fed to both.

    .venv/bin/python worker-go/scripts/compare_extract.py [--per-feed 20] [--out report.md] [feed-url ...]

Fetches recent article URLs from the feeds, fetches each page once the way app/extract.py does
(bot UA, then a browser UA if that yields too little), then runs Python's rungs (trafilatura,
readability) and Go's (cmd/extract-compare) on that same HTML. Reports which rung each used,
text similarity, and paragraph counts, worst first. The worker contract suite asserts
containment on fixed pages; this is the check on the pages a reader actually gets.
"""
import argparse
import difflib
import json
import subprocess
import sys
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import feedparser  # noqa: E402
import trafilatura  # noqa: E402

from app import extract  # noqa: E402

FEEDS = [
    "https://www.infobae.com/arc/outboundfeeds/rss/",
    "https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml",
    "https://www.clarin.com/rss/lo-ultimo/",
    "https://www.ole.com.ar/rss/ultimas-noticias/",
    "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada",
    "https://feeds.bbci.co.uk/news/rss.xml",
    "https://www.theguardian.com/world/rss",
    "https://feeds.arstechnica.com/arstechnica/index",
    "https://www.theverge.com/rss/index.xml",
    "https://hnrss.org/frontpage",
]


def py_rungs(html: str) -> tuple[str, str]:
    text = extract._clean(trafilatura.extract(html))
    if len(text) >= extract.MIN_USEFUL_CHARS:
        return extract._with_embeds(text, html), "trafilatura"
    text = extract._clean(extract._readability(html))
    if len(text) >= extract.MIN_USEFUL_CHARS:
        return extract._with_embeds(text, html), "readability"
    return "", "none"


def fetch(url: str) -> str | None:
    html = extract._fetch(url, extract.BOT_UA)
    if html and len(extract._clean(trafilatura.extract(html))) >= extract.MIN_USEFUL_CHARS:
        return html
    import re
    origin = re.sub(r"^(https?://[^/]+).*$", r"\1/", url)
    return extract._fetch(url, extract.BROWSER_UA, referer=origin) or html


def similarity(a: str, b: str) -> float:
    wa, wb = a.split(), b.split()
    if not wa and not wb:
        return 1.0
    return difflib.SequenceMatcher(None, wa, wb, autojunk=False).ratio()


def recall(of: str, within: str) -> float:
    """Share of `of`'s words (as a multiset) that `within` also has."""
    ca, cb = Counter(of.split()), Counter(within.split())
    total = sum(ca.values())
    return 1.0 if not total else sum(min(n, cb[w]) for w, n in ca.items()) / total


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("feeds", nargs="*", default=FEEDS)
    ap.add_argument("--per-feed", type=int, default=20)
    ap.add_argument("--out", default="")
    args = ap.parse_args()

    urls = []
    for f in args.feeds:
        parsed = feedparser.parse(f, agent=extract.BROWSER_UA)
        got = [e.get("link") for e in parsed.entries if e.get("link")][: args.per_feed]
        print(f"{len(got):3d} urls  {f}", file=sys.stderr)
        urls += got

    work = Path(tempfile.mkdtemp(prefix="extract-compare-"))
    with ThreadPoolExecutor(8) as pool:
        pages = list(pool.map(fetch, urls))
    listing = []
    for i, (u, html) in enumerate(zip(urls, pages)):
        if html:
            p = work / f"{i}.html"
            p.write_text(html)
            listing.append((u, p))
    print(f"{len(listing)}/{len(urls)} pages fetched", file=sys.stderr)

    tool = work / "extract-compare"
    subprocess.run(["go", "build", "-o", str(tool), "./cmd/extract-compare"],
                   cwd=ROOT / "worker-go", check=True)
    proc = subprocess.run([str(tool)], input="".join(f"{u}\t{p}\n" for u, p in listing),
                          capture_output=True, text=True, check=True)
    go = {r["url"]: r for r in map(json.loads, proc.stdout.splitlines())}

    rows = []
    for u, p in listing:
        py_text, py_src = py_rungs(p.read_text())
        g = go.get(u, {"text": "", "source": "missing"})
        rows.append({
            "url": u, "py_src": py_src, "go_src": g["source"],
            "py_chars": len(py_text), "go_chars": len(g["text"]),
            "py_paras": py_text.count("\n") + 1 if py_text else 0,
            "go_paras": g["text"].count("\n") + 1 if g["text"] else 0,
            "sim": similarity(py_text, g["text"]),
            "go_recall": recall(py_text, g["text"]),   # how much of Python's text Go kept
            "go_extra": 1 - recall(g["text"], py_text),  # how much Go has that Python does not
        })
    rows.sort(key=lambda r: r["sim"])

    n = len(rows)
    both = [r for r in rows if r["py_src"] != "none" and r["go_src"] != "none"]
    only_py = [r for r in rows if r["py_src"] != "none" and r["go_src"] == "none"]
    only_go = [r for r in rows if r["py_src"] == "none" and r["go_src"] != "none"]
    med = lambda xs: sorted(xs)[len(xs) // 2] if xs else 0  # noqa: E731
    lines = [
        f"# Extractor comparison: {n} pages",
        "",
        f"- Both extracted: {len(both)}; only Python: {len(only_py)}; only Go: {len(only_go)}; "
        f"neither: {n - len(both) - len(only_py) - len(only_go)}",
        f"- Same rung: {sum(r['py_src'] == r['go_src'] for r in rows)}/{n}",
        f"- Where both extracted — median similarity {med([r['sim'] for r in both]):.2f}, "
        f"median share of Python's words Go kept {med([r['go_recall'] for r in both]):.2f}, "
        f"median share of Go's words Python lacks {med([r['go_extra'] for r in both]):.2f}",
        f"- Similarity ≥ 0.9: {sum(r['sim'] >= 0.9 for r in both)}; 0.7–0.9: "
        f"{sum(0.7 <= r['sim'] < 0.9 for r in both)}; < 0.7: {sum(r['sim'] < 0.7 for r in both)}",
        "",
        "| sim | Go kept | Go extra | rung py/go | chars py/go | paras py/go | url |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in rows[:40]:
        lines.append(f"| {r['sim']:.2f} | {r['go_recall']:.2f} | {r['go_extra']:.2f} | "
                     f"{r['py_src']}/{r['go_src']} | {r['py_chars']}/{r['go_chars']} | "
                     f"{r['py_paras']}/{r['go_paras']} | {r['url']} |")
    report = "\n".join(lines) + "\n"
    if args.out:
        Path(args.out).write_text(report)
    print(report)
    (work / "rows.json").write_text(json.dumps(rows, indent=1))
    print(f"pages and rows.json kept in {work}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
