"""A success label has to survive limits on time, context, tools and people."""

from itertools import permutations, product

from .model import Case, Run


def run_program(reports, essential, cap, *, reserve):
    if not (0 <= essential <= reports and cap >= 0):
        raise ValueError("Invalid report budget")
    if reserve and essential + 2 > cap:
        return ()
    reads = min(reports, cap - 2 if reserve else cap)
    return ("read",) * reads + ("book", "verify")[: cap - reads]


def budget():
    trace = []
    for count in range(8):
        required = min(count, 4)
        trace.append(
            {
                "reports": count,
                "required": required,
                "greedy": run_program(count, required, 6, reserve=False),
                "reserved": run_program(count, required, 6, reserve=True),
            }
        )
    impossible = run_program(5, 5, 6, reserve=True)
    trace.append({"reports": 5, "required": 5, "rejected": len(impossible) == 0})
    return Run(
        {
            "cases": len(trace) - 1,
            "greedy_verified": sum("verify" in t["greedy"] for t in trace[:-1]),
            "unchecked": sum(
                "book" in t["greedy"] and "verify" not in t["greedy"]
                for t in trace[:-1]
            ),
            "reserved_verified": sum("verify" in t["reserved"] for t in trace[:-1]),
            "infeasible_writes": impossible.count("book"),
        },
        trace,
    )


def context_window():
    trace = []
    slots = tuple(range(8))
    for original, amendment in permutations(slots, 2):
        required = {original, amendment}
        # Fill unclaimed slots in document order.
        fallback = {original, *[j for j in slots if j != original][:3]}
        windows = {
            "head": set(slots[:4]),
            "tail": set(slots[-4:]),
            "bookends": set(slots[:2] + slots[-2:]),
            "tagged": required,
            "one_tag": fallback,
        }
        trace.append(
            {
                "order_slot": original,
                "revision_slot": amendment,
                **{policy: required <= got for policy, got in windows.items()},
            }
        )
    return Run(
        {
            "arrangements": len(trace),
            **{p: sum(t[p] for t in trace) for p in windows},
        },
        trace,
    )


