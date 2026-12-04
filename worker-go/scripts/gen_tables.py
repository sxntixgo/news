"""Generate Go tables (aliases, seed vocabulary, concept words, stopwords) from the Python modules.

    .venv/bin/python worker-go/scripts/gen_tables.py      (from the repo root)

Tables are data, not logic: copying them by hand is how a port drifts. Rerun after editing them.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from app import topics  # noqa: E402


def golist(xs):
    return "[]string{" + ", ".join(json.dumps(x, ensure_ascii=False) for x in xs) + "}"


aliases = ", ".join(f"{json.dumps(k)}: {json.dumps(v or '')}" for k, v in topics.ALIASES.items())
src = f"""// Code generated from app/topics.py by worker-go/scripts/gen_tables.py. DO NOT EDIT.

package topics

// aliases is ALIASES; "" stands for Python's None (a contentless label, dropped).
var aliases = map[string]string{{{aliases}}}

// SeedVocabulary is SEED_VOCABULARY, in order.
var SeedVocabulary = {golist(topics.SEED_VOCABULARY)}

// conceptWords is CONCEPT_WORDS.
var conceptWords = setOf({golist(sorted(topics.CONCEPT_WORDS))})

const (
	maxTopics   = {topics.MAX_TOPICS}
	maxSlugWords = {topics.MAX_SLUG_WORDS}
)
"""
(ROOT / "worker-go/internal/topics/tables_gen.go").write_text(src)
