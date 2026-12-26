"""Build the portable trace inspector from the CLI core and a verified public example."""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / "experiments/inspector"
PAGE = ROOT / "experiments/retry-inspector.html"


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def load(path: str):
    return json.loads(read(path))


def encoded(content: bytes) -> str:
    return base64.b64encode(content).decode("ascii")


def script_hash(content: str) -> str:
    return "'sha256-" + encoded(hashlib.sha256(content.encode()).digest()) + "'"


def evidence():
    """Bundle public artifacts only. Actual receipt replay uses the pinned CLI."""
    pin = load("pack/pin.json")
    row, = (q for q in load("proof/manifest.json")["queries"] if q["id"] == "retry")
    hit = row["hits"][0]
    expected = "content/booking-retry.md"
    if hit["file"] != expected or hit["snippet"].strip() != read(expected).strip():
        raise ValueError("Retry query no longer returns the source card at rank one")
    names = ["proof/" + row[k] for k in ("bundle", "verification", "citation")]
    if names != [f"proof/proofs/q0001.{part}.json" for part in ("receipt", "verify", "cite")]:
        raise ValueError("Unexpected evidence manifest paths")
    bundle, verification, citation = map(load, names)
    pack = (ROOT / "pack/files.v5").read_bytes()
    identity = {"byteSha256": hashlib.sha256(pack).hexdigest(), "stateRoot": pin["stateRoot"]}
    if not all((
        identity["byteSha256"] == pin["sha256"],
        bundle["type"] == "openclaw-knolo-query-v1",
        bundle["redacted"]["caller"] is True,
        not {"caller", "recordDigest"}.intersection(bundle["receipt"]),
        citation["version"] == "knolo-verified-answer-v1",
        citation["bundleSha256"] == "sha256-" + hashlib.sha256((ROOT / names[0]).read_bytes()).hexdigest(),
        bundle["pack"] == citation["pack"] == identity,
        verification["ok"] is True,
        verification["decision"] == "allow",
        verification["principal"] == "box:reader",
        verification["redactedCaller"] is True,
        all(verification[k] == value for k, value in identity.items()),
        verification["receiptId"] == row["receiptId"] == bundle["receipt"]["receiptId"],
        bundle["receipt"]["query"] == row["query"],
        bundle["receipt"]["returned"][0]["objectId"] == hit["objectId"],
    )):
        raise ValueError("Inconsistent public pin, verification or quotation")
    commands = [
        f"knolo receipt {verb} {names[0]} --pack pack/files.v5" for verb in ("verify", "cite")
    ]
    contents = {p: (ROOT / p).read_bytes() for p in [
        "LICENSE", "pack/files.v5", "pack/pin.json", "pack/policy.json", expected, *names
    ]}
    contents["README.txt"] = (
        "TrialAtlas / Public evidence for the retry simulation\n\n"
        "This archive contains the public card and the 24-card image. The pin lists all\n"
        "24 source files. Only the relevant source text is repeated here. The two saved\n"
        "outputs are from the original replay. No input events or session data are added.\n\n"
        "With Node 22.14+ and @knolo/cli 6.2.11 installed, run in the extracted folder\n\n"
        + "\n".join(commands)
        + "\n\nA successful verification concerns the public receipt. It cannot authenticate\n"
          "an imported log, establish its completeness or prove a claim about real users.\n"
          "https://github.com/plasticmemories-0823/trialatlas\n"
    ).encode()
    # Store instead of compressing so a rebuild does not depend on the installed zlib.
    data = io.BytesIO()
    with ZipFile(data, "w") as z:
        for name, body in sorted(contents.items()):
            entry = ZipInfo(name, (2026, 12, 26, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, body)
    return {
        "query": row["query"],
        "passage": hit["snippet"].strip(),
        "card": expected,
        "location": hit["locator"],
        "pin": identity,
        "receipt": names[0],
        "commands": commands,
        "archive": encoded(data.getvalue()),
    }


def render() -> str:
    page = (TEMPLATE / "page.html").read_text(encoding="utf-8")
    css = (TEMPLATE / "main.css").read_text(encoding="utf-8")
    js = (TEMPLATE / "main.js").read_text(encoding="utf-8")
    engine = read("tools/retry-ledger.js")
    if any("</script" in part.lower() for part in [js, engine]) or "</style" in css.lower():
        raise ValueError("Source contains a closing tag")
    value = json.dumps(evidence(), ensure_ascii=True, separators=(",", ":")).replace("<", "\\u003c")
    for marker, replacement in {
        "POLICY": (
            "default-src 'none'; connect-src 'none'; base-uri 'none'; object-src 'none'; "
            "form-action 'none'; img-src data:; style-src " + script_hash(css)
            + "; script-src " + script_hash(engine) + " " + script_hash(js)
        ),
        "CSS": css,
        "ENGINE": engine,
        "EVIDENCE": value,
        "APP": js,
    }.items():
        tag = f"@@{marker}@@"
        if page.count(tag) != 1:
            raise ValueError(f"Expected one marker {tag}")
        page = page.replace(tag, replacement)
    return page


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    if parser.parse_args().check:
        if render().encode() != PAGE.read_bytes():
            raise SystemExit("Run python -B -m experiments.make_inspector to refresh the page")
    else:
        PAGE.write_bytes(render().encode())
