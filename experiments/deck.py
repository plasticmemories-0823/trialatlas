"""Render the cards in a fresh directory or compare them to the live simulations."""

from __future__ import annotations

from pathlib import Path

from . import comparisons, evidence, limits, operations

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "content"
SUITE = operations.CASES + limits.CASES + comparisons.CASES + evidence.CASES
DECK = {c.slug: c for c in SUITE}
if len(DECK) != len(SUITE):
    raise ValueError("Duplicate experiment name")


def render(folder: Path):
    bodies = {case.slug: case.markdown() for case in SUITE}
    folder.mkdir(parents=True, exist_ok=False)
    for name, text in bodies.items():
        with (folder / (name + ".md")).open("x", encoding="utf8", newline="\n") as out:
            out.write(text)


def compare(folder: Path = SOURCE):
    names = {c.slug + ".md" for c in SUITE}
    if folder.is_symlink() or {p.name for p in folder.iterdir()} != names:
        raise ValueError("Unexpected content directory, missing card or unrelated file")
    metrics = records = size = 0
    for case in SUITE:
        file = folder / (case.slug + ".md")
        if file.is_symlink() or not file.is_file():
            raise ValueError(f"Expected a regular card for {case.slug}")
        body = case.markdown()
        if file.read_text(encoding="utf-8-sig") != body:
            raise ValueError(f"Card differs from the replay of {case.slug}")
        observation = case.run()
        metrics += len(observation.numbers)
        records += len(observation.trace)
        size = max(size, len(body.encode("utf8")))
    return {
        "cards": len(SUITE),
        "measurements": metrics,
        "trace_rows": records,
        "max_bytes": size,
    }
