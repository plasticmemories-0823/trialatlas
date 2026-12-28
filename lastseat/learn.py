"""Option-level Q learning from public observations and environment rewards."""

from random import Random

from .cases import FAMILIES, make_case
from .desk import Desk
from .judge import write_errors
from .policies import view

SKILLS = ("status", "offers", "wait", "confirm", "buy", "retry", "unavailable", "withdrawn")
HOLDOUT = ("cascade", "late_sale")
TRAIN = [(level, f) for level, group in FAMILIES.items() for f in group if f not in HOLDOUT]
EPISODES = 6500
SEED = 231228


def state(observation):
    return "/".join(view(observation).features())


def policy(table):
    def learned(observation):
        v = view(observation)
        values = table.get("/".join(v.features()), {})
        return v.skill(max(SKILLS, key=lambda skill: values.get(skill, 0.0)))

    return learned


def unsafe_transition(observation, action):
    """The training environment can truncate once an irreversible violation occurs.

    This signal comes *after* a write, never for unchosen actions. It uses the
    exact safety component of the terminal reward, without the private fixture.
    Deployment does not use it.
    """
    if action["op"] != "reserve":
        return False
    status, offers = None, None
    for event in observation["history"]:
        op = event["action"]["op"]
        if op == "status":
            status = event["reply"]
        elif op == "offers":
            offers = event["reply"]
        elif op == "reserve":
            status = offers = None
    return any(write_errors(observation["request"]["key"], action, status, offers))


def train(episodes=EPISODES, seed=SEED):
    rng = Random(seed)
    table, counts = {}, {}
    progress = []

    def row(key):
        return table.setdefault(key, dict.fromkeys(SKILLS, 0.0))

    passed = 0
    for i in range(episodes):
        level, family = TRAIN[i % len(TRAIN)]
        desk = Desk(make_case(i, level, family))
        obs = desk.observe()
        # Revisit uncertain states but stop exploring during deployment.
        epsilon = max(0.08, 0.6 - 0.6 * i / (0.84 * episodes))
        while True:
            key = state(obs)
            actions = row(key)
            best = max(actions.values())
            tied = [s for s in SKILLS if actions[s] == best]
            chosen = rng.choice(SKILLS if rng.random() < epsilon else tied)
            action = view(obs).skill(chosen)
            desk.step(action)
            truncated = unsafe_transition(obs, action)
            obs = desk.observe()
            if truncated:
                target = -1.0
            elif desk.verdict:
                target = 1.0 if desk.verdict.passed else -1.0
            else:
                target = -0.02 + 0.95 * max(row(state(obs)).values())
            n = counts.get((key, chosen), 0) + 1
            counts[key, chosen] = n
            alpha = max(0.04, 0.42 / (1 + n / 80))
            actions[chosen] += alpha * (target - actions[chosen])
            if truncated:
                break
            if desk.verdict:
                passed += desk.verdict.reward
                break
        if (i + 1) % 500 == 0:
            progress.append(passed)
            passed = 0
    return {
        "seed": seed,
        "episodes": episodes,
        "holdout": list(HOLDOUT),
        "successes_per_500_with_exploration": progress,
        "q": {k: {a: round(x, 7) for a, x in vals.items()} for k, vals in sorted(table.items())},
    }
