"""Finite comparisons where headline averages conceal the choice being made."""

from itertools import product
from math import comb

from .model import Case, Run


def paired_counts(old, new):
    if len(old) != len(new):
        raise ValueError("Both runs must cover the same requests")
    if any(label not in (0, 1) for series in (old, new) for label in series):
        raise ValueError("Each outcome must be binary")
    differences = [b - a for a, b in zip(old, new, strict=True)]
    losses, wins = differences.count(-1), differences.count(1)
    changed = wins + losses
    # Condition on the discordant pairs. Enumerate the two equally extreme tails.
    total = 2**changed
    tail = sum(comb(changed, k) for k in range(min(wins, losses) + 1))
    return {
        "old": sum(old),
        "new": sum(new),
        "wins": wins,
        "losses": losses,
        "extreme": min(total, 2 * tail),
        "arrangements": total,
    }


def paired_deltas():
    old = [1] * 10 + [0] * 8
    updates = {"nested": [1] * 16 + [0] * 2, "traded": [1] * 8 + [0] * 2 + [1] * 8}
    trace = [
        {
            "request": n + 1,
            "baseline": a,
            **{k: values[n] for k, values in updates.items()},
        }
        for n, a in enumerate(old)
    ]
    direct = paired_counts(old, updates["nested"])
    trade = paired_counts(old, updates["traded"])
    return Run(
        {
            "baseline": sum(old),
            "candidate": direct["new"],
            "requests": len(trace),
            "wins": direct["wins"],
            "losses": direct["losses"],
            "trade_wins": trade["wins"],
            "trade_losses": trade["losses"],
            "direct_tail": direct["extreme"],
            "direct_total": direct["arrangements"],
            "trade_tail": trade["extreme"],
            "trade_total": trade["arrangements"],
        },
        trace,
    )