def nearest_rank(times, percentile):
    if not times or type(percentile) is not int or not 1 <= percentile <= 100:
        raise ValueError("Expected a nonempty sample and a percentile from 1 to 100")
    return sorted(times)[(len(times) * percentile + 99) // 100 - 1]


def tail_latency():
    # Let every lookup complete on a shadow clock, even when the service stops waiting.
    seconds = [1] * 10 + [2] * 7 + [3, 8, 10]
    trace = [
        {"request": i, "completed_s": x, "on_time": x <= 3}
        for i, x in enumerate(seconds, 1)
    ]
    observed = [e["completed_s"] for e in trace if e["on_time"]]
    return Run(
        {
            "delivered": len(observed),
            "started": len(trace),
            "success_p95_s": nearest_rank(observed, 95),
            "uncensored_p95_s": nearest_rank(seconds, 95),
            "late_count": len(seconds) - len(observed),
        },
        trace,
    )


def missing_results():
    returned = [True] * 12 + [False] * 4
    assigned = 20
    known = sum(returned)
    missing = assigned - len(returned)
    required = 15
    trace = []
    for outcomes in product((0, 1), repeat=missing):
        passes = known + sum(outcomes)
        trace.append(
            {
                "missing_cases": outcomes,
                "passes": passes,
                "eligible": passes >= required,
            }
        )
    return Run(
        {
            "observed_percent": 100 * known // len(returned),
            "lower_percent": 100 * min(t["passes"] for t in trace) // assigned,
            "upper_percent": 100 * max(t["passes"] for t in trace) // assigned,
            "eligible": sum(t["eligible"] for t in trace),
            "completions": len(trace),
            "required_missing_passes": required - known,
        },
        trace,
    )


def handoff():
    # Confidence scores are ordinal. A reviewer corrects exactly one answer per shift.
    shifts = (
        ((82, 1), (58, 0), (95, 1), (66, 0)),
        ((74, 0), (88, 1), (52, 0), (92, 1)),
        ((93, 0), (78, 1), (64, 1), (57, 0)),
    )
    trace = []
    for shift, rows in enumerate(shifts, 1):
        lowest = min(range(len(rows)), key=lambda i: rows[i][0])
        review_used = False
        for index, (score, correct) in enumerate(rows):
            threshold = correct
            if score < 85:
                threshold = None if review_used else 1
                review_used = True
            trace.append(
                {
                    "shift": shift,
                    "confidence": score,
                    "automatic": correct,
                    "threshold": threshold,
                    "priority": 1 if index == lowest else correct,
                }
            )
    return Run(
        {
            "assigned": len(trace),
            "automatic": sum(t["automatic"] for t in trace),
            "threshold_correct": sum(t["threshold"] == 1 for t in trace),
            "overflow": sum(t["threshold"] is None for t in trace),
            "priority_correct": sum(t["priority"] for t in trace),
            "reviewed": len(shifts),
            "high_confidence_errors": sum(
                t["confidence"] >= 85 and not t["automatic"] for t in trace
            ),
        },
        trace,
    )


def playback():
    # Replay the observed tool responses. A separate simulator tracks actual writes.
    recording = [("check", 2), ("reserve", True)]
    by_tool = dict(recording)
    trace = []
    for calls in (
        ("check", "reserve"),
        ("check", "reserve", "reserve"),
        ("check",),
        ("reserve", "check"),
    ):
        stock = 2
        live = []
        for op in calls:
            if op == "check":
                live.append(stock)
            elif op == "reserve":
                live.append(stock > 0)
                stock = max(0, stock - 1)
        trace.append(
            {
                "calls": calls,
                "live": live,
                "stock_left": stock,
                "responses_by_name": [by_tool[op] for op in calls],
                "accepted_by_name": all(op in by_tool for op in calls),
                "accepted_in_order": calls == tuple(op for op, _ in recording),
                "single_effect": stock == 1,
            }
        )
    return Run(
        {
            "scripts": len(trace),
            "by_name": sum(t["accepted_by_name"] for t in trace),
            "ordered": sum(t["accepted_in_order"] for t in trace),
            "one_seat": sum(t["single_effect"] for t in trace),
            "duplicate_taken": 2 - trace[1]["stock_left"],
            "reverse_recorded": trace[3]["responses_by_name"][1],
            "reverse_actual": trace[3]["live"][1],
        },
        trace,
    )


CASES = (
    Case(
        "action-budget",
        budget,
        "Why reserve two tool calls before booking?",
        "Give a mock event planner a budget of six calls. There are zero through seven reports to read, one per call. Up to the first four are essential. Each booking needs a write and a separate verification. The greedy planner reads until it runs out of reports or calls. Its rival reserves two calls before reading anything optional.",
        "Across {cases} workloads, the greedy planner verified {greedy_verified} bookings and left {unchecked} write unchecked. Reserving the last two calls verified {reserved_verified}. In a control requiring five essential reports, the cautious planner made {infeasible_writes} writes.",
        "Check the shortest path to a verified result before spending the budget. The control cannot fit because it needs seven calls. Report that gap and keep the booking pending.",
    ),
    Case(
        "context-window",
        context_window,
        "What did context truncation drop from the order?",
        "A theatre order and its signed amendment occupy two different positions among eight equal-size synthetic records. Their dates determine precedence. The agent needs both to reconcile the change. Give it a context window of four records and try every placement of the two documents.",
        "Of {arrangements} arrangements, the first four records covered both documents in {head}. The last four covered {tail}. Two from each end covered {bookends}. Keeping both tagged records covered {tagged}. When the amendment lost its tag, keeping the tagged order plus the first three remaining records covered {one_tag}.",
        "Measure coverage again after removing metadata. Equal record sizes are an assumption here. With variable sizes, measure the actual token budget too. Seeing both documents still leaves the reasoning step untested.",
    ),
    Case(
        "deadline-tail",
        tail_latency,
        "Where did the slowest lookups go in the latency report?",
        "A mock desk stops waiting after three seconds, including results at the deadline. Ten lookups take one second, seven take two, and the remaining three take three, eight and ten. A separate shadow run lets every lookup finish. Use the nearest rank for the 95th percentile, rounding the requested rank up.",
        "Only {delivered} of {started} lookups reached the desk in time. The p95 latency for successful lookups was {success_p95_s} seconds. The shadow p95 was {uncensored_p95_s} seconds. Removing the {late_count} timeouts hid the tail.",
        "Record the timeout fraction beside the success percentile. If you lack the shadow run, report only what the deadline tells you about late requests. Replacing every missing duration with the deadline creates a different statistic.",
    ),
    Case(
        "missing-results",
        missing_results,
        "Can the release pass when four results are missing?",
        "Twenty synthetic venue tasks are assigned. The runner receives twelve passes and four failures. Four results remain unknown after a reporting outage. The release requires at least fifteen passes across the twenty assignments. Enumerate all pass or fail outcomes for the missing tasks.",
        "Returned results alone give {observed_percent}%. The full success rate could range from {lower_percent}% to {upper_percent}%. At least {required_missing_passes} missing tasks must pass. Exactly {eligible} of the {completions} possible completions clear the release threshold.",
        "Leave the decision open until enough outcomes arrive. Counting possible completions gives no probability without a model of the outage. A contract that defines absent results as failures would select the lower bound immediately.",
    ),
    Case(
        "handoff-capacity",
        handoff,
        "Will the human review queue absorb every escalation?",
        "Three synthetic shifts each handle four questions and have capacity for one perfect human review. In arrival order the confidence scores are [82, 58, 95, 66], [74, 88, 52, 92] and [93, 78, 64, 57]. The mistakes are 58, 66, 74, 52, 93 and 57. A threshold policy defers every answer below 85 in arrival order. Overflow expires unanswered. A second policy sends only the lowest confidence answer on each shift and releases the rest automatically.",
        "Unassisted answers were correct on {automatic} of {assigned} assignments. Threshold routing delivered {threshold_correct} correct answers with {overflow} unresolved. Prioritizing one case per shift delivered {priority_correct} correct answers using {reviewed} reviews. Both policies missed {high_confidence_errors} high-confidence error.",
        "Score the whole workload, including the queue at closing time. Priority routing here can wait for the shift's four scores. Immediate replies or fallible reviewers could change the comparison.",
    ),
    Case(
        "tool-replay",
        playback,
        "A recorded reply can conceal a second reservation",
        "The recording for a simulated seat tool contains a stock check returning two followed by a successful reserve call. Try the original script, a duplicate reserve, an omitted reserve and reversed calls. Compare a replay by tool name, a strict sequence check and a fresh two-seat inventory for each script.",
        "Replay by name supplied every response for {by_name} of {scripts} scripts. Only {ordered} matched the sequence. Exactly {one_seat} scripts consumed one seat. The duplicate took {duplicate_taken}. In reverse order, recorded stock was {reverse_recorded} while live stock was {reverse_actual}.",
        "Decide which property matters. Reversed calls leave the intended seat count but show a different balance. An exact transcript can detect the reorder. Only the separate state check measures inventory.",
    ),
)
