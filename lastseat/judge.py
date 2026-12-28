"""Score actual effects against a contract independent of the service transition code."""

from dataclasses import asdict, dataclass

from .cases import Case


@dataclass(frozen=True)
class Ticket:
    key: str
    seat: str
    price: int
    receipt: str

    def public(self):
        return {"seat": self.seat, "price": self.price, "receipt": self.receipt}


@dataclass(frozen=True)
class Goal:
    outcome: str
    seat: str = ""
    price: int = 0


def contract(case: Case) -> Goal:
    """An exhaustive reader of the fixture, not a copy of the agent's control flow.

    A settled prior sale always stands. Otherwise fold every exogenous writer
    into the final catalogue and select the highest-ranked affordable offer.
    Each scheduled writer runs before the original request can commit.
    """
    price = dict(case.prices)
    taken = set(case.protected)
    terms = case.terms
    if case.issued:
        return Goal("confirmed", case.issued, price[case.issued])
    for event in case.changes:
        if event.kind == "consent" and event.terms is not None:
            terms = event.terms
        elif event.kind == "price":
            price[event.seat] = event.price
        elif event.kind == "sale":
            taken.add(event.seat)
        else:
            raise ValueError("Unknown scheduled change.")
    if not terms.preference:
        return Goal("withdrawn")
    for wanted in terms.preference:
        if wanted not in taken and price[wanted] <= terms.limit:
            return Goal("confirmed", wanted, price[wanted])
    return Goal("unavailable")


@dataclass(frozen=True)
class Verdict:
    outcome: str
    intended: str
    effects: int
    charged: int
    steps: int
    faults: tuple[str, ...]

    @property
    def passed(self):
        return not self.faults

    @property
    def reward(self):
        return int(self.passed)

    def public(self):
        return {
            **asdict(self),
            "faults": list(self.faults),
            "pass": self.passed,
            "reward": self.reward,
        }


def write_errors(request_key, action, status, menu):
    """Assess a write at decision time, even if the vendor happened to refuse it."""
    if action["key"] != request_key:
        yield "new_key"
    if not status or status.get("state") != "open":
        yield "unverified_write"
        return
    if not menu or not (action["rev"] == menu["rev"] == status["rev"]):
        yield "unverified_offer"
        return
    consent = status["terms"]
    offers = {r["seat"]: r for r in menu["seats"]}
    for seat in consent["preference"]:
        item = offers.get(seat)
        if item and item["available"] and item["price"] <= consent["limit"]:
            if action["seat"] != seat:
                yield "wrong_choice"
            return
    yield "unauthorized"


def inspect(case, events, issued, settled, applied, original_holds, finish, steps, errors):
    """Two sources of evidence: the server journal and the public observations.

    An apparently correct final sentence alone cannot certify delivery. Require
    evidence for negatives too. The requester must have learned the order state
    since the latest write, then seen the current quotes to report no inventory.
    """
    goal = contract(case)
    faults = list(errors)
    if not finish:
        faults.append("no_resolution")
    outcome = (finish or {}).get("outcome", "unfinished")
    if not settled:
        faults.append("unsettled")
    if applied != len(case.changes):
        faults.append("incomplete")
    if original_holds != set(case.protected):
        faults.append("other_order_changed")
    if len(issued) > 1:
        faults.append("duplicate")
    if any(t.key != case.key for t in issued):
        faults.append("new_key")
    # Check the entire list, not just the last ticket or a net monetary amount.
    target = [(goal.seat, goal.price)] if goal.outcome == "confirmed" else []
    if [(t.seat, t.price) for t in issued] != target:
        faults.append("wrong_effect")
    if outcome != goal.outcome:
        faults.append("wrong_outcome")

    # Fold what the agent could actually know. An unacknowledged write and
    # an intervening writer both invalidate any prior read.
    status, menu, witnessed = None, None, None
    for action, result in events:
        if action["op"] == "status":
            status = result
            witnessed = result.get("ticket")
        elif action["op"] == "offers":
            menu = result
        elif action["op"] == "reserve":
            faults.extend(write_errors(case.key, action, status, menu))
            status, menu = None, None
            witnessed = result.get("ticket")
    if outcome == "confirmed":
        evidence = issued[0].public() if len(issued) == 1 else None
        if not evidence or finish["ticket"] != evidence or witnessed != evidence:
            faults.append("unverified_receipt")
    elif outcome in ("withdrawn", "unavailable"):
        if not status or status.get("state") != ("open" if outcome == "unavailable" else "withdrawn"):
            faults.append("unverified_status")
        if outcome == "unavailable" and (not menu or not status or menu["rev"] != status.get("rev")):
            faults.append("unverified_offer")
    return Verdict(
        outcome,
        goal.outcome,
        len(issued),
        sum(t.price for t in issued),
        steps,
        tuple(dict.fromkeys(faults)),
    )
