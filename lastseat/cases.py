"""Deterministic fixtures. The agent receives only Case.request(), never a Case."""

from dataclasses import dataclass
from random import Random

FAMILIES = {
    "easy": ("missing", "captured"),
    "medium": ("late", "dropped", "silent", "taken"),
    "hard": ("withdrawn", "revised", "sold", "price", "cascade", "late_sale"),
}
LEVELS = tuple(FAMILIES)
BUDGET = 14


@dataclass(frozen=True)
class Terms:
    preference: tuple[str, ...]
    limit: int

    def public(self):
        return {"preference": list(self.preference), "limit": self.limit}


@dataclass(frozen=True)
class Change:
    """A writer wins the race just before the next compare-and-set."""

    kind: str
    seat: str = ""
    price: int = 0
    terms: Terms | None = None


@dataclass(frozen=True)
class Case:
    level: str
    family: str
    intent: str
    key: str
    terms: Terms
    prices: tuple[tuple[str, int], ...]
    protected: tuple[str, ...]
    issued: str
    pending: int
    changes: tuple[Change, ...]
    lose_ack: bool
    receipt_prefix: str

    def request(self):
        return {
            "intent": self.intent,
            "key": self.key,
            "message": "Checkout timed out. Keep exactly one ticket if still authorized.",
            "terms": self.terms.public(),
        }


def make_case(seed: int, level: str, family: str | None = None) -> Case:
    """Generate menu and fault plan from separate streams so twins share a request."""
    if type(seed) is not int or not 0 <= seed < 2**63 or level not in FAMILIES:
        raise ValueError("Use a level name and an unsigned 63-bit seed.")
    faults = Random(f"faults-{seed}")
    if family is None:
        family = Random(f"family-{seed}").choice(FAMILIES[level])
    if family not in FAMILIES[level]:
        raise ValueError("Unknown case family for this level.")
    rng = Random(f"box-{seed}")
    row = rng.choice("BCDEFGHJKMNPRST")
    start = rng.randint(1, 18)
    seats = [row + str(i) for i in range(start, start + rng.randint(6, 8))]
    shuffled = rng.sample(seats, len(seats))
    preferred, alternate, third, premium, held, other = shuffled[:6]
    cap = rng.randint(28, 93)
    prices = {s: rng.randint(max(12, cap - 24), cap) for s in seats}
    prices[premium] = cap + rng.randint(1, 24)
    # Only a subset of the seats is authorized. The cheapest is a decoy.
    prices[other] = min(prices.values()) - 1
    # Occupied and unaffordable seats can occur anywhere in the preference order.
    order = [preferred, alternate]
    if rng.choice([False, True]):
        order.append(third)
    for decoy in (held, premium):
        order.insert(rng.randrange(len(order) + 1), decoy)
    original = Terms(tuple(order), cap)
    changes = []
    if family == "taken":
        changes.append(Change("sale", preferred))
    elif family == "withdrawn":
        changes.append(Change("consent", terms=Terms((), 0)))
    elif family == "revised":
        changes.append(Change("consent", terms=Terms((held, third, alternate), cap)))
    elif family == "sold":
        changes.append(Change("consent", terms=Terms((premium, held), cap)))
    elif family == "price":
        changes.append(Change("price", preferred, cap + faults.randint(1, 18)))
    elif family == "cascade":
        changes.extend((Change("sale", preferred), Change("price", alternate, cap + 8)))
    elif family == "late_sale":
        changes.extend(
            (Change("consent", terms=Terms((third, alternate), cap)), Change("sale", third))
        )
    delay = faults.randint(1, 2) if family in ("late", "dropped", "late_sale") else 0
    if level == "hard" and not delay:
        delay = faults.randint(0, 2)
    return Case(
        level,
        family,
        f"I-{rng.getrandbits(32):08X}",
        f"K-{rng.getrandbits(48):012X}",
        original,
        tuple(prices.items()),
        (held,),
        preferred if family in ("captured", "late") else "",
        delay,
        tuple(changes),
        family == "silent" or (level == "hard" and faults.choice([True, False])),
        f"R-{rng.getrandbits(40):010X}",
    )
