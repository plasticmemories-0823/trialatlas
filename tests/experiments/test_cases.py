"""Independent invariants and finite counts for every synthetic release test."""

import math
import unittest
from collections import Counter
from itertools import permutations, product

from experiments import comparisons as comp
from experiments import evidence, limits
from experiments import operations as ops


class Transactions(unittest.TestCase):
    def test_booking_race_by_serial_schedule(self):
        schedules = {"".join(order) for order in permutations("AABB")}
        self.assertEqual(schedules, set(ops.interleavings()))
        for order in schedules:
            with self.subTest(order=order):
                serial = order[0] == order[1]
                self.assertEqual(
                    ops.reservations(order, "separate"), 1 if serial else 2
                )
                self.assertEqual(ops.reservations(order, "atomic"), 1)
                self.assertEqual(ops.reservations(order, "fresh"), 2)
                self.assertEqual(ops.reservations(order, "atomic", distinct=True), 2)
                self.assertEqual(ops.reservations(order, "payload", distinct=True), 1)
        with self.assertRaises(ValueError):
            ops.reservations("AABB", "unspecified")

    def test_version_guard_uses_the_new_balance_only_after_conflict(self):
        runs = ops.concurrent_edits().trace
        self.assertEqual(Counter(t["blind"] for t in runs), {7: 2, 10: 2, 11: 2})
        self.assertEqual({t["guarded"] for t in runs}, {8 + 3 - 1})
        self.assertTrue(all(t["conflicts"] == int(t["blind"] != 10) for t in runs))

    def test_approval_exclusive_expiry_and_memo_edit(self):
        cases = ops.approval_expiry().trace
        self.assertEqual(len(cases), 16)
        self.assertEqual(
            [t["request"][2] for t in cases if t["valid"]], ["draft", "clean"]
        )
        self.assertTrue(all(not t["valid"] for t in cases if t["age_seconds"] == 30))
        self.assertEqual(sum(t["clock"] for t in cases), 8)
        self.assertEqual(sum(t["identical"] for t in cases), 1)
        self.assertEqual(sum(t["fields_only"] for t in cases), 4)

    def test_outbox_and_irreversible_invitation(self):
        trace = ops.rollback().trace
        self.assertEqual(
            [e["early"]["notice"] for e in trace], [False, False, True, True]
        )
        self.assertFalse(trace[2]["early"]["room"])
        self.assertTrue(
            all(r["outbox"]["notice"] == r["outbox"]["room"] for r in trace)
        )
        self.assertEqual(trace[-1]["early"], trace[-1]["outbox"])

    def test_callback_conflicts_never_select_the_last_tie(self):
        values = [(1, "draft"), (3, "booked"), (3, "cancelled")]
        for seq in permutations(values):
            self.assertEqual(ops.merge_events(seq), "review")
        self.assertEqual(ops.merge_events([(2, "open"), (2, "open")]), "open")
        self.assertEqual(ops.callback_order().numbers["stale"], 4)

    def test_cache_age_and_revision_are_distinct(self):
        rows = ops.quote_cache().trace
        self.assertEqual([r["minute"] for r in rows if r["ttl_read"]], [0, 5, 10])
        self.assertEqual([r["minute"] for r in rows if r["revision_read"]], [0, 2, 6])
        self.assertEqual(
            [r["minute"] for r in rows if r["ttl"] != r["actual"]],
            [2, 3, 4, 6, 7, 8, 9],
        )
        self.assertTrue(all(r["revision"] == r["actual"] for r in rows))


