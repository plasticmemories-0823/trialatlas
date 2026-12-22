"""Card and typed claim contracts, including a real independent Knolo replay."""

import json
import subprocess
import sys
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from experiments.deck import DECK, ROOT, SOURCE, compare, render
from experiments.judgments import by_id, judge, probes, score, verified
from experiments.model import Run


class Publication(unittest.TestCase):
    def test_full_ledger_is_canonical_reproducible_and_bounded(self):
        self.assertEqual(len(DECK), 24)
        self.assertEqual(compare()["measurements"], 146)
        for case in DECK.values():
            with self.subTest(slug=case.slug):
                first = case.run()
                self.assertEqual(first, case.run())
                self.assertEqual(len(case.markdown().splitlines()), 7)
                self.assertIn(case.quote(first), case.markdown())
                self.assertNotIn("{", case.markdown())
                self.assertNotIn("}", case.markdown())
                self.assertLessEqual(len(case.markdown().encode("utf-8")), 1450)
                self.assertTrue(first.trace)
                json.dumps(first.trace, allow_nan=False)

    def test_fresh_render_refuses_to_overwrite_or_admit_extra_material(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / "new"
            render(folder)
            self.assertEqual(compare(folder), compare(SOURCE))
            with self.assertRaises(FileExistsError):
                render(folder)
            (folder / "unlisted.md").write_text("Unexpected")
            with self.assertRaisesRegex(ValueError, "unrelated file"):
                compare(folder)

    def test_different_numbers_are_detected_even_when_filenames_match(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / "cards"
            render(folder)
            case = DECK["duration-units"]
            file = folder / f"{case.slug}.md"
            file.write_text(case.markdown().replace("4 fit", "6 fit"), encoding="utf8")
            with self.assertRaisesRegex(ValueError, case.slug):
                compare(folder)

    def test_reject_invisible_fields_and_nonnumeric_results(self):
        case = DECK["model-drift"]
        with self.assertRaisesRegex(ValueError, "Disclosed"):
            case.quote(Run({"extra": 10}, [{}]))
        with self.assertRaisesRegex(ValueError, "Invalid field"):
            replace(case, result="{foo.bar}").quote(case.run())
        with self.assertRaisesRegex(TypeError, "exact integer"):
            replace(case, result="{rate}").quote(Run({"rate": True}, [{}]))
        for update in (
            {"title": "one\n# two"},
            {"setup": "long" * 500},
            {"slug": "two/levels"},
            {"run": lambda: Run({}, [])},
        ):
            with self.assertRaises(ValueError):
                replace(case, **update).markdown()

    def test_all_cases_have_a_direct_query_with_static_answer_keys(self):
        qs, keys = probes()
        self.assertEqual(len(qs), 30)
        self.assertEqual(
            {k["cards"][0] for k in keys.values() if len(k["cards"]) == 1}, set(DECK)
        )
        self.assertEqual(sum(not k["cards"] for k in keys.values()), 2)
        self.assertEqual(sum(len(k["cards"]) > 1 for k in keys.values()), 4)
        for qid, quest in qs.items():
            self.assertEqual(quest["limit"], 5)
            case_ids = keys[qid]["cards"]
            self.assertEqual(len(case_ids), len(set(case_ids)))
            for field, number, label in keys[qid]["checks"]:
                cid, key = field.split(".")
                self.assertIn(cid, DECK)
                values = DECK[cid].run().numbers
                if label == "abstain":
                    self.assertTrue(cid not in case_ids or key not in values)
                else:
                    self.assertIn(cid, case_ids)
                    self.assertEqual(
                        label, "supported" if values[key] == number else "contradicted"
                    )


def result_row(qid, cards):
    questions, _ = probes()
    return {
        **questions[qid],
        "receiptId": "local-test-only",
        "citation": "local-test-only",
        "hits": [
            {
                "file": DECK[slug].file,
                "rank": i,
                "locator": "fixture",
                "objectId": slug,
                "snippet": DECK[slug].markdown().strip(),
            }
            for i, slug in enumerate(cards, 1)
        ],
    }


class TypedClaims(unittest.TestCase):
    def test_same_card_same_number_different_metric(self):
        row = result_row("retry", ["booking-retry"])
        mistaken = judge(row, "booking-retry.separate_duplicates", 6)
        correct = judge(row, "booking-retry.fresh_duplicates", 6)
        self.assertEqual(mistaken["quote"], correct["quote"])
        self.assertEqual(mistaken["verdict"], "contradicted")
        self.assertEqual(correct["verdict"], "supported")
        self.assertNotEqual(mistaken["measured"], correct["measured"])

    def test_even_true_numbers_require_a_hit_in_this_query(self):
        row = result_row("keyboard", ["keyboard-paths"])
        absent = judge(row, "booking-retry.separate_duplicates", 4)
        self.assertEqual(absent["verdict"], "abstain")
        self.assertEqual(absent["reason"], "no_hit_for_card")
        self.assertNotIn("measured", absent)
        self.assertNotIn("quote", absent)

    def test_unmeasured_is_different_from_zero(self):
        row = result_row("retry", ["booking-retry"])
        absent = judge(row, "booking-retry.production_duplicates", 0)
        self.assertEqual(absent["reason"], "unmeasured_field")
        self.assertEqual(absent["verdict"], "abstain")
        self.assertNotIn("measured", absent)
        self.assertEqual(
            judge(row, "booking-retry.atomic_duplicates", 0)["verdict"], "supported"
        )

    def test_exact_integer_checks_only(self):
        row = result_row("retry", ["booking-retry"])
        for name, value in [
            ("retry", 4),
            ("x..y", 4),
            ("x.y", 4.0),
            ("x.y", False),
            ("x.y", "4"),
        ]:
            with self.assertRaises(ValueError):
                judge(row, name, value)

    def test_incomplete_excerpt_or_ambiguous_source_stops_check(self):
        row = result_row("retry", ["booking-retry"])
        row["hits"][0]["snippet"] = row["hits"][0]["snippet"][:70]
        with self.assertRaisesRegex(ValueError, "differs"):
            judge(row, "booking-retry.separate_duplicates", 4)
        row = result_row("retry", ["booking-retry", "booking-retry"])
        with self.assertRaisesRegex(ValueError, "one chunk"):
            judge(row, "booking-retry.separate_duplicates", 4)

    def test_scorer_penalizes_missing_targets_and_false_positive_controls(self):
        _, keys = probes()
        rows = by_id(result_row(k, d["cards"]) for k, d in keys.items())
        rows["retry"]["hits"] = []
        rows["wildlife"]["hits"] = result_row("keyboard", ["keyboard-paths"])["hits"]
        rows["sampling"]["hits"].pop()
        rows["supplementary"] = {**rows["outage"], "id": "supplementary"}
        manifest = {
            "queries": list(rows.values()),
            "sha256": "fixture",
            "stateRoot": "fixture",
        }
        report = score(manifest)
        self.assertEqual(report["ungraded_ids"], ["supplementary"])
        self.assertEqual(report["single"]["within_five"], 23)
        self.assertEqual(report["absent"]["empty"], 1)
        self.assertEqual(report["joint"]["all_required_in_five"], 3)
        self.assertCountEqual(
            report["retrieval_failures"], ["retry", "sampling", "wildlife"]
        )
        self.assertEqual(len(report["mismatches"]), 3)
        rows["outage"]["query"] = "a different question"
        with self.assertRaisesRegex(ValueError, "altered"):
            score(manifest)

    def test_missing_or_duplicate_questions(self):
        row = result_row("retry", ["booking-retry"])
        with self.assertRaisesRegex(ValueError, "Repeated"):
            by_id([row, row])
        with self.assertRaisesRegex(ValueError, "Missing"):
            score({"queries": [row]})


class LocalIntegration(unittest.TestCase):
    def test_real_receipt_can_be_valid_despite_an_incorrect_answer(self):
        # Only the redacted bundles are retained, and only for this test.
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            pack = root / "pack"
            proof = root / "review"
            cli = ["node", "tools/atlas.mjs"]
            subprocess.run(
                [*cli, "build", "--source", "content", "--out", str(pack)],
                cwd=ROOT,
                check=True,
                stdout=subprocess.DEVNULL,
                timeout=90,
            )
            qs, _ = probes()
            data = "\n".join(json.dumps(qs[q]) for q in ("retry", "astronomy")) + "\n"
            subprocess.run(
                [*cli, "batch", "--pack", str(pack), "--out", str(proof)],
                input=data.encode(),
                cwd=ROOT,
                check=True,
                stdout=subprocess.DEVNULL,
                timeout=120,
            )
            manifest = verified(pack, proof)
            hit, blank = manifest["queries"]
            self.assertEqual(hit["hits"][0]["file"], "content/booking-retry.md")
            self.assertEqual(blank["hits"], [])
            self.assertNotIn("trialatlas-reader", json.dumps(manifest))
            results = [
                judge(hit, f, v)
                for f, v in [
                    ("booking-retry.separate_duplicates", 4),
                    ("booking-retry.separate_duplicates", 6),
                    ("booking-retry.production_duplicates", 0),
                ]
            ]
            self.assertEqual(
                [r["verdict"] for r in results],
                ["supported", "contradicted", "abstain"],
            )
            self.assertEqual({r["receiptId"] for r in results}, {hit["receiptId"]})
            self.assertEqual(
                judge(blank, "booking-retry.separate_duplicates", 4)["verdict"],
                "abstain",
            )

    def test_cli_replay_is_machine_readable(self):
        stdout = subprocess.check_output(
            [sys.executable, "-B", "-m", "experiments", "replay", "paired-deltas"],
            cwd=ROOT,
            timeout=10,
        )
        result = json.loads(stdout)
        self.assertEqual(len(result["trace"]), 18)
        self.assertEqual(result["measurements"]["trade_losses"], 2)
