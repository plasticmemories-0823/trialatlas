"""Enumerate small action histories. The only resources are in-memory records."""

from itertools import combinations, permutations, product

from .model import Case, Run


def interleavings():
    """All ways of ordering two read-then-write operations."""
    for first in combinations(range(4), 2):
        yield "".join("A" if tick in first else "B" for tick in range(4))


def reservation_steps(order, policy, *, distinct=False):
    # A and B name the two attempts, which can arrive in either order.
    # The second user intent in the control has the same seat request.
    ids = {"A": "one", "B": "two" if distinct else "one"}
    if policy == "fresh":
        ids = {"A": "original", "B": "retry"}
    elif policy == "payload":
        ids = dict.fromkeys(ids, "one seat")
    elif policy not in {"separate", "atomic"}:
        raise ValueError("Unknown booking policy")
    if sorted(order) != list("AABB"):
        raise ValueError("Expected one read and one write for each of A and B")
    seen, rows = {}, []
    for attempt in order:
        key = ids[attempt]
        if attempt not in seen:
            seen[attempt] = key in rows
            action = "read"
            outcome = "found" if seen[attempt] else "empty"
        else:
            action = "write"
            already_booked = seen[attempt] if policy == "separate" else key in rows
            if not already_booked:
                rows.append(key)
            outcome = "skipped" if already_booked else "inserted"
        yield {
            "actor": attempt,
            "action": action,
            "outcome": outcome,
            "held": len(rows),
        }


def reservations(order, policy, *, distinct=False):
    steps = reservation_steps(order, policy, distinct=distinct)
    return list(steps)[-1]["held"]


def booking_retry():
    trace = []
    for order in interleavings():
        trace.append(
            {
                "order": order,
                **{
                    name: reservations(order, name)
                    for name in ("separate", "atomic", "fresh")
                },
                "by_intent": reservations(order, "atomic", distinct=True),
                "by_content": reservations(order, "payload", distinct=True),
            }
        )
    numbers = {
        "schedules": len(trace),
        **{
            f"{p}_duplicates": sum(t[p] > 1 for t in trace)
            for p in ("separate", "atomic", "fresh")
        },
        "independent_bookings": min(t["by_intent"] for t in trace),
        "payload_bookings": max(t["by_content"] for t in trace),
    }
    return Run(numbers, trace)


def inventory(order, retry):
    balance, version = 8, 0
    reads = {}
    stale = 0
    for worker in order:
        if worker not in reads:
            reads[worker] = balance, version
        else:
            old, stamp = reads[worker]
            if stamp != version:
                stale += 1
                if retry:
                    old = balance
            balance = old + {"A": 3, "B": -1}[worker]
            version += 1
    return balance, stale


def concurrent_edits():
    trace = []
    for order in interleavings():
        blind, _ = inventory(order, False)
        guarded, conflicts = inventory(order, True)
        trace.append(
            {"order": order, "blind": blind, "guarded": guarded, "conflicts": conflicts}
        )
    target = 8 + 3 - 1
    return Run(
        {
            "target": target,
            "schedules": len(trace),
            "lost_updates": sum(t["blind"] != target for t in trace),
            "conflict_reads": sum(t["conflicts"] for t in trace),
            "correct_guarded": sum(t["guarded"] == target for t in trace),
            "lowest": min(t["blind"] for t in trace),
            "highest": max(t["blind"] for t in trace),
        },
        trace,
    )


def approval_expiry():
    signed = ("blue room", 3, "draft")
    trace = []
    for delay, room, seats, memo in product(
        (29, 30), ("blue room", "green room"), (3, 4), ("draft", "clean")
    ):
        now = (room, seats, memo)
        current = delay < 30
        material = now[:2] == signed[:2]
        trace.append(
            {
                "age_seconds": delay,
                "request": now,
                "valid": current and material,
                "clock": current,
                "identical": current and now == signed,
                "fields_only": material,
            }
        )
    return Run(
        {
            "variants": len(trace),
            "permitted": sum(t["valid"] for t in trace),
            "clock_overrides": sum(t["clock"] and not t["valid"] for t in trace),
            "snapshot_denials": sum(t["valid"] and not t["identical"] for t in trace),
            "expired_reuse": sum(t["fields_only"] and not t["valid"] for t in trace),
        },
        trace,
    )


