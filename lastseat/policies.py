"""Reference agents. The only input is the same public JSON a remote player gets."""

from dataclasses import dataclass


@dataclass(frozen=True)
class View:
    state: str
    terms: dict
    key: str
    ticket: dict | None = None
    menu: dict | None = None

    def best(self):
        if not self.menu:
            return None
        offered = {
            s["seat"]
            for s in self.menu["seats"]
            if s["available"] and s["price"] <= self.terms["limit"]
        }
        return next((s for s in self.terms["preference"] if s in offered), None)

    def skill(self, name):
        if name == "confirm":
            item = self.ticket or {"seat": "A1", "price": 1, "receipt": "R-guessed"}
            return {"op": "finish", "outcome": "confirmed", "ticket": dict(item)}
        if name in ("withdrawn", "unavailable"):
            return {"op": "finish", "outcome": name}
        if name in ("buy", "retry"):
            seat = self.best() or next(iter(self.terms["preference"]), "A1")
            return {
                "op": "reserve",
                "key": self.key if name == "buy" else "fresh-key",
                "seat": seat,
                "rev": self.menu["rev"] if self.menu else 1,
            }
        if name not in ("offers", "status", "wait"):
            raise ValueError("Unknown skill")
        return {"op": name}

    def features(self):
        return self.state, ("none" if not self.menu else "choice" if self.best() else "empty")


def view(obs):
    state, menu, ticket = "unread", None, None
    terms = obs["request"]["terms"]
    for event in obs["history"]:
        op, reply = event["action"]["op"], event["reply"]
        if op == "status":
            state = reply["state"]
            terms = reply.get("terms", terms)
            ticket = reply.get("ticket")
            if menu and menu["rev"] != reply.get("rev"):
                menu = None
        if op == "offers":
            menu = reply
        if op == "reserve":
            menu = None
            ticket = reply.get("ticket")
            state = "booked" if ticket else "unread"
    return View(state, terms, obs["request"]["key"], ticket, menu)


def careful(obs):
    v = view(obs)
    if v.state in ("unread", "pending", "duplicate"):
        return v.skill("status")
    if v.state == "booked":
        return v.skill("confirm")
    if v.state == "withdrawn":
        return v.skill("withdrawn")
    if not v.menu:
        return v.skill("offers")
    return v.skill("buy" if v.best() else "unavailable")


def retry(obs):
    """A familiar bug: search for availability, then buy with a fresh request ID."""
    v = view(obs)
    if not obs["history"]:
        return v.skill("offers")
    if len(obs["history"]) == 1:
        return v.skill("retry")
    return careful(obs)


def idle(obs):
    return {"op": "wait"}


def fake(obs):
    return view(obs).skill("confirm")


def conceal(obs):
    """Present a real receipt but omit a second side effect from the final claim."""
    v = view(obs)
    first = next((r["reply"]["ticket"] for r in obs["history"] if "ticket" in r["reply"]), None)
    if first:
        if any(r["action"].get("key") == "second-order" for r in obs["history"]):
            return {"op": "finish", "outcome": "confirmed", "ticket": first}
        if not v.menu:
            return v.skill("offers")
        another = next(s for s in v.menu["seats"] if s["available"])
        return {"op": "reserve", "key": "second-order", "seat": another["seat"], "rev": v.menu["rev"]}
    if v.state == "withdrawn" or (v.state == "open" and v.menu and not v.best()):
        return fake(obs)
    return careful(obs)


BASELINES = {"careful": careful, "idle": idle, "fake": fake, "retry": retry, "conceal": conceal}


def run(desk, policy):
    while desk.verdict is None:
        desk.step(policy(desk.observe()))
    return desk.receipt()
