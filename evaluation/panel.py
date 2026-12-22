"""Build and assess the fixed paraphrase panel with the local receipt workflow.

Use Python 3.10+ from the repository root. The second request can suggest
a location, but only its own retrieval is attested to by that receipt.
"""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROUTER = ROOT / "tools" / "route.mjs"
COMMAND = ROOT / "tools" / "atlas.mjs"


def read_jsonl(path):
    return [
        json.loads(x) for x in path.read_text(encoding="utf8").splitlines() if x.strip()
    ]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def plans(panel):
    # The route planner sees no labels or other test metadata.
    inp = "".join(
        json.dumps({k: row[k] for k in ("id", "query", "limit")}) + "\n"
        for row in panel
    )
    raw = subprocess.run(
        ["node", ROUTER, "plan"],
        cwd=ROOT,
        input=inp,
        encoding="utf8",
        capture_output=True,
        check=True,
        timeout=35,
    )
    outs = [json.loads(s) for s in raw.stdout.splitlines()]
    if [a["primary"]["id"] for a in outs] != [p["id"] for p in panel]:
        raise ValueError("wrong request order")
    return outs


def questions(plan):
    return [r for entry in plan for r in (entry["primary"], entry["extra"]) if r]


def result(panel, plan, manifest):
    raw = manifest["queries"]
    expected = questions(plan)
    if len(raw) != len(expected) or len({r["id"] for r in raw}) != len(raw):
        raise ValueError("duplicate or missing requests")
    by_id = {r["id"]: r for r in raw}
    for inp, verified in zip(expected, raw, strict=True):
        if any(inp[k] != verified[k] for k in ("id", "query", "limit")):
            raise ValueError("manifest query mismatch")
    seen = []
    for row, record in zip(panel, plan, strict=True):
        card = row["expected"]
        p = record["primary"]
        added = record["extra"]
        if row["id"] != p["id"]:
            raise ValueError("row order")
        hits = by_id[p["id"]]["hits"]
        extra = by_id[added["id"]]["hits"] if added else []

        def rank(stream, card=card):
            return next(
                (q["rank"] for q in stream if q["file"] == f"content/{card}.md"), None
            )

        seen.append(
            {
                "id": row["id"],
                "expected": card,
                "native_rank": rank(hits),
                "native_hits": len(hits),
                "second_query": added["query"] if added else None,
                "second_rank": rank(extra),
                "second_hits": len(extra),
            }
        )
    pos = [s for s in seen if s["expected"]]
    neg = [s for s in seen if not s["expected"]]
    return {
        "positive": len(pos),
        "negative": len(neg),
        "native_first": sum(r["native_rank"] == 1 for r in pos),
        "native_within_five": sum(r["native_rank"] is not None for r in pos),
        "returned_in_either_list": sum(
            r["native_rank"] is not None or r["second_rank"] is not None for r in pos
        ),
        "additional_requests": len(raw) - len(panel),
        "negative_empty": sum(r["native_hits"] + r["second_hits"] == 0 for r in neg),
        "new_misses": sum(
            r["native_rank"] is None and r["second_rank"] is None for r in pos
        ),
        "rows": seen,
    }


def run(folder, build):
    panels = [ROOT / "evaluation" / f for f in ("paraphrases.jsonl", "unseen.jsonl")]
    datasets = [read_jsonl(f) for f in panels]
    files = [p.stem for p in (ROOT / "content").glob("*.md")]
    for panel in datasets:
        if (
            sorted(d["expected"] for d in panel if d["expected"]) != sorted(files)
            or len(panel) != len(files) + 2
            or any(q["limit"] != 5 for q in panel)
        ):
            raise ValueError("panel must have one positive per card and two negatives")
    compiled = [plans(d) for d in datasets]
    requests = [q for plan in compiled for q in questions(plan)]
    if build:
        inp = "".join(json.dumps(q, ensure_ascii=False) + "\n" for q in requests)
        # No unredacted MCP stream on disk.
        subprocess.run(
            ["node", COMMAND, "batch", "--pack", "pack", "--out", folder],
            cwd=ROOT,
            input=inp,
            stdout=subprocess.DEVNULL,
            encoding="utf8",
            check=True,
            timeout=1200,
        )
    check = subprocess.run(
        [
            "node",
            COMMAND,
            "verify",
            "--source",
            "content",
            "--pack",
            "pack",
            "--evidence",
            folder,
        ],
        cwd=ROOT,
        capture_output=True,
        encoding="utf8",
        check=True,
        timeout=1200,
    )
    validated = json.loads(check.stdout)
    if not validated["ok"] or validated["evidence"] != {
        "verified": len(requests),
        "replayed": len(requests),
    }:
        raise ValueError("incomplete replay")
    records = json.loads((folder / "manifest.json").read_bytes())["queries"]
    if len(records) != len(requests):
        raise ValueError("size mismatch")
    offset = 0
    report = {
        "pin": validated["sha256"],
        "verified_replayed": len(records),
        "digests": {
            f.name: sha(f) for f in (*panels, ROUTER, ROOT / "evaluation/concepts.json")
        },
    }
    for path, panel, plan in zip(panels, datasets, compiled, strict=True):
        n = len(questions(plan))
        report[path.stem] = result(
            panel, plan, {"queries": records[offset : offset + n]}
        )
        offset += n
    print(json.dumps(report, indent=2, ensure_ascii=True))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--build", action="store_true")
    args = p.parse_args()
    run(args.folder.resolve(), args.build)
