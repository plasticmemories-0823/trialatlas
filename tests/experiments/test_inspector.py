"""Keep the browser build, public proof and command-line classifier in sync."""
import base64
import io
import json
import re
import unittest
from html.parser import HTMLParser
from unittest.mock import patch
from zipfile import ZipFile

from experiments import make_inspector as ui


class Layout(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = []
        self.refs = []
        self.src = []
        self.policy = None

    def handle_starttag(self, tag, attrs):
        props = dict(attrs)
        if props.get("http-equiv") == "Content-Security-Policy":
            self.policy = props["content"]
        for name, value in attrs:
            if name == "id":
                self.ids.append(value)
            if name in ("src", "srcset", "action", "ping") or name.startswith("on"):
                self.src.append(name)
            if name == "href" and value.startswith("#"):
                self.refs.append(value[1:])


class PortableInspector(unittest.TestCase):
    def test_portable_page_is_the_exact_build_with_restricted_network_access(self):
        actual = ui.PAGE.read_bytes()
        self.assertEqual(actual, ui.render().encode())
        html = actual.decode()
        layout = Layout()
        layout.feed(html)
        self.assertEqual(layout.src, [])
        self.assertEqual(len(layout.ids), len(set(layout.ids)))
        self.assertTrue(set(layout.refs).issubset(layout.ids))
        self.assertIn("default-src 'none'", layout.policy)
        self.assertIn("connect-src 'none'", layout.policy)
        self.assertIn("form-action 'none'", layout.policy)
        self.assertNotIn("unsafe-inline", layout.policy)
        scripts = re.findall(r"<script>(.*?)</script>", html, re.S)
        self.assertEqual(scripts, [
            ui.read("tools/retry-ledger.js"),
            ui.read("experiments/inspector/main.js"),
        ])
        for body in scripts + [ui.read("experiments/inspector/main.css")]:
            self.assertIn(ui.script_hash(body), layout.policy)
        self.assertNotIn(".innerHTML", scripts[1])

    def test_download_carries_the_exact_first_proof_and_no_local_evidence(self):
        html = ui.PAGE.read_text(encoding="utf-8")
        payload = json.loads(html.split('id="evidence-data">', 1)[1].split("</script>", 1)[0])
        self.assertEqual(payload, ui.evidence())
        self.assertEqual(payload["passage"], ui.read("content/booking-retry.md").strip())
        raw = base64.b64decode(payload["archive"], validate=True)
        expected = {
            "LICENSE", "pack/files.v5", "pack/pin.json", "pack/policy.json",
            "content/booking-retry.md", "proof/proofs/q0001.receipt.json",
            "proof/proofs/q0001.verify.json", "proof/proofs/q0001.cite.json",
        }
        with ZipFile(io.BytesIO(raw)) as archive:
            self.assertEqual(sorted(archive.namelist()), sorted(expected | {"README.txt"}))
            self.assertIsNone(archive.testzip())
            for name in expected:
                self.assertEqual(archive.read(name), (ui.ROOT / name).read_bytes())
            for command in payload["commands"]:
                self.assertIn(command, archive.read("README.txt").decode())

    def test_build_rejects_a_changed_verification_or_disclosed_caller(self):
        original = ui.load
        changes = [
            ("verify", "receiptId", "wrong-id"),
            ("verify", "decision", "deny"),
            ("verify", "redactedCaller", False),
            ("cite", "bundleSha256", "sha256-" + "0" * 64),
            ("receipt", "redacted.caller", False),
            ("receipt", "receipt.caller", "unexpected"),
            ("receipt", "receipt.recordDigest", "unexpected"),
        ]
        for part, field, value in changes:
            def altered(path):
                doc = original(path)
                if path.endswith(f".{part}.json"):
                    section, _, key = field.rpartition(".")
                    target = doc[section] if section else doc
                    target[key] = value
                return doc

            with self.subTest(part=part, field=field), patch.object(ui, "load", side_effect=altered):
                with self.assertRaisesRegex(ValueError, "Inconsistent"):
                    ui.evidence()

    def test_no_missing_display_labels_or_dangling_controls(self):
        page = ui.read("experiments/inspector/page.html")
        js = ui.read("experiments/inspector/main.js")
        keys = set(re.findall(r'data-t="([^"]+)"', page))
        dictionary = js.split("const zh = {", 1)[1].split("const reasonsCN", 1)[0]
        for key in keys:
            self.assertRegex(dictionary, r"[\s,']" + re.escape(key) + r"'?:")
        ids = set(re.findall(r'\bid="([^"]+)"', page))
        self.assertFalse(set(re.findall(r"\$\('([^']+)'\)", js)) - ids)
