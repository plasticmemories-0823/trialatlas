"""Build an offline comparison of the archived TrialAtlas reader runs."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
REPORT = HERE.parents[1] / "migration/report.json"
PAGE = HERE.parent / "reader-lab.html"


def relative(path):
    """Only link to files in the accompanying repository."""
    if not isinstance(path, str) or not path or any(c in path for c in "\\%:#?"):
        raise ValueError("Expected a repository-relative file")
    if urlsplit(path).path != path or set(path.split("/")) & {"", ".", ".."}:
        raise ValueError("Unexpected link path")


def validate(data):
    if data["schema"] != "trialatlas-reader-audit-v1" or not data["rows"]:
        raise ValueError("Expected TrialAtlas reader audit rows")
    cards = data["cards"]
    for card in cards.values():
        relative(card["file"])
    seen = set()
    for row in data["rows"]:
        key = row["panel"], row["id"]
        if key in seen or key[0] not in ("proof", "evaluation"):
            raise ValueError("Unknown collection or repeated record")
        seen.add(key)
        relative(row["bundle"])
        if row["changed"] != (row["original"] != row["literal"]):
            raise ValueError("Query change does not match its label")
        if row["changed"]:
            relative(row["compatBundle"])
            if not row["newReceipt"] or row["newReceipt"] == row["oldReceipt"]:
                raise ValueError("A fresh search needs its own receipt")
        elif row["portable"] != row["after"]:
            raise ValueError("Unexpected results for an unchanged question")
        for field in ("archived", "after", "portable"):
            hits = row[field]
            if len(hits) > row["limit"] or len(set(hits)) != len(hits) or set(hits) - cards.keys():
                raise ValueError("Out-of-range or unrecognized passage")


def source_hash(text):
    raw = hashlib.sha256(text.encode("utf-8")).digest()
    return "'sha256-" + base64.b64encode(raw).decode("ascii") + "'"


def render(report=REPORT):
    data = json.loads(report.read_bytes())
    validate(data)
    page = (HERE / "page.html").read_text(encoding="utf-8")
    css = (HERE / "main.css").read_text(encoding="utf-8")
    js = (HERE / "main.js").read_text(encoding="utf-8")
    if "</script" in js.lower() or "</style" in css.lower():
        raise ValueError("Unexpected closing tag")
    policy = (
        "default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; "
        "img-src data:; style-src " + source_hash(css) + "; script-src " + source_hash(js)
    )
    # Keep data inert even if a future recorded question contains HTML.
    value = json.dumps(data, ensure_ascii=True, separators=(",", ":")).replace("<", "\\u003c")
    for name, content in (("POLICY", policy), ("CSS", css), ("JS", js), ("DATA", value)):
        marker = f"@@{name}@@"
        if page.count(marker) != 1:
            raise ValueError(f"Expected one {marker}")
        page = page.replace(marker, content)
    return page.encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare without writing the page")
    content = render()
    if parser.parse_args().check:
        if not PAGE.is_file() or PAGE.read_bytes() != content:
            raise SystemExit("Run python -B experiments/readers/build.py to refresh the page")
    else:
        PAGE.write_bytes(content)
