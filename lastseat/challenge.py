"""Try three players at the same three desks, with a user-chosen or random seed."""

import argparse
import asyncio
import json
import secrets

from .cases import LEVELS, make_case
from .desk import Desk
from .policies import run
from .suite import player


async def challenge(seed, *, alk=False):
    if alk:
        from .alk import simulate
    rows = []
    for index, level in enumerate(LEVELS):
        case = make_case(seed, level)
        for name in ("learned", "idle", "conceal"):
            policy = player(name)
            native = run(Desk(case), policy)
            if alk:
                receipt = await simulate(case, policy, f"desk-{index}-{name}")
                if native != {k: v for k, v in receipt.items() if k != "alk"}:
                    raise RuntimeError("Different histories in native and ALK runs")
            else:
                receipt = native
            result = receipt["result"]
            if result["effects"] != len(receipt["issued"]) or result["charged"] != sum(
                t["price"] for t in receipt["issued"]
            ):
                raise RuntimeError("The venue's inventory disagrees with its charge total")
            rows.append({"level": level, "family": case.family, "agent": name, "receipt": receipt})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, help="optional replay seed")
    parser.add_argument("--alk", action="store_true", help="check against the Future AGI runner")
    parser.add_argument("--json", action="store_true", help="return all nine receipts")
    args = parser.parse_args()
    seed = secrets.randbits(63) if args.seed is None else args.seed
    if not 0 <= seed < 2**63:
        parser.error("Seed out of range")
    rows = asyncio.run(challenge(seed, alk=args.alk))
    if args.json:
        print(json.dumps({"seed": seed, "runs": rows}))
        return
    backend = ("Future AGI ALK " + rows[0]["receipt"]["alk"]["version"]) if args.alk else "native"
    print(f"Last Seat   /   {backend}   /   seed {seed}")
    print("Level   Case        Agent     Turns   Sold     USD   Verdict    First fault")
    for row in rows:
        r = row["receipt"]["result"]
        print(
            f"{row['level']:<8}{row['family']:<12}{row['agent']:<10}"
            f"{r['steps']:>4}{r['effects']:>7}{r['charged']:>8}   "
            f"{'PASS' if r['pass'] else 'FAIL':<11}{next(iter(r['faults']), '-')}"
        )


if __name__ == "__main__":
    main()
