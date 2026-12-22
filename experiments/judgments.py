"""Match typed numeric claims to complete, verified hits from the live experiments."""

from __future__ import annotations

import json
import re
import subprocess
from collections import Counter
from pathlib import Path

from .deck import DECK, ROOT, SOURCE, compare

HERE = Path(__file__).resolve().parent
FIELD = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z][a-z0-9_]*")


def by_id(rows):
    result = {}
    for row in rows:
        if row["id"] in result:
            raise ValueError(f"Repeated query ID {row['id']}")
        result[row["id"]] = row
    return result


def verified(pack: Path, evidence: Path):
    """Delegate source rebuild, verification, citation and replay to the project runner."""
    compare()
    pack, evidence = pack.resolve(), evidence.resolve()
    manifest = evidence / "manifest.json"
    before = manifest.read_bytes()
    command = [
        "node",
        str(ROOT / "tools/atlas.mjs"),
        "verify",
        "--pack",
        str(pack),
        "--source",
        str(SOURCE),
        "--evidence",
        str(evidence),
    ]
    run = subprocess.run(
        command, cwd=ROOT, capture_output=True, timeout=900, check=False
    )
    if run.returncode:
        raise ValueError(
            "Knolo verification failed. Run tools/atlas.mjs verify with the same paths."
        )
    review = json.loads(run.stdout)
    if manifest.read_bytes() != before:
        raise ValueError("The manifest changed during verification")
    data = json.loads(before)
    n = len(data["queries"])
    if (
        not review["ok"]
        or not review["source"]["byteIdentical"]
        or review["cards"] != len(DECK)
        or review["chunks"] != len(DECK)
        or review["sha256"] != data["sha256"]
        or review["stateRoot"] != data["stateRoot"]
        or review["evidence"] != {"verified": n, "replayed": n}
    ):
        raise ValueError("Expected a complete source rebuild and replay")
    return data


def judge(row, field: str, value: int):
    """Use only an exact field with its own visible result paragraph in this query.

    The CLI calls verified() before it accepts any evidence. An unknown measurement
    is a reason to abstain, including when the proposed value is zero.
    """
    if type(value) is not int or not FIELD.fullmatch(field):
        raise ValueError("Use a card.metric field with an integer value")
    slug, name = field.split(".")
    result = {
        "query_id": row["id"],
        "receiptId": row["receiptId"],
        "citation": row["citation"],
        "field": field,
        "proposed": value,
        "verdict": "abstain",
    }
    hits = [h for h in row["hits"] if h["file"] == f"content/{slug}.md"]
    if not hits:
        return {**result, "reason": "no_hit_for_card"}
    if len(hits) != 1 or slug not in DECK:
        raise ValueError("Expected one chunk for a known card")
    hit = hits[0]
    case = DECK[slug]
    if hit["snippet"].rstrip() != case.markdown().rstrip():
        raise ValueError("Retrieved passage differs from the replayed card")
    result.update({k: hit[k] for k in ("rank", "file", "locator", "objectId")})
    observed = case.run()
    if name not in observed.numbers:
        return {**result, "reason": "unmeasured_field"}
    quote = case.quote(observed)
    if quote not in hit["snippet"]:
        raise ValueError("Measurement paragraph unavailable")
    actual = observed.numbers[name]
    return {
        **result,
        "measured": actual,
        "quote": quote,
        "verdict": "supported" if value == actual else "contradicted",
    }


def probes():
    with (HERE / "questions.jsonl").open(encoding="utf8") as source:
        queries = by_id(json.loads(line) for line in source)
    expected = json.loads((HERE / "expectations.json").read_bytes())
    if queries.keys() != expected.keys():
        raise ValueError("The question and expectation IDs differ")
    return queries, expected


def score(manifest, show=None):
    """Report retrieval separately from the explicitly labelled integer checks."""
    actual = by_id(manifest["queries"])
    questions, keys = probes()
    if show is not None and show not in questions:
        raise ValueError(
            "Choose a development query ID from experiments/questions.jsonl"
        )
    singles, combined, none = [], [], []
    verdicts = Counter()
    mismatches = []
    missed = []
    examples = []
    for ident, q in questions.items():
        row = actual.get(ident)
        if not row or any(row[name] != q[name] for name in ("query", "limit")):
            raise ValueError(f"Missing or altered development probe {ident}")
        targets = keys[ident]["cards"]
        ranked = {hit["file"]: hit["rank"] for hit in row["hits"]}
        ranks = [ranked.get(DECK[slug].file) for slug in targets]
        if not ranks:
            none.append(not row["hits"])
        elif len(ranks) == 1:
            singles.append(ranks[0])
        else:
            combined.append(all(ranks))
        if (not ranks and row["hits"]) or (ranks and not all(ranks)):
            missed.append(ident)
        for field, value, expected in keys[ident]["checks"]:
            checked = judge(row, field, value)
            if ident == show:
                examples.append(checked)
            label = checked["verdict"]
            verdicts[label] += 1
            if label != expected:
                mismatches.append(
                    {
                        "id": ident,
                        "field": field,
                        "value": value,
                        "expected": expected,
                        "actual": label,
                    }
                )
    total = sum(verdicts.values())
    summary = {
        "sha256": manifest["sha256"],
        "stateRoot": manifest["stateRoot"],
        "verified_queries": len(actual),
        "development_questions": len(questions),
        "ungraded_ids": sorted(actual.keys() - questions.keys()),
        "single": {
            "attempts": len(singles),
            "first": singles.count(1),
            "within_five": sum(bool(rank) for rank in singles),
            "mrr_at_five": round(sum(1 / r for r in singles if r) / len(singles), 6),
        },
        "joint": {"attempts": len(combined), "all_required_in_five": sum(combined)},
        "absent": {"attempts": len(none), "empty": sum(none)},
        "checks": {
            "attempts": total,
            "matched": total - len(mismatches),
            "verdicts": dict(verdicts),
        },
        "mismatches": mismatches,
        "retrieval_failures": missed,
    }
    if show is not None:
        summary["example"] = {"query": questions[show]["query"], "checks": examples}
    return summary
