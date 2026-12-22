"""Small counterexamples about reachable controls, attribution and source coverage."""

from collections import Counter, deque

from .model import Case, Run


def route(transitions, allowed):
    queue = deque([("start", [])])
    visited = {"start"}
    while queue:
        here, path = queue.popleft()
        if here == "receipt":
            return path
        for edge, dest in transitions.get(here, {}).items():
            if edge in allowed and dest not in visited:
                visited.add(dest)
                queue.append((dest, path + [edge]))
    return None


def keyboard():
    trace = []
    for variant in ("complete", "focus trap", "inactive button"):
        links = {
            "start": {"tab": "seat", "click": "review"},
            "seat": {"enter": "review", "tab": "start"},
            "review": {
                "tab": "review" if variant == "focus trap" else "confirm",
                "click": "receipt",
            },
            "confirm": {"tab": "review"},
        }
        if variant != "inactive button":
            links["confirm"]["enter"] = "receipt"
        trace.append(
            {
                "variant": variant,
                "transitions": links,
                "pointer": route(links, {"click"}),
                "keys": route(links, {"tab", "enter"}),
            }
        )
    return Run(
        {
            "variants": len(trace),
            "click_success": sum(t["pointer"] is not None for t in trace),
            "keyboard_success": sum(t["keys"] is not None for t in trace),
            "keystrokes": len(trace[0]["keys"]),
            "clicks": len(trace[0]["pointer"]),
        },
        trace,
    )


def accessible_names():
    seats = [
        ("matinee", "A1"),
        ("matinee", "B2"),
        ("matinee", "C3"),
        ("evening", "A1"),
        ("evening", "B2"),
        ("evening", "D4"),
    ]
    trace = []
    for pattern in ("Remove", "Remove {seat}", "Remove {seat} from {show}"):
        names = [pattern.format(show=show, seat=seat) for show, seat in seats]
        multiplicity = Counter(names)
        trace.append(
            {
                "pattern": pattern,
                "names": names,
                "unique": sum(multiplicity[x] == 1 for x in names),
            }
        )
    return Run(
        {
            "buttons": len(seats),
            "action_only": trace[0]["unique"],
            "seat_only": trace[1]["unique"],
            "seat_and_show": trace[2]["unique"],
            "ambiguous_seat": len(seats) - trace[1]["unique"],
        },
        trace,
    )


def citation_scope():
    entries = [
        ("blue", "matinee", "current", 80),
        ("blue", "evening", "proposed", 80),
        ("amber", "evening", "current", 80),
        ("blue", "evening", "current", 65),
        ("blue", "evening", "archived", 80),
    ]
    trace = []
    for room, show, status, seats in entries:
        relevant = (room, show, status) == ("blue", "evening", "current")
        trace.append(
            {
                "gallery": room,
                "show": show,
                "status": status,
                "capacity": seats,
                "blue_evening": relevant,
                "same_number": seats == 80,
                "amber_evening": (room, show, status)
                == ("amber", "evening", "current"),
            }
        )
    return Run(
        {
            "sources": len(trace),
            "numeric_matches": sum(t["same_number"] for t in trace),
            "supported": sum(t["blue_evening"] and t["same_number"] for t in trace),
            "conflicts": sum(t["blue_evening"] and not t["same_number"] for t in trace),
            "current_capacity": next(t["capacity"] for t in trace if t["blue_evening"]),
            "amber_support": sum(
                t["amber_evening"] and t["same_number"] for t in trace
            ),
        },
        trace,
    )


def mirrored_reports():
    pages = [
        ("kiosk", "bulletin", True),
        ("marquee", "bulletin", True),
        ("newsletter", "bulletin", True),
        ("desk log", "desk", False),
        ("stage log", "stage", False),
    ]
    trace = [{"page": p, "origin": source, "open": value} for p, source, value in pages]
    accounts = {}
    for t in trace:
        name = t["origin"]
        if accounts.setdefault(name, t["open"]) != t["open"]:
            raise ValueError("Conflicting copies of the same report")
    return Run(
        {
            "pages": len(trace),
            "positive_pages": sum(t["open"] for t in trace),
            "origins": len(accounts),
            "positive_origins": sum(accounts.values()),
            "negative_origins": sum(not value for value in accounts.values()),
        },
        trace,
    )


def coverage():
    # Each entry is an ordered list. Duplicated evidence offers no new relation.
    examples = {
        "dance": (["room", "room", "door"], {"room", "door"}),
        "poetry": (["room", "door", "room"], {"room", "door"}),
        "film": (["door", "door", "room"], {"room", "door"}),
        "puppets": (["room", "door", "detour"], {"room", "door", "detour"}),
    }
    trace = []
    for event, (ranked, needs) in examples.items():
        diverse = list(dict.fromkeys(ranked))[:2]
        trace.append(
            {
                "event": event,
                "required": sorted(needs),
                "ranked": ranked,
                "any_required": ranked[0] in needs,
                "complete_top_two": needs <= set(ranked[:2]),
                "complete_diverse": needs <= set(diverse),
                "complete_three": needs <= set(ranked),
            }
        )
    return Run(
        {
            "events": len(trace),
            **{
                k: sum(t[k] for t in trace)
                for k in (
                    "any_required",
                    "complete_top_two",
                    "complete_diverse",
                    "complete_three",
                )
            },
        },
        trace,
    )


