"""Golden vectors from the Python worker's pure functions, for the Go port's tests.

    .venv/bin/python worker-go/scripts/golden.py      (from the repo root)

Writes worker-go/internal/golden/testdata/*.json. Each file maps a function to a list of
{"args": [...], "kwargs": {...}, "out": ...} cases. Rerun after changing any of these in Python;
the Go tests then show exactly where the port diverges.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from app import content_filter, kinds, language, ollama_client, pipeline, prompts, topics, affinity  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "internal" / "golden" / "testdata"
OUT.mkdir(parents=True, exist_ok=True)


def cases(fn, calls):
    out = []
    for c in calls:
        args, kwargs = (c, {}) if isinstance(c, list) else (c.get("args", []), c.get("kwargs", {}))
        try:
            res = fn(*args, **kwargs)
            if isinstance(res, (tuple, frozenset, set)):
                res = list(res) if not isinstance(res, (set, frozenset)) else sorted(res)
            out.append({"args": args, "kwargs": kwargs, "out": res})
        except Exception as exc:  # the Go port must fail the same way
            out.append({"args": args, "kwargs": kwargs, "error": type(exc).__name__})
    return out


def dump(name, data):
    (OUT / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1, default=list))


PROFILE = "Likes: Boca Juniors, Formula 1, Go programming. Dislikes: celebrity gossip."
OVERRIDES = {
    "scoring_rules": "Custom rule one.\nCustom rule two.",
    "kinds": "fixture: a list of upcoming matches\nanalysis: a deep dive",
    "tag_range": "3-6",
    "profile_framing": "Write it for a football fan.",
}
VOCAB = ["formula-1", "boca-juniors", "golang", "ai", "argentina"] + [f"t{i}" for i in range(25)]
ITEMS = [{"id": 11, "title": "Boca wins the derby", "snippet": "Boca Juniors beat River 2-1."},
         {"id": 12, "title": "Go 1.30 released", "snippet": "Generics get faster <b>today</b>."}]
SPANISH = "El equipo ganó el partido con un gol en el último minuto y los hinchas celebraron en la calle."
ENGLISH = "The team won the match with a goal in the last minute and the fans celebrated in the street."

dump("prompts", {
    "scoring_prompt": cases(prompts.scoring_prompt, [
        [PROFILE, "Boca wins", "Boca Juniors beat River 2-1."],
        {"args": [PROFILE, "Boca wins", "Snippet"], "kwargs": {"vocabulary": VOCAB}},
        {"args": ["", "T", ""], "kwargs": {"vocabulary": [], "overrides": OVERRIDES}},
    ]),
    "batch_scoring_prompt": cases(prompts.batch_scoring_prompt, [
        [PROFILE, ITEMS],
        {"args": [PROFILE, ITEMS], "kwargs": {"vocabulary": VOCAB, "overrides": OVERRIDES}},
    ]),
    "summarization_prompt": cases(prompts.summarization_prompt, [[ENGLISH], [SPANISH], [""]]),
    "summarization_with_title_prompt": cases(prompts.summarization_with_title_prompt,
                                             [[ENGLISH, "You won't believe this"], [SPANISH, "Increíble"]]),
    "aside_prompt": cases(prompts.aside_prompt, [[["Para one.", "Related: other story", "Sign up now"]], [[]]]),
    "transcript_summarization_prompt": cases(prompts.transcript_summarization_prompt, [[ENGLISH, "Video"]]),
    "profile_prompt": cases(prompts.profile_prompt, [
        [["Liked A", "Liked B"], ["Disliked C"]],
        {"args": [["A"], []], "kwargs": {"boosted": ["golang"], "hidden": ["gossip"], "evidence": "E1\nE2",
                                         "overrides": OVERRIDES}},
        [[], []],
    ]),
})

dump("helpers", {
    "kinds.normalize": cases(kinds.normalize, [["Match Report"], ["fixture"], [""], [None], ["weird"], [" LIVE "]]),
    "kinds.parse": cases(kinds.parse, [["fixture: list\nanalysis: deep"], ["bad line\nx:y"], [""]]),
    "topics.normalize": cases(topics.normalize, [
        [["Política", "Córdoba", "tecnologia software desarrollo", "santiago del estero", "a-b-c-d", "news", "EEUU"]],
        [["x" * 60, "--a--b--", "Ünïcödé", 2026, True, None, "f1", "ai", "Ai", "seven", "eight", "nine"]], [""], [[]],
        [["Boca Juniors", "Fórmula 1", "AI", "ai", "  "]], ["comma, separated, Tags"], [None], [["Copa América 2026", "x"]],
        [["machine-learning", "Machine Learning", "the-economy"]]]),
    "topics.apply_rules": cases(topics.apply_rules, [
        [0.6, ["boca-juniors"], {"boca-juniors": {"adjustment": 0.2, "muted": False}}],
        [0.6, ["gossip"], {"gossip": {"adjustment": 0.0, "muted": True}}],
        [0.95, ["a", "b"], {"a": {"adjustment": 0.1, "muted": False}, "b": {"adjustment": 0.1, "muted": False}}],
        [0.1, ["a"], {"a": {"adjustment": -0.3, "muted": False}}], [0.5, [], {}]]),
    "affinity.adjust": cases(affinity.adjust, [
        [0.4, ["boca-juniors"], {"boca-juniors": 0.9}], [0.4, ["x"], {}], [0.7, ["a", "b"], {"a": 0.2, "b": 0.8}],
        {"args": [0.4, ["x"], {}], "kwargs": {"kind": "fixture", "kind_affinity_map": {"fixture": 0.125}}},
        {"args": [0.4, ["b", "a", "c", "d"], {"a": 0.5, "b": 0.7, "c": 0.1, "d": 0.9}],
         "kwargs": {"kind": "transfer", "kind_affinity_map": {"transfer": 0.6}}},
        {"args": [0.4, ["d", "c", "b", "a"], {"a": 0.5, "b": 0.7, "c": 0.1, "d": 0.9}], "kwargs": {"kind": "x", "kind_affinity_map": {}}}]),
    "language.detect": cases(language.detect, [[ENGLISH], [SPANISH], ["ok"], [""], ["Boca gana"]]),
    "language.same_language": cases(language.same_language, [[SPANISH, ENGLISH], [SPANISH, SPANISH], ["x", ENGLISH]]),
    "content_filter.fingerprint": cases(content_filter.fingerprint, [["Hello  World!"], ["  Related stories "], [""]]),
    "content_filter.classify_lines": cases(content_filter.classify_lines, [[[
        "The match ended 2-1.", "Related", "Other story", "Advertisement", "Sign up for our newsletter",
        "Otras noticias", "More text."]], [["Plain paragraph only."]]]),
    "content_filter.spans_from_llm": cases(content_filter.spans_from_llm, [
        [{"asides": [{"index": 1, "type": "promo"}]}, ["A", "B", "C"]], [{"asides": "bad"}, ["A"]], [{}, ["A"]],
        [{"asides": [{"index": 0, "kind": "promo"}, {"index": "2", "kind": "related_links"}, {"index": 2.7, "kind": "bogus"},
                     {"index": 9}, {"index": None}, "row", {"index": 0, "kind": "older_news"}]}, ["Para  ONE", "two", "Three!"]]]),
    "content_filter.dump_spans": cases(content_filter.dump_spans, [[[("abc", "promo")]], [[]],
        [[("abc", "promo"), ("def", "older_news")]]]),
    "ollama_client._extract_json_object": cases(ollama_client._extract_json_object, [
        ['{"a": 1}'], ['Reasoning {"draft": 1} ... final: {"a": 2}'], ['```json\n{"a": {"b": [1,2]}}\n```'],
        ["no json here"], ['{"unclosed": 1'], ['{"s": "a } brace"} trailing']]),
    "ollama_client._validate_json": cases(ollama_client._validate_json, [
        ['{"score": 0.5}'], ['thinking {"x"} answer {"score": 0.7, "reason": "r"}'], ["[1,2]"], ["nope"]]),
    "pipeline.llm_bool": cases(pipeline.llm_bool, [[True], ["true"], ["False"], ["no"], ["0"], [0], [1], [None], [""]]),
    "pipeline._clean_title_from": cases(pipeline._clean_title_from, [
        [{"was_clickbait": True, "clean_title": "Boca beat River 2-1"}, "You won't believe what Boca did"],
        [{"was_clickbait": "false", "clean_title": "X"}, "Y"],
        [{"was_clickbait": True, "clean_title": "Same"}, "Same"],
        [{"was_clickbait": True, "clean_title": "x" * 300}, "Y"],
        [{"was_clickbait": True, "clean_title": "Boca beat River in the derby today"}, "Increíble lo que hizo Boca en el clásico de hoy"]]),
})
print("wrote", sorted(p.name for p in OUT.iterdir()))
