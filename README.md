# TrialAtlas

**Can a single purchase reserve two seats when an agent retries?** Change the request order in the [interactive box office](https://plasticmemories-0823.github.io/trialatlas/experiments/desk.html), then use the same verified passage to test three different claims.

[![A box office with two reservations for one intent and a four-step ledger](docs/desk.png)](https://plasticmemories-0823.github.io/trialatlas/experiments/desk.html)

Two attempts can interleave six ways if both have to read before writing. Separate checks and writes made duplicate reservations in four of them. An atomic insert with one key per intent made none. A fresh key on every retry made duplicates in all six. These are counts over possible schedules, with no assumption about their frequency in production.

## Give an agent the same evidence

Run a [local MCP server](docs/HOST.md) or try this example without a model or account. Use Node.js 22.14+ and Python 3.10+.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node examples/check-claims.mjs
~~~

The [client](examples/check-claims.mjs) uses one Knolo receipt to check three claims. It confirms **4** simulated duplicate schedules, rejects **6** for the same strategy and declines to infer a production count. Each call replays the search, fetches the cited passage and reruns the experiment. Use `--json` to inspect the receipts and assumptions. A separate sample shows what the agent can learn from a retry log.

## Check a retry from your own agent

Open the [retry inspector](https://plasticmemories-0823.github.io/trialatlas/experiments/retry-inspector.html) or save [the standalone page](experiments/retry-inspector.html) and open it offline. In the first example, rewind to line 2. A successful retry still leaves the original request unresolved. Advance to line 3, then switch to **Same receipt**. One different effect ID changes the verdict.

**Use my log** accepts anonymized JSON Lines. Each intent must represent at most one authorized effect. The browser and [CI command](docs/RETRIES.md) use the same classifier. The browser exports aliases, line numbers and reasons. It keeps the public Knolo evidence in a separate download.

~~~sh
node tools/check-retries.mjs samples/retries/replay.jsonl
node tools/check-retries.mjs --verify-receipt samples/retries/duplicate.jsonl
~~~

Install the pinned tools below before using `--verify-receipt`. The second command exits with status 1 for two distinct effects. The public receipt can verify successfully at the same time. It covers the experiment card only.

## Check it locally

The [24 experiment cards](content) cover retries, stale approvals, misleading benchmarks, inaccessible controls and incomplete citations. Every measurement comes from an executable, synthetic example. The pack runs on Knolo Box and its read-only MCP server. Use Node.js 22.14+ and Python 3.10+. No account or model key is required.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
python -B -m experiments check
node tools/atlas.mjs verify --pack pack --source content --bundle proof/proofs/q0001.receipt.json
python -B -m experiments replay booking-retry
~~~

The first [portable receipt](proof/proofs/q0001.receipt.json) has the original CLI [verification](proof/proofs/q0001.verify.json) and [citation](proof/proofs/q0001.cite.json). It verifies which passage came back. To assess the answer, compare the stated quantity to the experiment and its assumptions. A claim about actual customers lies outside this simulation.

~~~sh
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify proof/proofs/q0001.receipt.json --pack pack/files.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite proof/proofs/q0001.receipt.json --pack pack/files.v5
python -B -m experiments score --pack pack --evidence proof --show retry
~~~

## What worked

Our 30 development questions include aligned wording, two-card searches and empty results. All 59 predefined numeric judgments matched their expected outcomes. For a second test, a separate agent wrote questions using just the card filenames and theatre setting. We locked those questions before scoring the optional word-based router. The router was developed on the first panel only.

| Retrieval panel | First result | First five | Found with optional extra search | Extra searches |
| --- | ---: | ---: | ---: | ---: |
| Development paraphrases | 10/24 | 16/24 | 23/24 | 22 |
| Independent paraphrases | 14/24 | 19/24 | 24/24 | 22 |

The last retrieval column allows up to two lists of five. Each query has its own receipt. A result means the expected file was present. A reader must still check relevance. One of two independent negative controls returned unrelated text. The [evaluation report](evaluation/README.md) includes the misses, the protocol and the reproduction command.

## Pack and provenance

| Property | Value |
| --- | --- |
| [Image](pack/files.v5) | 37,762 bytes · 24 cards · 24 chunks |
| SHA-256 | `4c32c6ec7ee4f04214d767f7936ce7eef90315e1c7b76eac8e44eac3a6e1c6f3` |
| stateRoot | `sha256-69b4f7ddd219e3de3126e70fbbf468425705e787ab109433d51193b9ef342689` |
| Contents | [Pin and source digests](pack/pin.json) · [Policy](pack/policy.json) |

[Mount and verify](docs/RUNTIME.md) · [Recompute the experiments](docs/EXPERIMENTS.md) · [Open the demo offline](experiments/desk.html) · [中文说明](README.zh-CN.md)

A Lane 3 entry for the [Knolo Open-Source Challenge](https://github.com/HiveForensics-AI/knolo-core/issues/294). OpenAI Codex agents produced and tested the original pack, code, synthetic data, questions and demo for infinity0823. Original project material is licensed under [Apache-2.0](LICENSE). Third-party tools retain their licenses.