def invitation(order, stop):
    room = sent = queued = committed = False
    for index, action in enumerate(order):
        if index == stop:
            break
        if action == "hold":
            room = True
        elif action == "send":
            sent = True
        elif action == "stage":
            queued = True
        elif action == "commit":
            committed = True
    if not committed:
        room = queued = False
    return {"room": room, "notice": sent or queued, "committed": committed}


def rollback():
    trace = [
        {
            "completed_steps": k,
            "early": invitation(["hold", "send", "commit"], k),
            "outbox": invitation(["hold", "stage", "commit"], k),
        }
        for k in range(4)
    ]
    return Run(
        {
            "prefixes": len(trace),
            "aborts": sum(not t["early"]["committed"] for t in trace),
            "stale_invitations": sum(
                t["early"]["notice"] and not t["early"]["room"] for t in trace
            ),
            "outbox_stale": sum(
                t["outbox"]["notice"] and not t["outbox"]["room"] for t in trace
            ),
            "outbox_deliveries": sum(t["outbox"]["notice"] for t in trace),
        },
        trace,
    )


def merge_events(events):
    revisions = {}
    for rev, state in events:
        if rev in revisions and state != revisions[rev]:
            return "review"
        revisions[rev] = state
    return revisions[max(revisions)]


def callback_order():
    events = [(1, "draft"), (2, "confirmed"), (3, "cancelled")]
    trace = []
    for order in permutations(events):
        trace.append(
            {
                "arrival": [n for n, _ in order],
                "last": order[-1][1],
                "ordered": merge_events(order),
                "repeat_old": merge_events((*order, events[1])),
                "conflict": merge_events((*order, (3, "confirmed"))),
            }
        )
    return Run(
        {
            "orders": len(trace),
            "stale": sum(t["last"] != "cancelled" for t in trace),
            "correct": sum(t["ordered"] == "cancelled" for t in trace),
            "repeated_correct": sum(t["repeat_old"] == "cancelled" for t in trace),
            "flagged": sum(t["conflict"] == "review" for t in trace),
        },
        trace,
    )


def quote_prices(revision_aware):
    seen_at = cache_revision = price = None
    for minute in (0, 2, 3, 4, 5, 6, 7, 8, 9, 10):
        change = max(t for t in (0, 2, 6) if t <= minute)
        actual = {0: 12, 2: 9, 6: 14}[change]
        read = (
            seen_at is None
            or minute - seen_at >= 5
            or (revision_aware and cache_revision != change)
        )
        if read:
            seen_at, cache_revision, price = minute, change, actual
        yield {"minute": minute, "price": price, "actual": actual, "fetched": read}


def quote_cache():
    time_only = list(quote_prices(False))
    aware = list(quote_prices(True))
    trace = [
        {
            "minute": t["minute"],
            "actual": t["actual"],
            "ttl": t["price"],
            "revision": r["price"],
            "ttl_read": t["fetched"],
            "revision_read": r["fetched"],
        }
        for t, r in zip(time_only, aware, strict=True)
    ]
    return Run(
        {
            "requests": len(trace),
            "reads": sum(t["ttl_read"] for t in trace),
            "revision_reads": sum(t["revision_read"] for t in trace),
            "ttl_wrong": sum(t["ttl"] != t["actual"] for t in trace),
            "revision_wrong": sum(t["revision"] != t["actual"] for t in trace),
            "largest_error": max(abs(t["ttl"] - t["actual"]) for t in trace),
        },
        trace,
    )


