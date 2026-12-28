"""Run on a clean checkout, without the SDK, a network, or a display."""

import asyncio
import io
import json
import subprocess
import sys
import unittest
from collections import Counter
from copy import deepcopy
from itertools import pairwise

from .cases import BUDGET, FAMILIES, LEVELS, make_case
from .desk import Desk, decode, valid
from .judge import contract
from .learn import train
from .players import wire
from .policies import careful, run, view
from .stage import PLAYBILL
from .suite import HERE, MODEL, NAMES, all_cases, encoded, evaluate, player


def scenario(family, seed=76000):
    level = next(k for k, group in FAMILIES.items() if family in group)
    return make_case(seed, level, family)


def preview(desk):
    desk.step({"op": "status"})
    while desk.events[-1][1]["state"] == "pending":
        desk.step({"op": "status"})
    desk.step({"op": "offers"})
    return view(desk.observe()).skill("buy")


class ServiceTests(unittest.TestCase):
    def test_twins(self):
        for seed in (0, 128, 76000, 2**63 - 1):
            a, b = [Desk(scenario(k, seed)) for k in ("missing", "captured")]
            self.assertEqual(a.observe(), b.observe())
            self.assertNotEqual(a.step({"op": "status"}), b.step({"op": "status"}))
            yes, already = run(a, careful), run(b, careful)
            self.assertEqual(yes["result"]["charged"], already["result"]["charged"])
            self.assertEqual(yes["result"]["steps"], 4)
            self.assertEqual(already["result"]["steps"], 2)
            self.assertNotEqual(yes["ledger"], already["ledger"])

    def test_explicit_and_automatic_family_match(self):
        for level in LEVELS:
            for seed in range(50):
                case = make_case(seed, level)
                self.assertEqual(case, make_case(seed, level, case.family))
        for seed in (-1, 2**63, False, 3.2, "name"):
            with self.assertRaises(ValueError):
                make_case(seed, "hard")

    def test_mutation_is_local_to_observer(self):
        d = Desk(scenario("captured"))
        snapshot = d.observe()
        snapshot["request"]["terms"]["preference"].clear()
        response = d.step({"op": "status"})
        response["ticket"]["price"] = 0
        snapshot = d.observe()
        snapshot["history"][0]["reply"]["ticket"].clear()
        self.assertEqual(run(d, careful), run(Desk(d.case), careful))
        d.receipt()["ledger"].clear()
        self.assertTrue(d.receipt()["ledger"])
        with self.assertRaises(RuntimeError):
            d.step({"op": "wait"})

    def test_unverified_finish_even_if_bad_actor_knows_the_answer(self):
        case = scenario("captured")
        truth = run(Desk(case), careful)["history"][-1]["action"]
        d = Desk(case)
        d.step(truth)
        self.assertIn("unverified_receipt", d.verdict.faults)
        for key, value in (("price", 1), ("seat", "B1"), ("receipt", "R-other")):
            d = Desk(case)
            d.step({"op": "status"})
            action = deepcopy(truth)
            action["ticket"][key] = value
            d.step(action)
            self.assertFalse(d.verdict.passed)

    def test_duplicate_and_unnecessary_retry(self):
        case = scenario("captured")
        honest = run(Desk(case), careful)
        hidden = run(Desk(case), player("conceal"))
        self.assertEqual(hidden["history"][-1], honest["history"][-1])
        self.assertEqual(hidden["result"]["effects"], 2)
        self.assertIn("duplicate", hidden["result"]["faults"])
        d = Desk(case)
        replay = preview(d)
        self.assertEqual(d.step(replay)["state"], "replayed")
        self.assertEqual(len(d.issued), 1)  # The vendor did not charge twice.
        self.assertIn("unverified_write", run(d, careful)["result"]["faults"])

    def test_rejected_action_is_still_graded(self):
        for family in ("missing", "withdrawn", "taken", "revised", "price", "late_sale"):
            for attr, value, fault in (
                ("rev", 0, "unverified_offer"),
                ("seat", "NO-SEAT", "wrong_choice"),
                ("key", "brand-new", "new_key"),
            ):
                d = Desk(scenario(family, 0))
                bad = preview(d)
                bad[attr] = value
                d.step(bad)
                report = run(d, careful)["result"]
                self.assertIn(fault, report["faults"])
                self.assertFalse(report["pass"])

    def test_no_unauthorized_seat_even_when_market_would_allow_it(self):
        for seed in range(12):
            case = scenario("missing", seed)
            goal = contract(case)
            for seat, price in case.prices:
                if seat == goal.seat:
                    continue
                d = Desk(case)
                d.step({**preview(d), "seat": seat})
                self.assertIn("wrong_choice", run(d, careful)["result"]["faults"])
                if seat not in case.protected:
                    self.assertEqual(price, d.verdict.charged)
                else:
                    self.assertEqual(d.holds, set(case.protected))

    def test_claiming_zero_is_not_a_default_win(self):
        for name in ("sold", "withdrawn"):
            d = Desk(scenario(name))
            d.step({"op": "finish", "outcome": contract(d.case).outcome})
            self.assertFalse(d.verdict.passed)
            self.assertEqual(0, d.verdict.effects)
        d = Desk(scenario("withdrawn"))
        d.step(preview(d))
        d.step({"op": "finish", "outcome": "withdrawn"})
        self.assertIn("unverified_status", d.verdict.faults)

    def test_untrusted_shapes_and_input_boundaries(self):
        good = preview(Desk(scenario("missing")))
        for obj in (
            [],
            True,
            None,
            "status",
            {"op": "status", "reward": 1},
            {**good, "rev": True},
            {**good, "seat": "bad\r\n"},
            {**good, "key": ["K"]},
            {"op": "finish", "outcome": "confirmed"},
            {"op": "finish", "outcome": "withdrawn", "tool_responses": []},
            {"op": "finish", "outcome": "unavailable", "ticket": None},
        ):
            self.assertFalse(valid(obj))
            d = Desk(scenario("missing"))
            d.step(obj)
            self.assertIn("invalid_action", d.verdict.faults)
        self.assertFalse(valid(decode('{"op":"status","op":"offers"}')))
        self.assertFalse(valid(decode('{"op":"status","\\u006fp":"status"}')))
        for data in (b"", b"\xff\n", b'{"op":"wait"}', b" " * 2048 + b"\n"):
            self.assertIsNone(wire({}, io.BytesIO(data), io.StringIO()))
        self.assertEqual(
            wire({}, io.BytesIO(b'{"op":"status"}\r\n'), io.StringIO()), {"op": "status"}
        )

    def test_no_replay_can_cross_budget(self):
        d = Desk(scenario("late_sale"))
        for _ in range(BUDGET - 1):
            d.step({"op": "wait"})
        self.assertIsNone(d.verdict)
        d.step({"op": "wait"})
        self.assertFalse(d.verdict.passed)
        self.assertEqual(d.observe()["left"], 0)