def convert(value, unit, *, max_minutes=12):
    scale = {"minutes": 60, "seconds": 1}.get(unit)
    if scale is None:
        return None
    return value * scale <= max_minutes * 60


def units():
    inputs = [
        (5, "minutes"),
        (12, "minutes"),
        (14, "minutes"),
        (480, "seconds"),
        (720, "seconds"),
        (900, "seconds"),
        (8, None),
    ]
    trace = [
        {
            "reported": value,
            "unit": unit,
            "raw_fits": value <= 12,
            "checked_fits": convert(value, unit),
        }
        for value, unit in inputs
    ]
    return Run(
        {
            "typed": sum(t["unit"] is not None for t in trace),
            "fits": sum(t["checked_fits"] is True for t in trace),
            "false_rejections": sum(
                t["checked_fits"] is True and not t["raw_fits"] for t in trace
            ),
            "unknown": sum(t["checked_fits"] is None for t in trace),
            "unjustified_acceptance": sum(
                t["checked_fits"] is None and t["raw_fits"] for t in trace
            ),
        },
        trace,
    )


CASES = (
    Case(
        "keyboard-paths",
        keyboard,
        "Can a keyboard user reach the booking receipt?",
        "A simulated checkout has three versions. The first supports both input methods. Click a seat and then Confirm, or use Tab and Enter to select the seat and repeat those keys to confirm. The second version traps keyboard focus in review. The third lets focus reach Confirm but ignores Enter. Search each interface graph from the start screen to a receipt.",
        "The pointer completed {click_success} of {variants} checkouts. The keyboard completed {keyboard_success}. On the working screen the shortest paths took {keystrokes} keystrokes and {clicks} clicks.",
        "Test reachability from a fresh page for each input method. Loops never count as progress. This small graph models two keyboard failures. Real pages need checks for visible focus, other shortcuts and assistive technology.",
    ),
    Case(
        "accessible-names",
        accessible_names,
        "Which Remove button belongs to the evening show?",
        "A mock ticket cart has matinee seats A1, B2 and C3, plus evening seats A1, B2 and D4. Give an agent only each button's accessible name. Require exactly one match for the requested button. Compare the action label alone, the action with seat and the action with both seat and performance.",
        "Of {buttons} buttons, only {action_only} were uniquely identifiable by action alone. Adding the seat identified {seat_only}, leaving {ambiguous_seat} ambiguous. Including the show identified {seat_and_show}.",
        "Abstain when multiple controls have the same name in the available context. A screen reader with access to labelled sections might have more context. The fixture isolates what a name-only tool can see.",
    ),
    Case(
        "citation-scope",
        citation_scope,
        "Does the cited capacity apply to this gallery tonight?",
        "A synthetic claim says the blue gallery currently admits 80 people for the evening show. Retrieve a matinee listing, a proposed increase, an amber gallery listing, the current evening record and an archived record. Check the gallery, performance and status before comparing capacities.",
        "Of {sources} records, {numeric_matches} mentioned 80. Exactly {supported} supported the full claim. The applicable record gave {current_capacity} places, leaving {conflicts} direct contradiction. Switching the claim to the amber gallery yielded {amber_support} supporting record.",
        "A verified query identifies the source that was returned. A matching number can belong to another event. Request the current record for the exact performance and preserve any disagreement in the answer.",
    ),
    Case(
        "mirrored-reports",
        mirrored_reports,
        "How many sources independently reported an open door?",
        "A kiosk, marquee and newsletter copy one fictional bulletin saying the stage door is open. The desk log and stage log each report closed from their own observations. Compare a majority by published page with a majority after grouping the pages by original report.",
        "The open claim appears on {positive_pages} of {pages} pages. Of {origins} distinct sources, {positive_origins} called the door open and {negative_origins} called it closed. Grouping mirrored copies reverses the vote.",
        "Check provenance before counting corroboration. Distinct origin labels still cannot prove that observers worked independently or that the door is actually closed. Resolve the time and location of each observation.",
    ),
    Case(
        "source-coverage",
        coverage,
        "A relevant first hit can still leave a route incomplete",
        "For four simulated events an agent needs a room assignment and the correct entrance. One route also needs a detour notice. Each source gives one fact. Two rankings start with duplicate facts. Compare the two highest hits with a selector that skips repeated facts while reading the same three hits.",
        "The first hit was relevant for {any_required} of {events} routes. The top two supplied every required fact for {complete_top_two}. Using two distinct facts covered {complete_diverse}. Allowing three sources covered {complete_three}.",
        "Score complete evidence chains before asking whether an answer is correct. Even a perfect selector cannot fit the detour into two single-fact slots. This selector has trusted fact labels, which real document searches may lack.",
    ),
    Case(
        "duration-units",
        units,
        "Will the tool's duration fit a twelve-minute interval?",
        "A synthetic changeover can use at most twelve minutes. Tools return 5, 12 and 14 minutes, plus 480, 720 and 900 seconds. Another reply says 8 with no unit. Compare a raw number check against 12 with a unit-aware conversion to seconds, including the exact boundary.",
        "Of {typed} replies with units, {fits} fit. A raw comparison wrongly rejected {false_rejections} valid intervals. The converter left {unknown} result unresolved. The raw check accepted {unjustified_acceptance} duration without a unit.",
        "Keep the unit in the tool contract. A successful numeric parse alone cannot tell seconds from minutes. Treating an absent unit as a default requires evidence that the provider guarantees that default.",
    ),
)
