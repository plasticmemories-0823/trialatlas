"""Offline exhibit data must be identical to the synthetic experiment outputs."""

import json
import unittest
from html.parser import HTMLParser

from experiments.deck import DECK
from experiments.desk import END, OPEN, PAGE, POLICIES, embed, library, runs
from experiments.judgments import probes
from experiments.operations import reservation_steps


def payload():
    html = PAGE.read_text(encoding="utf8")
    return json.loads(html.split(OPEN, 1)[1].split(END, 1)[0])


class Exhibit(unittest.TestCase):
    def test_every_frame_matches_the_booking_log(self):
        orderings = runs()
        self.assertEqual(orderings, payload()["runs"])
        self.assertEqual(len(orderings), 6)
        for order, record in orderings.items():
            self.assertEqual(set(record), set(POLICIES))
            for policy, steps in record.items():
                with self.subTest(order=order, policy=policy):
                    self.assertEqual("".join(s["actor"] for s in steps), order)
                    for actor in "AB":
                        self.assertEqual(
                            [e["action"] for e in steps if e["actor"] == actor],
                            ["read", "write"],
                        )
                    for i, event in enumerate(steps, 1):
                        writes = sum(s["outcome"] == "inserted" for s in steps[:i])
                        self.assertEqual(writes, event["held"])
                    self.assertIn(steps[-1]["held"], (1, 2))
        with self.assertRaises(ValueError):
            list(reservation_steps("AAA", "atomic"))

    def test_exhibit_uses_public_figures_and_omits_session_specific_records(self):
        actual = payload()
        self.assertEqual(actual["library"], library())
        self.assertEqual(len(actual["library"]), 24)
        for label in ("caller", "receiptId", "trialatlas-reader", "recordDigest"):
            self.assertNotIn(label, json.dumps(actual))
        sample = actual["example"]
        questions, keys = probes()
        self.assertEqual(sample["query"], questions["retry"]["query"])
        self.assertEqual(
            sample["quote"], DECK["booking-retry"].quote(DECK["booking-retry"].run())
        )
        self.assertEqual(
            [[r["field"], r["proposed"], r["verdict"]] for r in sample["checks"]],
            keys["retry"]["checks"],
        )
        self.assertEqual(sample["checks"][0]["measured"], 4)
        self.assertEqual(sample["checks"][1]["measured"], 4)
        self.assertNotIn("measured", sample["checks"][2])

    def test_exhibit_is_self_contained_and_identifiers_are_unique(self):
        class Tags(HTMLParser):
            def __init__(self):
                super().__init__()
                self.refs = []
                self.ids = []

            def handle_starttag(self, tag, attrs):
                for name, value in attrs:
                    if name == "id":
                        self.ids.append(value)
                    if name in ("src", "href", "srcset"):
                        self.refs.append(value)

        doc = Tags()
        doc.feed(PAGE.read_text(encoding="utf8"))
        self.assertEqual(len(doc.ids), len(set(doc.ids)))
        for ref in doc.refs:
            self.assertTrue(ref.startswith("#"))
            self.assertIn(ref[1:], doc.ids)

    def test_snapshot_insertion_preserves_markup_and_escapes_angle_brackets(self):
        page = PAGE.read_text(encoding="utf8")
        self.assertEqual(embed(page, payload()), page)
        trial = {"document": "6 < 9"}
        after = embed(page, trial)
        chunk = after.split(OPEN, 1)[1].split(END, 1)[0]
        self.assertNotIn("<", chunk)
        self.assertEqual(json.loads(chunk), trial)
        with self.assertRaises(ValueError):
            embed("no data here", trial)
