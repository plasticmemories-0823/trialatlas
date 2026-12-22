"""Replay a release test or check exact figures against a verified Knolo batch."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from .deck import DECK, compare, render
from .judgments import by_id, judge, score, verified


def execute(opts):
    if opts.command == "render":
        render(opts.out)
        return compare(opts.out)
    if opts.command == "check":
        return compare()
    if opts.command == "replay":
        case = DECK[opts.card]
        outcome = case.run()
        return {
            "file": case.file,
            "measurements": outcome.numbers,
            "quote": case.quote(outcome),
            "trace": outcome.trace,
        }

    manifest = verified(opts.pack, opts.evidence)
    if opts.command == "score":
        return score(manifest, opts.show)
    row = by_id(manifest["queries"]).get(opts.id)
    if row is None:
        raise ValueError("Query ID missing from verified evidence")
    return {
        "sha256": manifest["sha256"],
        "stateRoot": manifest["stateRoot"],
        "verified_queries": len(manifest["queries"]),
        **judge(row, opts.field, opts.equals),
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="command", required=True)
    sub.add_parser("check", help="Recompute the source of every card.")
    out = sub.add_parser("render", help="Write all cards to a fresh directory.")
    out.add_argument("--out", type=Path, required=True)
    run = sub.add_parser("replay", help="Print one measurement table and trace.")
    run.add_argument("card", choices=sorted(DECK))
    for name, help_text in (
        ("score", "Verify Knolo evidence, then score the development questions."),
        ("claim", "Check one exact numeric claim against a verified query."),
    ):
        review = sub.add_parser(name, help=help_text)
        review.add_argument("--pack", type=Path, required=True)
        review.add_argument("--evidence", type=Path, required=True)
        if name == "score":
            review.add_argument(
                "--show", help="Include the checks for one development query ID."
            )
        if name == "claim":
            review.add_argument(
                "--id", required=True, help="ID from the query manifest."
            )
            review.add_argument(
                "--field", required=True, help="A card.metric from replay."
            )
            review.add_argument("--equals", type=int, required=True)
    opts = ap.parse_args()
    try:
        result = execute(opts)
    except (ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired) as exc:
        ap.error(str(exc))
    print(json.dumps(result, indent=2, allow_nan=False))
    return int(bool(result.get("mismatches") or result.get("retrieval_failures")))


if __name__ == "__main__":
    sys.exit(main())