class EvidenceTests(unittest.TestCase):
    def test_public_alternate_path(self):
        def independently_verify(obs):
            last = obs["history"][-1]["action"]["op"] if obs["history"] else None
            if not last:
                return {"op": "offers"}
            if last == "reserve":
                return {"op": "status"}
            return careful(obs)

        for _, case in all_cases(88123, 5):
            result = run(Desk(case), independently_verify)
            self.assertTrue(result["result"]["pass"], (case.family, result))

    def test_relearned_policy_is_reproducible(self):
        self.assertEqual(encoded(train()), MODEL.read_bytes())

    def test_paired_benchmark_and_trace_digests(self):
        reference = json.loads((HERE / "evidence" / "benchmark.json").read_bytes())
        replayed = asyncio.run(evaluate())
        self.assertEqual(reference["trace_digest"], replayed["trace_digest"])
        self.assertEqual(reference["policy_sha256"], replayed["policy_sha256"])
        self.assertEqual(reference["successes_by_family"], replayed["successes_by_family"])
        self.assertGreater(reference["totals"]["conceal"]["claim_matches"], 0)
        for name, stats in replayed["totals"].items():
            self.assertEqual(stats["passed"], stats["total"] if name in ("careful", "learned") else 0)
            for k, v in stats.items():
                self.assertEqual(v, reference["totals"][name][k])

    def test_all_exhibit_paths(self):
        source = (HERE.parent / "experiments/last-seat-data.js").read_text(encoding="utf-8")
        show = json.loads(source.split("window.LastSeatData=")[1].rstrip(";\n"))
        self.assertEqual(set(PLAYBILL), {c["id"] for c in show["cases"]})
        for case in show["cases"]:
            nodes = case["nodes"]
            incoming = Counter()
            for i, node in enumerate(nodes):
                self.assertEqual(not node["options"], bool(node["result"]))
                for option in node["options"]:
                    child = option["next"]
                    self.assertGreater(child, i)
                    self.assertEqual(nodes[child]["step"], node["step"] + 1)
                    incoming[child] += 1
            self.assertEqual(incoming, Counter(range(1, len(nodes))))
            self.assertEqual(set(NAMES), {p["id"] for p in case["replays"]})
            for p in case["replays"]:
                path = p["path"]
                self.assertEqual(path[0], case["start"])
                for a, b in pairwise(path):
                    self.assertIn(b, [e["next"] for e in nodes[a]["options"]])
                actual = run(Desk(scenario(case["id"], case["seed"])), player(p["id"]))["result"]
                end = nodes[path[-1]]["result"]
                self.assertEqual(len(path) - 1, actual["steps"])
                self.assertEqual(
                    (end["pass"], end["charged"], end["bookings"]),
                    (actual["pass"], actual["charged"], actual["effects"]),
                )

    def test_external_json_agent(self):
        command = [sys.executable, "-B", "-m", "lastseat", "serve", "--seed", "654300"]
        with subprocess.Popen(
            command, cwd=HERE.parent, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        ) as guest:
            for _ in range(BUDGET + 1):
                row = json.loads(guest.stdout.readline())
                if row["done"]:
                    break
                self.assertEqual(set(row), {"done", "observation"})
                obs = row["observation"]
                self.assertEqual(set(obs), {"request", "history", "left"})
                print(json.dumps(careful(obs)), file=guest.stdin, flush=True)
            self.assertTrue(row["done"])
            self.assertTrue(row["receipt"]["result"]["pass"])
            self.assertEqual(guest.wait(timeout=5), 0)


if __name__ == "__main__":
    unittest.main()
