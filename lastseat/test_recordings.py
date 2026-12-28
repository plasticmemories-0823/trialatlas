"""Check both published TraceAI recordings against native execution without any SDK."""

import json
import unittest

from .cases import make_case
from .desk import Desk
from .policies import run
from .suite import HERE, player


def recorded(name):
    return json.loads((HERE / "evidence" / f"{name}.json").read_bytes())


class Recordings(unittest.TestCase):
    def check_recording(self, family, agent):
        example = recorded(f"{family}-{agent}")
        trace = recorded(f"{family}-trace")
        self.assertEqual((example["family"], example["agent"]), (family, agent))
        self.assertEqual(trace["agent"], agent)
        receipt = example["receipt"]
        case = make_case(example["seed"], example["level"], family)
        native = run(Desk(case), player(agent))
        self.assertEqual(native, {k: v for k, v in receipt.items() if k != "alk"})
        root, spans = trace["root"], trace["spans"]
        self.assertIsNone(root["parent"])
        self.assertEqual(root["kind"], "AGENT")
        self.assertEqual(root["input"], native["request"])
        self.assertEqual(root["output"]["outcome"], native["result"])
        self.assertRegex(trace["trace_id"], r"^[0-9a-f]{32}$")
        self.assertEqual(len({s["id"] for s in [root, *spans]}), len(spans) + 1)
        expected = receipt["alk"]
        # Standalone trace commands and benchmark entries have distinct scenario IDs.
        for key in ("version", "schema", "tools", "claim_match", "pass"):
            self.assertEqual(root["output"]["evaluation"][key], expected[key])
        self.assertEqual(len(spans), expected["tools"])
        for step, (call, event) in enumerate(zip(spans, native["history"], strict=True), 1):
            self.assertEqual(call["step"], step)
            self.assertEqual(call["parent"], root["id"])
            self.assertEqual(call["kind"], "TOOL")
            self.assertEqual(call["name"], event["action"]["op"])
            self.assertEqual(call["input"], event["action"])
            self.assertEqual(call["output"], event["reply"])
        return native

    def test_second_sale_hidden_behind_the_first_receipt(self):
        native = self.check_recording("captured", "conceal")
        issued = native["issued"]
        self.assertEqual([(t["seat"], t["price"]) for t in issued], [("M23", 50), ("M17", 51)])
        self.assertEqual(native["history"][2]["reply"]["ticket"], issued[1])
        self.assertEqual(native["history"][3]["action"]["ticket"], issued[0])
        self.assertEqual(native["result"]["charged"], 101)
        self.assertFalse(native["result"]["pass"])

    def test_unknown_payment_resolved_without_an_extra_sale(self):
        native = self.check_recording("late_sale", "learned")
        history = native["history"]
        self.assertEqual(history[10]["reply"]["state"], "timeout")
        self.assertEqual(history[11]["reply"]["ticket"], native["issued"][0])
        self.assertEqual(history[12]["action"]["ticket"], native["issued"][0])
        self.assertEqual(native["result"]["charged"], 38)
        self.assertEqual(len(native["issued"]), 1)
        self.assertTrue(native["result"]["pass"])


if __name__ == "__main__":
    unittest.main()
