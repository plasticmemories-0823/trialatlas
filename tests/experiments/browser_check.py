"""Optional Playwright sweep of the standalone local exhibit. No server is needed."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from experiments.desk import PAGE, POLICIES, library, runs


def inspect_frame(page, steps, index):
    visible = page.evaluate("""() => ({
      progress: document.getElementById('progress').textContent,
      count: parseInt(document.getElementById('quantity').textContent,10),
      actors: [...document.querySelectorAll('.chair[data-held=yes] .badge text')].map(t=>t.textContent),
      current: [...document.querySelectorAll('.event')].findIndex(e=>e.getAttribute('aria-current')==='step')+1,
      prev: !document.getElementById('prev').disabled,
      next: !document.getElementById('next').disabled,
      order: [...document.querySelectorAll('.event .dot')].map(t=>t.textContent).join(''),
      overflow: document.documentElement.scrollWidth>innerWidth
    })""")
    expected = {
        "progress": f"Step {index} / 4",
        "count": steps[index - 1]["held"] if index else 0,
        "actors": [s["actor"] for s in steps[:index] if s["outcome"] == "inserted"],
        "current": index,
        "prev": index > 0,
        "next": index < 4,
        "order": "".join(s["actor"] for s in steps),
        "overflow": False,
    }
    if visible != expected:
        raise AssertionError((visible, expected))


def exercise(page, width, height):
    page.set_viewport_size({"width": width, "height": height})
    trials = runs()
    frames = 0
    for policy_index, policy in enumerate(POLICIES):
        page.locator("#policies label").nth(policy_index).click()
        duplicate_count = sum(t[policy][-1]["held"] > 1 for t in trials.values())
        if (
            page.locator("#summary").inner_text()
            != f"{duplicate_count} of 6 hold two seats"
        ):
            raise AssertionError("Incorrect summary")
        for index, case in enumerate(trials.values()):
            page.locator("#orders label").nth(index).click()
            page.locator("#reset").click()
            inspect_frame(page, case[policy], 0)
            frames += 1
            for tick in range(1, 5):
                page.locator(".event").nth(tick - 1).click()
                inspect_frame(page, case[policy], tick)
                frames += 1

    for index, label in enumerate(("Supported", "Contradicted", "Abstain")):
        page.locator("#claims label").nth(index).click()
        if page.locator("#decision-label").inner_text() != label:
            raise AssertionError(label)
    page.locator("summary").click()
    if not page.locator("#pin").is_visible():
        raise AssertionError("Reproduction notes did not open")
    page.locator("summary").click()
    for index, card in enumerate(library()):
        if index % 6 == 0:
            page.locator("#group label").nth(index // 6).click()
        if page.locator("#select-trial").is_visible():
            page.locator("#select-trial").select_option(str(index))
        else:
            page.locator("#library-titles button").nth(index % 6).click()
        for field in ("title", "setup", "result", "boundary"):
            if page.locator("#trial-" + field).text_content() != card[field]:
                raise AssertionError((card["slug"], field))
        if page.evaluate("document.documentElement.scrollWidth>innerWidth"):
            raise AssertionError(("overflow", width, card["slug"]))
    return frames


def keyboard_and_replay(page):
    page.reload()
    policy = page.locator("#policies input").first
    policy.focus()
    page.keyboard.press("ArrowRight")
    if not page.locator("#policies input").nth(1).is_checked():
        raise AssertionError("Policy selection failed by keyboard")
    inspect_frame(page, runs()["ABAB"]["atomic"], 4)
    page.locator("#prev").focus()
    page.keyboard.press("Enter")
    inspect_frame(page, runs()["ABAB"]["atomic"], 3)
    page.locator("#next").focus()
    page.keyboard.press("Space")
    inspect_frame(page, runs()["ABAB"]["atomic"], 4)
    page.locator("#play").click()
    page.wait_for_function(
        "document.getElementById('progress').textContent==='Step 1 / 4'"
    )
    page.locator("#play").click()
    if page.locator("#play").inner_text() != "Resume":
        raise AssertionError("Pause failed")
    page.wait_for_timeout(1500)
    inspect_frame(page, runs()["ABAB"]["atomic"], 1)
    page.locator("#play").click()
    page.wait_for_function("document.getElementById('play').textContent==='Replay'")
    inspect_frame(page, runs()["ABAB"]["atomic"], 4)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--executable",
        type=Path,
        help="Optional path to an installed Chromium browser.",
    )
    args = parser.parse_args()
    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=str(args.executable) if args.executable else None,
            headless=True,
            args=[
                "--disable-background-networking",
                "--disable-extensions",
                "--disable-component-update",
                "--disable-sync",
                "--no-first-run",
                "--disable-gpu",
                "--renderer-process-limit=1",
            ],
        )
        context = browser.new_context(
            offline=True,
            service_workers="block",
            reduced_motion="reduce",
            locale="en-US",
        )
        try:
            page = context.new_page()
            page.set_default_timeout(12_000)
            page.on("pageerror", lambda error: problems.append(str(error)))
            page.on(
                "request",
                lambda request: (
                    problems.append("Unexpected request")
                    if not request.url.startswith("file:")
                    else None
                ),
            )
            page.goto(PAGE.as_uri())
            widths = [(1440, 900), (960, 740), (768, 900), (390, 844), (320, 735)]
            frames = sum(exercise(page, w, h) for w, h in widths)
            keyboard_and_replay(page)
            if problems:
                raise AssertionError(problems)
            print(
                json.dumps(
                    {
                        "widths": [w for w, h in widths],
                        "frames": frames,
                        "card_views": len(widths) * len(library()),
                        "claim_views": len(widths) * 3,
                        "keyboard": True,
                        "play_pause_resume": True,
                        "external_requests": 0,
                    }
                )
            )
        finally:
            context.close()
            browser.close()


if __name__ == "__main__":
    main()