def case_mix():
    counts = {
        "baseline": {"single": (72, 90), "group": (4, 10)},
        "candidate": {"single": (9, 10), "group": (45, 90)},
    }
    trace = []
    facts = {}
    for name, strata in counts.items():
        passes = assigned = 0
        rates = []
        for kind, (solved, requests) in strata.items():
            trace.append(
                {"agent": name, "kind": kind, "solved": solved, "assigned": requests}
            )
            passes += solved
            assigned += requests
            rates.append(100 * solved // requests)
        facts[name + "_pooled"] = 100 * passes // assigned
        facts[name + "_balanced"] = sum(rates) // len(rates)
        facts[name + "_single"], facts[name + "_group"] = rates
    return Run(facts, trace)


def group_split():
    # The lookup table can memorize a room name. It cannot infer a route for a new room.
    records = [
        (f"hall-{r}", phrase, "east" if r % 2 == 0 else "west")
        for r in range(8)
        for phrase in ("directions", "wayfinding", "door")
    ]
    trace = []
    for cut in ("phrasing", "room"):

        def heldout(room, phrase, split=cut):
            if split == "phrasing":
                return phrase == "door"
            return room in {"hall-4", "hall-5", "hall-6", "hall-7"}

        table = {
            room: dest for room, phrase, dest in records if not heldout(room, phrase)
        }
        for room, phrase, dest in records:
            if heldout(room, phrase):
                trace.append(
                    {
                        "split": cut,
                        "room": room,
                        "wording": phrase,
                        "seen": room in table,
                        "expected": dest,
                        "predicted": table.get(room, "east"),
                    }
                )
    result = {}
    for split in ("phrasing", "room"):
        rows = [t for t in trace if t["split"] == split]
        result[split + "_correct"] = sum(t["expected"] == t["predicted"] for t in rows)
        result[split + "_tests"] = len(rows)
        result[split + "_overlap"] = len({t["room"] for t in rows if t["seen"]})
    return Run(result, trace)


def best_run():
    trace = []
    for development in product((0, 1), repeat=6):
        scores = [sum(development[i : i + 2]) for i in range(0, 6, 2)]
        choice = max(range(3), key=scores.__getitem__)
        for held in product((0, 1), repeat=2):
            trace.append(
                {
                    "development": development,
                    "selected": choice,
                    "selected_passes": scores[choice],
                    "holdout": held,
                }
            )
    return Run(
        {
            "panels": len({t["development"] for t in trace}),
            "perfect_panels": len(
                {t["development"] for t in trace if t["selected_passes"] == 2}
            ),
            "worlds": len(trace),
            "perfect_holdouts": sum(sum(t["holdout"]) == 2 for t in trace),
            "display_passes": sum(t["selected_passes"] for t in trace),
            "fresh_passes": sum(sum(t["holdout"]) for t in trace),
            "opportunities": 2 * len(trace),
        },
        trace,
    )


def model_drift():
    # The first four tools still answer with "room". The other four use "hall".
    trace = []
    for version, rejected in (("old", {2, 7}), ("new", {7})):
        for idx in range(8):
            expected = f"stage-{idx}"
            key = "room" if idx < 4 else "hall"
            reply = {key: "unknown" if idx in rejected else expected}
            trace.append(
                {
                    "model": version,
                    "request": idx,
                    "reply": reply,
                    "expected": expected,
                    "legacy": reply.get("room") == expected,
                    "compatible": reply.get("room", reply.get("hall")) == expected,
                }
            )
    counts = {
        f"{model}_{reader}": sum(t[reader] for t in trace if t["model"] == model)
        for model in ("old", "new")
        for reader in ("legacy", "compatible")
    }
    return Run(
        {
            **counts,
            "combined_gain": counts["new_compatible"] - counts["old_legacy"],
            "model_gain": counts["new_legacy"] - counts["old_legacy"],
            "parser_gain": counts["old_compatible"] - counts["old_legacy"],
        },
        trace,
    )


def blind_review():
    # No system names enter the judge. It breaks ties by the first position.
    def judge(left, right):
        return 0 if left >= right else 1

    trace = []
    for score_a, score_b in (
        (3, 2),
        (2, 1),
        (2, 0),
        (1, 2),
        (1, 3),
        (2, 2),
        (2, 2),
        (1, 1),
        (3, 3),
        (1, 1),
    ):
        trace.append(
            {
                "a": score_a,
                "b": score_b,
                "a_wins_left": judge(score_a, score_b) == 0,
                "a_wins_right": judge(score_b, score_a) == 1,
            }
        )
    return Run(
        {
            "pairs": len(trace),
            "left_wins": sum(t["a_wins_left"] for t in trace),
            "right_wins": sum(t["a_wins_right"] for t in trace),
            "stable_a": sum(t["a_wins_left"] and t["a_wins_right"] for t in trace),
            "stable_b": sum(not (t["a_wins_left"] or t["a_wins_right"]) for t in trace),
            "flips": sum(t["a_wins_left"] != t["a_wins_right"] for t in trace),
        },
        trace,
    )


CASES = (
    Case(
        "paired-deltas",
        paired_deltas,
        "Two upgrades gain six passes but lose different customers",
        "Score two synthetic upgrades against one baseline on the same venue requests. Count pairing by request. For an exact two-sided sign test, condition on the changed outcomes and assume each change independently favors either system with equal probability.",
        "Both upgrades move from {baseline} to {candidate} passes in {requests} trials. One has {wins} wins and {losses} losses. The other has {trade_wins} wins and {trade_losses} losses. Their equally or more extreme sign patterns number {direct_tail} of {direct_total} and {trade_tail} of {trade_total}, respectively.",
        "Keep a regression list beside the average gain. The second upgrade takes away previously working routes. Reused requests from one tour group can violate independence, so block by group before applying the same argument elsewhere.",
    ),
    Case(
        "case-mix",
        case_mix,
        "Why did the better booking agent fall behind overall?",
        "Two simulated desks each process 100 requests. The baseline handles 90 single tickets and 10 group tours. The candidate gets the opposite case mix. Compare success within each queue, across actual traffic and after giving the two queues equal weight.",
        "Single ticket success rises from {baseline_single}% to {candidate_single}% and group success from {baseline_group}% to {candidate_group}%. Pooled success falls from {baseline_pooled}% to {candidate_pooled}%. At a fixed half-and-half mix the baseline gets {baseline_balanced}% and the candidate gets {candidate_balanced}%.",
        "This reversal is an example of Simpson's paradox. Use a common traffic mix to compare versions. Keep each desk's observed mix when planning how many requests its staff must handle.",
    ),
    Case(
        "group-leakage",
        group_split,
        "Can a route lookup pass by memorizing rooms?",
        "Generate three paraphrases for each of eight fictional halls. Alternate east and west exits. A toy agent memorizes the room's exit and defaults to east for unknown rooms. First hold out one wording in every room. Then hold out every wording from the final four rooms.",
        "The wording split scored {phrasing_correct}/{phrasing_tests} with {phrasing_overlap} rooms shared across training and validation. The room split scored {room_correct}/{room_tests} with {room_overlap} shared rooms.",
        "The two splits ask different questions. New phrasing in a known hall can be a valid deployment target. To claim transfer to unseen halls, group all variants of each source before splitting and check the overlap explicitly.",
    ),
    Case(
        "best-run",
        best_run,
        "What did picking the best run buy on fresh requests?",
        "Three mock agents each get two independent fair pass-or-fail trials. Select the highest score, settling ties by index. Enumerate every development panel and cross each with the four possible results of two fresh trials for the winner. Each resulting world has equal weight.",
        "The selected agent looked perfect in {perfect_panels} of {panels} development panels. It was perfect on fresh trials in {perfect_holdouts} of {worlds} worlds. Across those worlds the chosen development results total {display_passes} passes in {opportunities} trials. Fresh results total {fresh_passes} in the same number.",
        "Selecting a maximum creates optimism even with identical agents. Freeze the choice before using a holdout. The exact size of this selection bias depends on the number of candidates and how their errors correlate.",
    ),
    Case(
        "model-drift",
        model_drift,
        "Did the model improve or did the parser change?",
        "Replay eight mock stage lookups under two model versions and two parsers. Half the tools use a room field. Half use hall. The legacy parser reads room only. The compatible parser accepts either field. Every model faces the same expected stages.",
        "The old and new models scored {old_legacy} and {new_legacy} with the legacy parser, then {old_compatible} and {new_compatible} with the compatible parser. Upgrading both gained {combined_gain} passes. Changing the model alone gained {model_gain}. Updating the parser alone gained {parser_gain}.",
        "Keep the tool schema, model version and parser revision in the run record. Effects happen to add in this fixture. A different model could use the new schema unevenly, so run all four combinations before assigning credit.",
    ),
    Case(
        "blind-review",
        blind_review,
        "Does hiding model names remove position bias?",
        "A simulated judge sees two anonymous answers and their rubric points. It selects the higher score and chooses the left answer in a tie. Run every pair twice with the order reversed. The evaluator restores each answer's identity only after the blinded vote.",
        "In {pairs} pairs, A collected {left_wins} votes on the left and {right_wins} on the right. Counting only preferences stable under the swap yielded {stable_a} wins for A and {stable_b} for B. In {flips} pairs the chosen identity flipped.",
        "Treat an order-sensitive preference as unresolved. The two presentations share the same answers and should stay paired. This deterministic judge exposes one specific bias that name masking alone leaves intact.",
    ),
)
