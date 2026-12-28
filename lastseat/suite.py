"""One paired evaluation on the same cases, with or without Future AGI."""

import hashlib
import json
from collections import Counter
from pathlib import Path

from .cases import FAMILIES, make_case
from .desk import Desk
from .learn import HOLDOUT, policy
from .policies import BASELINES, run

HERE = Path(__file__).resolve().parent
MODEL = HERE / "policy.json"
NAMES = (*BASELINES, "learned")
START = 76000
COUNT = 6


def encoded(value):
    return (json.dumps(value, sort_keys=True, indent=2, ensure_ascii=False) + "\n").encode()


def digest(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def player(name):
    if name in BASELINES:
        return BASELINES[name]
    if name != "learned":
        raise ValueError("Unknown player")
    return policy(json.loads(MODEL.read_bytes())["q"])


def all_cases(start, count):
    for seed in range(start, start + count):
        for level, families in FAMILIES.items():
            for family in families:
                yield seed, make_case(seed, level, family)


async def evaluate(start=START, count=COUNT, alk=False, visit=None):
    if type(count) is not int or count < 1 or not 0 <= start < start + count <= 2**63:
        raise ValueError("Invalid case range")
    if alk:
        from .alk import SDK, simulate
    players = {name: player(name) for name in NAMES}
    stats = {name: Counter() for name in players}
    families = {name: Counter() for name in players}
    records = []
    for seed, case in all_cases(start, count):
        for name, act in players.items():
            tag = f"{seed}-{case.level}-{case.family}-{name}"
            native = run(Desk(case), act)
            result = native["result"]
            hits = stats[name]
            if alk:
                receipt = await simulate(case, act, "last-seat-" + tag)
                if {k: v for k, v in receipt.items() if k != "alk"} != native:
                    raise RuntimeError("Native replay and ALK diverged at " + tag)
                hits["claim_matches"] += int(receipt["alk"]["claim_match"])
                passed = int(receipt["alk"]["pass"])
            else:
                receipt = native
                passed = result["reward"]
            rows = families[name]
            rows[case.family] += passed
            hits["passed"] += passed
            hits["total"] += 1
            hits["steps"] += result["steps"]
            hits["duplicate_sales"] += int(result["effects"] > 1)
            hits["unseen_pairs"] += int(case.family in HOLDOUT)
            hits["unseen_passes"] += passed * int(case.family in HOLDOUT)
            records.append([tag, digest(native)])
            if visit:
                visit(seed, case, name, receipt)
    return {
        "first_seed": start,
        "seeds_per_family": count,
        "runner": "Future AGI Agent Learning Kit" if alk else "native",
        "sdk": SDK if alk else None,
        "runs": len(records),
        "trace_digest": digest(records),
        "policy_sha256": hashlib.sha256(MODEL.read_bytes()).hexdigest(),
        "totals": {name: dict(v) for name, v in stats.items()},
        "successes_by_family": {name: dict(v) for name, v in families.items()},
        "held_out_combinations": list(HOLDOUT),
    }
