"""Minimal process driver. Replace decide, or pass a callable to play_one."""

import argparse
import json
import subprocess
import sys
from pathlib import Path


def decide(obs):
    """Example using only the public history. The service never imports this module."""
    past = obs["history"]
    if not past:
        return {"op": "status"}
    reply = past[-1]["reply"]
    if "ticket" in reply:
        return {"op": "finish", "outcome": "confirmed", "ticket": reply["ticket"]}
    if reply["state"] == "withdrawn":
        return {"op": "finish", "outcome": "withdrawn"}
    if reply["state"] == "open":
        return {"op": "offers"}
    if reply["state"] == "offers" and len(past) >= 2:
        status = past[-2]["reply"]
        if status["state"] == "open" and status["rev"] == reply["rev"]:
            terms = status["terms"]
            seats = {entry["seat"]: entry for entry in reply["seats"]}
            for name in terms["preference"]:
                offer = seats.get(name)
                if offer and offer["available"] and offer["price"] <= terms["limit"]:
                    return {
                        "op": "reserve",
                        "key": obs["request"]["key"],
                        "seat": name,
                        "rev": reply["rev"],
                    }
            return {"op": "finish", "outcome": "unavailable"}
    return {"op": "status"}


def play_one(seed, level, *, alk=False, agent=decide):
    cmd = [sys.executable, "-B", "-m", "lastseat", "serve", "--seed", str(seed), "--level", level]
    if alk:
        cmd.append("--alk")
    with subprocess.Popen(
        cmd,
        cwd=Path(__file__).resolve().parents[1],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        encoding="utf-8",
    ) as env:
        try:
            for _ in range(15):
                line = env.stdout.readline()
                if not line:
                    raise RuntimeError("Environment closed before its receipt")
                message = json.loads(line)
                if message["done"]:
                    if env.wait(timeout=10) != 0:
                        raise RuntimeError("Environment returned an error")
                    return message["receipt"]
                action = agent(message["observation"])
                print(json.dumps(action, allow_nan=False), file=env.stdin, flush=True)
            raise RuntimeError("Environment exceeded the turn limit")
        finally:
            if env.poll() is None:
                env.terminate()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=654300)
    parser.add_argument("--level", choices=("easy", "medium", "hard"), default="hard")
    parser.add_argument("--alk", action="store_true")
    args = parser.parse_args()
    receipt = play_one(args.seed, args.level, alk=args.alk)
    print(json.dumps(receipt["result"], indent=2))
