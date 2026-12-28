"""Integration checks. Run explicitly after installing lastseat/requirements.txt."""

import asyncio
import json
import unittest
from importlib.util import find_spec

from .cases import make_case
from .challenge import challenge
from .client import play_one
from .suite import HERE


@unittest.skipUnless(find_spec("fi") and find_spec("fi_instrumentation"), "Install the optional SDKs")
class SDKChecks(unittest.TestCase):
    def test_fresh_front_desks(self):
        runs = asyncio.run(challenge(891721, alk=True))
        self.assertEqual(len(runs), 9)
        for row in runs:
            receipt = row["receipt"]
            self.assertEqual(receipt["alk"]["pass"], row["agent"] == "learned")
            self.assertEqual(receipt["alk"]["tools"], len(receipt["history"]))

    def test_counterexamples_are_visible_in_the_trace(self):
        from .trace import collect

        for level, family, seed, agent in [
            ("hard", "late_sale", 76005, "learned"),
            ("easy", "captured", 76000, "conceal"),
        ]:
            sample = HERE / "evidence" / f"{family}-{agent}.json"
            expected = json.loads(sample.read_bytes())["receipt"]
            data = asyncio.run(collect(make_case(seed, level, family), agent))
            self.assertEqual(data["root"]["output"]["outcome"], expected["result"])
            self.assertEqual(data["root"]["input"], expected["request"])
            self.assertEqual(len(data["spans"]), len(expected["history"]))
            for span, event in zip(data["spans"], expected["history"], strict=True):
                self.assertEqual(span["name"], event["action"]["op"])
                self.assertEqual(span["output"], event["reply"])
                self.assertEqual(span["input"], event["action"])
                self.assertEqual(span["parent"], data["root"]["id"])
            evaluation = data["root"]["output"]["evaluation"]
            self.assertTrue(evaluation["claim_match"])
            self.assertEqual(evaluation["pass"], agent == "learned")

    def test_an_agent_cannot_send_a_tool_result(self):
        from .alk import simulate

        case = make_case(81, "hard")
        for reply in (None, {"op": "status", "tool_result": {"state": "booked"}}, {"op": "unknown"}):
            receipt = asyncio.run(simulate(case, lambda obs, value=reply: value, "bad-action"))
            self.assertFalse(receipt["alk"]["pass"])
            self.assertIn("invalid_action", receipt["result"]["faults"])
            self.assertEqual(receipt["alk"]["tools"], 1)

    def test_stdio(self):
        native = play_one(891721, "hard")
        actual = play_one(891721, "hard", alk=True)
        self.assertTrue(actual.pop("alk")["pass"])
        self.assertEqual(native, actual)


if __name__ == "__main__":
    unittest.main()
