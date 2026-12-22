"""Build or check the offline exhibit against the live card and receipt replays."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .deck import DECK
from .judgments import score, verified
from .operations import reservation_steps

PAGE = Path(__file__).with_name("desk.html")
OPEN = '<script type="application/json" id="atlas-data">'
END = "</script>"
POLICIES = ("separate", "atomic", "fresh")


def runs():
    example = DECK["booking-retry"].run()
    rows = {}
    for trial in example.trace:
        order = trial["order"]
        rows[order] = {}
        for policy in POLICIES:
            steps = list(reservation_steps(order, policy))
            if steps[-1]["held"] != trial[policy]:
                raise ValueError("Step count disagrees with the measured ledger")
            rows[order][policy] = steps
    for policy in POLICIES:
        duplicates = sum(row[policy][-1]["held"] > 1 for row in rows.values())
        if duplicates != example.numbers[policy + "_duplicates"]:
            raise ValueError("Duplicate count disagrees with the published card")
    return rows


def library():
    return [
        {
            "slug": card.slug,
            "title": card.title,
            "setup": card.setup,
            "result": card.quote(card.run()),
            "boundary": card.boundary,
            "measurements": card.run().numbers,
        }
        for card in DECK.values()
    ]


def snapshot(manifest):
    """Store only reproducible public fields. Receipt IDs vary with each batch."""
    evaluation = score(manifest, "retry")
    if evaluation["mismatches"] or evaluation["retrieval_failures"]:
        raise ValueError("Resolve the development checks before generating the exhibit")
    checks = evaluation["example"]["checks"]
    if len({row["receiptId"] for row in checks}) != 1:
        raise ValueError("Expected all three checks against a single receipt")
    if [row["verdict"] for row in checks] != ["supported", "contradicted", "abstain"]:
        raise ValueError("Expected the three release examples")
    return {
        "runs": runs(),
        "library": library(),
        "image": {"sha256": manifest["sha256"], "stateRoot": manifest["stateRoot"]},
        "example": {
            "query": evaluation["example"]["query"],
            "file": checks[0]["file"],
            "locator": checks[0]["locator"],
            "objectId": checks[0]["objectId"],
            "quote": checks[0]["quote"],
            "checks": [
                {
                    k: row[k]
                    for k in ("field", "proposed", "verdict", "measured", "reason")
                    if k in row
                }
                for row in checks
            ],
        },
    }


def embed(markup, payload):
    if markup.count(OPEN) != 1 or END not in markup.split(OPEN, 1)[1]:
        raise ValueError("Missing or ambiguous exhibit data block")
    prefix, body = markup.split(OPEN, 1)
    _, suffix = body.split(END, 1)
    encoded = json.dumps(payload, ensure_ascii=True, separators=(",", ":")).replace(
        "<", r"\u003c"
    )
    return prefix + OPEN + "\n" + encoded + "\n" + END + suffix


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--pack", type=Path, required=True)
    ap.add_argument("--evidence", type=Path, required=True)
    ap.add_argument(
        "--out",
        type=Path,
        help="Write a fresh copy. Without this option, check the existing page.",
    )
    args = ap.parse_args()
    original = PAGE.read_text(encoding="utf8")
    expected = embed(original, snapshot(verified(args.pack, args.evidence)))
    if args.out:
        with args.out.open("x", encoding="utf8", newline="\n") as output:
            output.write(expected)
        print("Saved the exhibit with replayed measurements.")
    elif expected != original:
        ap.error("The embedded exhibit data differ from the replay.")
    else:
        print("Exhibit data match the cards, booking timelines and verified example.")


if __name__ == "__main__":
    main()
