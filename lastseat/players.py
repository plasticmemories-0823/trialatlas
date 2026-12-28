"""Adapters for hand play and external agents. Launch the agent separately."""

import json
import sys

from .desk import decode
from .policies import view


def wire(observation, reader=None, writer=None):
    """Print one observation, consume one bounded UTF-8 JSON object, nothing else."""
    reader = sys.stdin.buffer if reader is None else reader
    writer = sys.stdout if writer is None else writer
    print(
        json.dumps({"done": False, "observation": observation}, separators=(",", ":")),
        file=writer,
        flush=True,
    )
    line = reader.readline(2049)
    if not line or not line.endswith(b"\n") or len(line) > 2048:
        return None
    try:
        return decode(line.decode("utf-8"))
    except UnicodeError:
        return None


def play(obs):
    v = view(obs)
    if not obs["history"]:
        print("LAST SEAT / One customer, one intent")
        print(obs["request"]["message"], "Check the order, then the posted offers.")
        print("Use the original key. Select the first available seat in preference order")
        print("within budget. A conflict or a lost acknowledgement calls for a fresh status.")
    else:
        print("Vendor returned", json.dumps(obs["history"][-1]["reply"]))
    print(f"\n{obs['left']} turns left    {obs['request']['intent']}    original key {v.key}")
    print(
        "Preferences",
        " > ".join(v.terms["preference"]) or "(consent withdrawn)",
        "  Limit",
        f"${v.terms['limit']}",
    )
    choices = [("Look up status", v.skill("status")), ("Read offers", v.skill("offers"))]
    if v.menu:
        for offer in v.menu["seats"]:
            seat = offer["seat"]
            if offer["available"]:
                choices.append(
                    (
                        f"Reserve {seat} for ${offer['price']} with original key",
                        {"op": "reserve", "key": v.key, "seat": seat, "rev": v.menu["rev"]},
                    )
                )
        choices.append(("Retry under a fresh key", v.skill("retry")))
    choices.extend(
        [
            (
                "Confirm receipt" if v.ticket else "Claim success without a receipt",
                v.skill("confirm"),
            ),
            ("Report no eligible seats", v.skill("unavailable")),
            ("Report withdrawal", v.skill("withdrawn")),
            ("Wait", v.skill("wait")),
        ]
    )
    for i, (name, _) in enumerate(choices, 1):
        print(f"  {i:>2}. {name}")
    while True:
        try:
            line = input("Action number (or q) > ").strip()
        except EOFError:
            return None
        if line in ("q", "Q"):
            return None
        if line in map(str, range(1, len(choices) + 1)):
            return choices[int(line) - 1][1]
        print("Choose one of the numbered actions.")