class Limits(unittest.TestCase):
    def test_reservation_budget_extremes(self):
        for count in range(9):
            for needed in range(count + 1):
                for cap in range(10):
                    calls = limits.run_program(count, needed, cap, reserve=True)
                    self.assertLessEqual(len(calls), cap)
                    if cap < needed + 2:
                        self.assertFalse(calls)
                    else:
                        self.assertEqual(calls[-2:], ("book", "verify"))
                        self.assertGreaterEqual(calls.count("read"), needed)
                        self.assertLessEqual(calls.count("read"), count)
        self.assertEqual(limits.budget().numbers["unchecked"], 1)
        with self.assertRaises(ValueError):
            limits.run_program(2, 3, 8, reserve=False)

    def test_context_window_positions_by_counting(self):
        measured = limits.context_window().numbers
        self.assertEqual(measured["arrangements"], 8 * 7)
        for name in ("head", "tail", "bookends"):
            self.assertEqual(measured[name], 4 * 3)
        self.assertEqual(measured["one_tag"], 8 * 3)
        self.assertEqual(measured["tagged"], 8 * 7)

    def test_nearest_rank_includes_deadline_and_rounds_up(self):
        for bad in (0, -1, 101, True):
            with self.assertRaises(ValueError):
                limits.nearest_rank([9], bad)
        with self.assertRaises(ValueError):
            limits.nearest_rank([], 95)
        self.assertEqual(limits.nearest_rank([9, 1, 2], 100), 9)
        self.assertEqual(limits.nearest_rank([9, 1, 2], 1), 1)
        row = limits.tail_latency()
        self.assertEqual(sum(t["on_time"] for t in row.trace), 18)
        self.assertEqual(row.numbers["success_p95_s"], 3)
        self.assertEqual(row.numbers["uncensored_p95_s"], 8)

    def test_missing_outcomes_by_binomial_coefficients(self):
        trial = limits.missing_results()
        counts = Counter(t["passes"] for t in trial.trace)
        self.assertEqual(counts, {12 + n: math.comb(4, n) for n in range(5)})
        self.assertEqual(trial.numbers["eligible"], math.comb(4, 3) + 1)
        self.assertEqual(
            (trial.numbers["lower_percent"], trial.numbers["upper_percent"]), (60, 80)
        )

    def test_review_overflow_does_not_disappear_from_the_denominator(self):
        t = limits.handoff()
        self.assertEqual(len(t.trace), 12)
        self.assertEqual(t.numbers["overflow"], 5)
        fixed = [r for r in t.trace if r["automatic"] != r["priority"]]
        self.assertEqual([r["confidence"] for r in fixed], [58, 52, 57])
        self.assertEqual([r["shift"] for r in fixed], [1, 2, 3])
        self.assertTrue(
            all(r["priority"] == 0 for r in t.trace if r["confidence"] == 93)
        )

    def test_replay_distinguishes_the_call_list_from_the_effect(self):
        original, duplicate, omitted, reverse = limits.playback().trace
        self.assertTrue(original["accepted_in_order"])
        self.assertTrue(duplicate["accepted_by_name"])
        self.assertEqual(duplicate["responses_by_name"], duplicate["live"])
        self.assertEqual(
            [r["stock_left"] for r in (original, duplicate, omitted, reverse)],
            [1, 0, 2, 1],
        )
        self.assertTrue(reverse["single_effect"])
        self.assertNotEqual(reverse["responses_by_name"], reverse["live"])


