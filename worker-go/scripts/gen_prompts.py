"""Generate worker-go/internal/prompts/templates_gen.go from app/prompts.py.

    .venv/bin/python worker-go/scripts/gen_prompts.py      (from the repo root)

The prompt text must be byte-identical to Python's, so it is not retyped: each function's returned
f-string becomes a Go raw string with its {expr} placeholders kept, and module string constants
become Go consts. Rerun after editing app/prompts.py; the golden tests catch any drift.
"""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
tree = ast.parse((ROOT / "app/prompts.py").read_text())
consts, templates = {}, {}
for node in tree.body:
    if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
        consts[node.targets[0].id] = node.value.value
    if isinstance(node, ast.FunctionDef):
        for sub in ast.walk(node):
            if isinstance(sub, ast.Return) and isinstance(sub.value, ast.JoinedStr):
                templates[node.name] = "".join(
                    v.value if isinstance(v, ast.Constant) else "{" + ast.unparse(v.value) + "}"
                    for v in sub.value.values)


def raw(s: str) -> str:
    assert "`" not in s, "a backtick would need a different Go literal"
    return "`" + s + "`"


lines = ["// Code generated from app/prompts.py by worker-go/scripts/gen_prompts.py. DO NOT EDIT.",
         "// Templates keep Python's f-string placeholders as {expr}; render.go fills them in one pass.",
         "", "package prompts", "", "const ("]
lines += [f"\t{''.join(w.capitalize() for w in k.lower().split('_'))} = {raw(v)}" for k, v in consts.items()]
lines += [")", "", "var templates = map[string]string{"]
lines += [f'\t"{k}": {raw(v)},' for k, v in templates.items()]
lines += ["}"]
(ROOT / "worker-go/internal/prompts/templates_gen.go").write_text("\n".join(lines) + "\n")