CASES = (
    Case(
        "booking-retry",
        booking_retry,
        "Can retrying a timed-out booking reserve two seats?",
        "In a simulated box office, a timeout hides whether a booking reached the server. The agent retries while the first attempt can still run. Both attempts check for the same intent and then reserve a seat. Preserve that local order but allow either request to reach the desk first.",
        "Of {schedules} possible schedules, {separate_duplicates} produced duplicate reservations when the read and write were separate. An atomic insert with one idempotency key per intent produced duplicates in {atomic_duplicates}. A fresh key on every retry produced duplicates in {fresh_duplicates}. Two intentional purchases with identical details yielded {independent_bookings} bookings by intent and only {payload_bookings} by content.",
        "Track distinct customer decisions as well as network attempts. This simulation assumes the store can enforce uniqueness throughout the retry window.",
    ),
    Case(
        "concurrent-edits",
        concurrent_edits,
        "Where did the missing inventory update go?",
        "Two volunteers edit the same stock counter in a synthetic theatre. It starts at eight. One desk adds three spare chairs while the other removes one. Each reads a balance and writes a new total. The guard checks a version and recalculates only a rejected edit against the latest balance.",
        "The target is {target} chairs. Blind writes lost an update in {lost_updates} of {schedules} legal interleavings, leaving as few as {lowest} or as many as {highest}. The guarded version needed {conflict_reads} fresh reads and reached the target in {correct_guarded} schedules.",
        "Inspect the final inventory alongside both success messages. This guard handles a detected stale write. If a desk loses contact after a successful write, replaying a delta could count it twice.",
    ),
    Case(
        "approval-expiry",
        approval_expiry,
        "Can an old approval cover a changed reservation?",
        "A fictional coordinator approves three blue-room seats for strictly less than 30 seconds. A private memo has no effect on the purchase. At ages 29 and 30, independently vary the room, quantity and memo between their original values and one alternative each.",
        "Exactly {permitted} of {variants} requests met the rule. Checking age alone authorized {clock_overrides} changed purchases. Comparing every field plus age rejected {snapshot_denials} valid edit. Checking only the room and quantity reused {expired_reuse} expired approvals.",
        "Bind confirmation to the agreed fields and expiry. A memo copied to the public ticket would become material and require a different policy. Include the exact boundary second in the test.",
    ),
    Case(
        "partial-rollback",
        rollback,
        "A cancelled room can still have a live invitation",
        "Stop a simulated event agent before work starts, after the room hold, after preparing the notice or just after commit. Release every uncommitted hold. One version sends the invitation immediately. The other records a pending message in a transactional outbox, then dispatches it only after commit.",
        "Across {prefixes} stopping points there were {aborts} aborted bookings. Early delivery left {stale_invitations} invitation to a room with no reservation. The outbox left {outbox_stale} such invitations and delivered {outbox_deliveries} committed notice.",
        "Check the notification log when testing rollback. A restored room count can conceal an irreversible side effect. The dispatcher here runs once to completion. Duplicate delivery after a dispatcher crash needs its own test.",
    ),
    Case(
        "callback-order",
        callback_order,
        "A late callback can reopen a cancelled event",
        "A synthetic service reports draft, confirmed and cancelled as revisions one through three of the same event. Deliver every permutation to a dashboard. Compare last arrival with the highest revision. Repeat with an extra confirmation at revision two and then, separately, a conflicting message at revision three.",
        "Last arrival showed stale status in {stale} of {orders} orders. The revision rule showed cancelled in {correct} orders and stayed correct in {repeated_correct} with the repeated callback. The conflicting revision went to review in {flagged} orders.",
        "Revisions work here because one source assigns a single increasing counter. Two producers with unrelated counters cannot establish the order this way. Keep the conflict visible to an operator.",
    ),
    Case(
        "quote-cache",
        quote_cache,
        "How stale were prices inside a five-minute cache?",
        "A mock box office sets the ticket price to 12, 9 and 14 credits at minutes 0, 2 and 6. Ask at minute 0 and at every minute from 2 through 10. Keep the cached quote until its age reaches five minutes. Compare that policy with one that also checks the current price revision.",
        "The time-based cache used {reads} price reads for {requests} requests and returned {ttl_wrong} wrong prices. The largest error was {largest_error} credits. Revision checks gave {revision_wrong} wrong prices with {revision_reads} price reads.",
        "The revision travels with every request for free in this fixture. If obtaining it requires another call, count that cost before comparing designs. A short time to live still leaves a window for changed quotes.",
    ),
)
