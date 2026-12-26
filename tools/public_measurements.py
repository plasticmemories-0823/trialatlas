"""Replay only built-in TrialAtlas experiments, without evaluating caller text."""

import json
import sys
from pathlib import Path


def measure(case):
    run = case.run()
    paragraph = case.quote(run)
    body = case.markdown()
    if not run.trace or paragraph != body.split("\n\n")[2]:
        raise ValueError("Inconsistent experiment")
    return {
        "id": case.slug,
        "title": case.title,
        "numbers": run.numbers,
        "quote": paragraph,
        "boundary": case.boundary,
        "markdown": body,
    }


def main(args):
    if not (sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode):
        raise ValueError("An isolated Python interpreter is required")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from experiments.deck import DECK

    if not args:
        result = [measure(case) for case in DECK.values()]
    elif len(args) == 1 and args[0] in DECK:
        result = [measure(DECK[args[0]])]
    else:
        raise ValueError("Unknown experiment")
    print(json.dumps(result, allow_nan=False, ensure_ascii=True))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception:
        raise SystemExit("Could not replay the public experiment.") from None