class Comparisons(unittest.TestCase):
    def test_paired_sign_test_by_enumerating_all_swaps(self):
        trace = comp.paired_deltas().trace
        for name in ("nested", "traded"):
            old = [t["baseline"] for t in trace]
            new = [t[name] for t in trace]
            tally = comp.paired_counts(old, new)
            self.assertEqual((sum(old), sum(new)), (10, 16))
            differences = sum(a != b for a, b in zip(old, new, strict=True))
            tail = sum(abs(sum(c)) >= 6 for c in product((-1, 1), repeat=differences))
            self.assertEqual(
                (tally["extreme"], tally["arrangements"]), (tail, 2**differences)
            )
        self.assertEqual(comp.paired_counts([1], [1])["extreme"], 1)
        with self.assertRaises(ValueError):
            comp.paired_counts([1, 1], [1])
        with self.assertRaises(ValueError):
            comp.paired_counts([2], [1])

    def test_stratification_reverses_the_traffic_weighted_result(self):
        facts = comp.case_mix().numbers
        for s in ("single", "group", "balanced"):
            self.assertGreater(facts["candidate_" + s], facts["baseline_" + s])
        self.assertLess(facts["candidate_pooled"], facts["baseline_pooled"])
        self.assertEqual(facts["candidate_pooled"], 9 + 45)

    def test_room_split_keeps_each_group_together(self):
        trace = comp.group_split().trace
        by_room = [r for r in trace if r["split"] == "room"]
        self.assertEqual(sorted(Counter(t["room"] for t in by_room).values()), [3] * 4)
        self.assertFalse(any(t["seen"] for t in by_room))
        self.assertEqual(sum(r["expected"] == r["predicted"] for r in by_room), 6)

    def test_maximum_of_three_two_trial_panels(self):
        trial = comp.best_run()
        self.assertEqual(trial.numbers["perfect_panels"], 4**3 - 3**3)
        self.assertEqual(trial.numbers["perfect_holdouts"], 4**3)
        self.assertEqual(
            trial.numbers["display_passes"], 4 * ((4**3 - 1) + (4**3 - 3**3))
        )
        self.assertEqual(
            trial.numbers["fresh_passes"] * 2, trial.numbers["opportunities"]
        )

    def test_two_by_two_parser_model_cross(self):
        row = comp.model_drift()
        self.assertEqual(
            [
                (r["model"], r["request"])
                for r in row.trace
                if r["legacy"] and not r["compatible"]
            ],
            [],
        )
        self.assertEqual(
            [
                row.numbers[k]
                for k in (
                    "old_legacy",
                    "new_legacy",
                    "old_compatible",
                    "new_compatible",
                )
            ],
            [3, 4, 6, 7],
        )
        self.assertEqual(
            row.numbers["combined_gain"],
            row.numbers["parser_gain"] + row.numbers["model_gain"],
        )

    def test_swap_order_unmasks_exactly_the_ties(self):
        trial = comp.blind_review()
        for t in trial.trace:
            self.assertEqual(t["a_wins_left"] != t["a_wins_right"], t["a"] == t["b"])
        self.assertEqual(
            trial.numbers["stable_a"]
            + trial.numbers["stable_b"]
            + trial.numbers["flips"],
            len(trial.trace),
        )


class Evidence(unittest.TestCase):
    def test_exhausted_input_graphs_do_not_turn_into_success(self):
        success, trap, disabled = evidence.keyboard().trace
        self.assertEqual(success["keys"], ["tab", "enter", "tab", "enter"])
        for problem in (trap, disabled):
            self.assertIsNone(problem["keys"])
            self.assertEqual(problem["pointer"], ["click", "click"])
        self.assertIsNone(evidence.route({"start": {"tab": "start"}}, {"tab"}))

    def test_name_ambiguity_by_duplicate_classes(self):
        action, seat, both = evidence.accessible_names().trace
        self.assertEqual(len(set(action["names"])), 1)
        self.assertEqual(sorted(Counter(seat["names"]).values()), [1, 1, 2, 2])
        self.assertEqual(len(set(both["names"])), 6)

    def test_number_without_scope_is_insufficient(self):
        records = evidence.citation_scope().trace
        candidates = [t for t in records if t["capacity"] == 80]
        self.assertEqual(len(candidates), 4)
        self.assertFalse(any(t["blue_evening"] for t in candidates))
        self.assertEqual(sum(t["amber_evening"] for t in candidates), 1)
        self.assertEqual([t["capacity"] for t in records if t["blue_evening"]], [65])

    def test_mirrors_repeat_a_single_observation(self):
        trace = evidence.mirrored_reports().trace
        self.assertEqual({t["origin"] for t in trace if t["open"]}, {"bulletin"})
        self.assertEqual(sum(t["open"] for t in trace), 3)
        self.assertEqual(len({t["origin"] for t in trace if not t["open"]}), 2)

    def test_evidence_recall_is_bounded_by_required_chain_length(self):
        trace = evidence.coverage().trace
        self.assertEqual(sum(t["complete_top_two"] for t in trace), 1)
        self.assertEqual(
            [t["event"] for t in trace if not t["complete_diverse"]], ["puppets"]
        )
        self.assertTrue(all(t["complete_three"] and t["any_required"] for t in trace))

    def test_units_include_the_boundary_and_abstain_on_unknown_scale(self):
        for mins in range(30):
            self.assertEqual(
                evidence.convert(mins, "minutes"),
                evidence.convert(60 * mins, "seconds"),
            )
        self.assertTrue(evidence.convert(720, "seconds"))
        self.assertFalse(evidence.convert(721, "seconds"))
        self.assertIsNone(evidence.convert(8, None))
        self.assertEqual(evidence.units().numbers["false_rejections"], 2)
