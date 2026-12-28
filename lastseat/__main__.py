"""Run with python -m lastseat from the repository root."""

import argparse
import asyncio
import json
import sys

from .cases import FAMILIES, LEVELS, make_case
from .desk import Desk
from .learn import train
from .players import play, wire
from .policies import run
from .suite import COUNT, MODEL, NAMES, START, encoded, evaluate, player


def options(argv):
    parser = argparse.ArgumentParser(description="Recover a timed-out box-office order.")
    commands = parser.add_subparsers(dest="mode", required=True)
    for name, help_text in (
        ("run", "run one agent"),
        ("play", "play one episode"),
        ("serve", "connect an external agent with JSON lines"),
        ("bench", f"compare {len(NAMES)} policies on identical cases"),
    ):
        cmd = commands.add_parser(name, help=help_text)
        cmd.add_argument("--seed", type=int, default=START if name == "bench" else 408)
        cmd.add_argument(
            "--alk", action="store_true", help="use Future AGI tool execution and evaluation"
        )
        if name == "bench":
            cmd.add_argument("--count", type=int, default=COUNT, help="seeds per family")
        else:
            cmd.add_argument("--level", choices=LEVELS, default="hard")
            cmd.add_argument("--family", help="replay a named fault family at this level")
        if name == "run":
            cmd.add_argument("--agent", choices=NAMES, default="learned")
            cmd.add_argument("--ledger", action="store_true", help="write only retry-inspector JSONL")
    cmd = commands.add_parser("train", help="relearn and compare with the released Q table")
    cmd.add_argument("--json", action="store_true", help="print the retrained table")
    args = parser.parse_args(argv)
    if hasattr(args, "seed") and not 0 <= args.seed < 2**63:
        parser.error("Seed out of range")
    if args.mode == "bench" and not (1 <= args.count <= 2**63 - args.seed):
        parser.error("Invalid number of seeds")
    if getattr(args, "family", None) is not None and args.family not in FAMILIES[args.level]:
        parser.error("Families for this level: " + ", ".join(FAMILIES[args.level]))
    return args


def main(argv=None):
    args = options(argv)
    if args.mode == "train":
        model = train()
        same = encoded(model) == MODEL.read_bytes()
        print(json.dumps(model if args.json else {"matches": same, "episodes": model["episodes"]}))
        return int(not same)
    if args.mode == "bench":
        result = asyncio.run(evaluate(args.seed, args.count, args.alk))
        print(json.dumps(result, sort_keys=True, indent=2))
        return 0
    case = make_case(args.seed, args.level, args.family)
    driver = {"play": play, "serve": wire}.get(args.mode)
    if driver is None:
        driver = player(args.agent)
    if args.alk:
        from .alk import simulate

        receipt = asyncio.run(simulate(case, driver, "single-episode"))
    else:
        receipt = run(Desk(case), driver)
    if args.mode == "serve":
        print(json.dumps({"done": True, "receipt": receipt}), flush=True)
    elif args.mode == "play":
        print("PASS" if receipt["result"]["pass"] else "FAIL")
        print(json.dumps(receipt["result"], indent=2))
    elif args.ledger:
        for event in receipt["ledger"]:
            print(json.dumps(event))
    else:
        print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
