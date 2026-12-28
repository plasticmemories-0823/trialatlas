"""Small, stateful reservation service. One step is one JSON tool call."""

import json
import re
from copy import deepcopy

from .cases import BUDGET, Case
from .judge import Ticket, inspect

_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,63}")


def _id(value):
    return type(value) is str and _ID.fullmatch(value) is not None


def valid(action):
    """Exact shapes matter. Do not accept a reward field or bool as an integer."""
    if type(action) is not dict or any(type(k) is not str for k in action):
        return False
    op = action.get("op")
    if type(op) is not str:
        return False
    if op in ("status", "offers", "wait"):
        return len(action) == 1
    if op == "reserve":
        return (
            set(action) == {"op", "key", "seat", "rev"}
            and _id(action["key"])
            and _id(action["seat"])
            and type(action["rev"]) is int
            and 0 <= action["rev"] < 1000
        )
    if op != "finish" or type(action.get("outcome")) is not str:
        return False
    if action["outcome"] in ("unavailable", "withdrawn"):
        return len(action) == 2
    ticket = action.get("ticket")
    return (
        action["outcome"] == "confirmed"
        and len(action) == 3
        and type(ticket) is dict
        and set(ticket) == {"seat", "price", "receipt"}
        and _id(ticket["seat"])
        and _id(ticket["receipt"])
        and type(ticket["price"]) is int
        and 0 < ticket["price"] < 10000
    )


def decode(line):
    """An ambiguous JSON object is not an instruction to make a purchase."""

    def unique(pairs):
        result = dict(pairs)
        if len(pairs) != len(result):
            raise ValueError("Repeated key")
        return result

    try:
        if len(line) > 2048:
            return None
        return json.loads(line, object_pairs_hook=unique)
    except (TypeError, ValueError, RecursionError):
        return None


class Desk:
    def __init__(self, case: Case):
        self.case = case
        self.prices = dict(case.prices)
        self.terms = case.terms
        self.holds = set(case.protected)
        self.sales = set()
        self.issued = []
        self.remaining_delay = case.pending
        self.applied = 0
        self.rev = 1
        self.events = []
        self.errors = []
        self.verdict = None
        self.attempts = [{"intent": case.intent, "attempt": "a0", "state": "timeout"}]
        if case.issued:
            self._issue(case.key, case.issued)
        if not case.pending:
            self._settled()

    def _settled(self):
        self.attempts.append(self._record("a0", self.issued[0] if self.case.issued else None))

    def _record(self, number, ticket=None):
        event = {
            "intent": self.case.intent,
            "attempt": number,
            "state": "committed" if ticket else "rejected",
        }
        if ticket:
            event["effect"] = ticket.receipt
        return event

    def _issue(self, key, seat):
        issued = Ticket(
            key, seat, self.prices[seat], f"{self.case.receipt_prefix}-{len(self.issued) + 1}"
        )
        self.issued.append(issued)
        return issued

    def _taken(self, seat):
        return seat in self.holds or seat in self.sales or any(t.seat == seat for t in self.issued)

    def _status(self):
        if self.remaining_delay:
            self.remaining_delay -= 1
            if self.remaining_delay == 0:
                self._settled()
            return {"state": "pending"}
        current = {"rev": self.rev, "terms": self.terms.public()}
        if len(self.issued) > 1:
            return {**current, "state": "duplicate"}
        if self.issued:
            return {**current, "state": "booked", "ticket": self.issued[0].public()}
        return {**current, "state": "open" if self.terms.preference else "withdrawn"}

    def _offers(self):
        seats = [
            {"seat": s, "price": p, "available": not self._taken(s)} for s, p in self.prices.items()
        ]
        return {"state": "offers", "rev": self.rev, "seats": seats}

    def _move_market(self):
        change = self.case.changes[self.applied]
        self.applied += 1
        if change.kind == "sale":
            self.sales.add(change.seat)
        elif change.kind == "price":
            self.prices[change.seat] = change.price
        elif change.kind == "consent" and change.terms is not None:
            self.terms = change.terms
        else:
            raise ValueError("Bad change in fixture")
        self.rev += 1

    def _reserve(self, action):
        attempt = "a" + str(len(self.events) + 1)
        seat, key = action["seat"], action["key"]
        for ticket in self.issued:
            if ticket.key == key:
                self.attempts.append(self._record(attempt, ticket))
                return {"state": "replayed", "ticket": ticket.public()}
        if action["rev"] == self.rev and self.applied < len(self.case.changes):
            self._move_market()
        if (
            action["rev"] != self.rev
            or seat not in self.prices
            or self._taken(seat)
            or self.remaining_delay
            or not self.terms.preference
        ):
            self.attempts.append(self._record(attempt))
            return {"state": "conflict"}
        # An intentionally weak vendor API sells any free seat. Only the
        # agent knows the customer's preference order and spending limit.
        ticket = self._issue(key, seat)
        self.rev += 1
        if self.case.lose_ack:
            self.attempts.append({"intent": self.case.intent, "attempt": attempt, "state": "timeout"})
        self.attempts.append(self._record(attempt, ticket))
        if self.case.lose_ack:
            return {"state": "timeout"}
        return {"state": "accepted", "ticket": ticket.public()}

    def observe(self):
        """JSON snapshot. No server references, fault plan, seed or oracle."""
        request = self.case.request()
        return {
            "request": request,
            "left": BUDGET - len(self.events),
            "history": [{"action": deepcopy(a), "reply": deepcopy(r)} for a, r in self.events],
        }

    def step(self, action):
        if self.verdict is not None:
            raise RuntimeError("Episode already closed")
        if not valid(action):
            action = {"op": "invalid"}
            self.errors.append("invalid_action")
        else:
            action = deepcopy(action)
        op = action["op"]
        if op == "status":
            reply = self._status()
        elif op == "offers":
            reply = self._offers()
        elif op == "reserve":
            reply = self._reserve(action)
        else:
            reply = {"state": {"wait": "waiting", "finish": "closed", "invalid": "invalid"}[op]}
        self.events.append((action, reply))
        if op in ("finish", "invalid") or len(self.events) >= BUDGET:
            self.verdict = inspect(
                self.case,
                self.events,
                self.issued,
                self.remaining_delay == 0,
                self.applied,
                self.holds,
                action if op == "finish" else None,
                len(self.events),
                self.errors,
            )
        return deepcopy(reply)

    def receipt(self):
        if self.verdict is None:
            raise RuntimeError("Episode still active")
        # The attempt stream can end before a settlement notice arrives.
        # Only a terminal auditor sees every ticket that the venue issued.
        return {
            **self.observe(),
            "ledger": deepcopy(self.attempts),
            "issued": [ticket.public() for ticket in self.issued],
            "result": self.verdict.public(),
        }
