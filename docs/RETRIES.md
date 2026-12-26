# Did the retry cause a second effect?

A booking times out. A retry returns a seat identifier. The first attempt might still reserve another seat. TrialAtlas groups observations by customer decision and counts distinct durable effects, even when acknowledgements arrive out of order.

Use the checker for operations where **one intent should produce at most one effect**. Supply a separate ledger for each identity namespace. A cart that intentionally creates one order per store needs a more specific intent key.

## Inspect a trace without installing tools

Open [the self-contained inspector](../experiments/retry-inspector.html) offline. Choose an example or import an anonymized file. Select a row or move the slider to calculate the result using only events through that row. The table keeps later rows visible for comparison. On long traces it shows a window around the current line. Line order is the order of observation. It cannot tell you when a server committed a request.

The browser and command line share [one implementation](../tools/retry-ledger.js). The page keeps input in memory and does not persist or send it. Exported JSON includes aliases, observations, counts and the selected prefix length. Timestamps and business identifiers do not belong in the input. Review any export before sharing it, since the order and number of events can still reveal operational details. **Clear log** restores the first synthetic example.

**Inspect evidence** shows the public card. Its ZIP is fixed at build time and includes the image, source card, pin, receipt and the original verify and cite outputs. It always excludes imported traces. The browser leaves `reference.verified` false. Use the CLI below for an independent check.

To rebuild after changing the page or classifier, run `python -B -m experiments.make_inspector` in the repository root. Add `--check` to check the committed HTML against the source, styles, classifier and public evidence.

## Try three outcomes

Run from the repository root with Node.js 22.14 or newer. These checks use only Node and the two local scripts.

~~~sh
node tools/check-retries.mjs samples/retries/unknown.jsonl
node tools/check-retries.mjs samples/retries/replay.jsonl
node tools/check-retries.mjs samples/retries/duplicate.jsonl
~~~

The nonzero exits in the first and last examples are intentional.

| Example | What changed | Diagnosis | Exit |
| --- | --- | --- | ---: |
| [Missing reply](../samples/retries/unknown.jsonl) | The first attempt timed out and only its retry returned an effect. | Unknown | 3 |
| [Repeated acknowledgement](../samples/retries/replay.jsonl) | Both attempts identify the same durable effect. | Single effect | 0 |
| [Two seats](../samples/retries/duplicate.jsonl) | A late acknowledgement identifies a second seat for one intent. | Duplicate | 1 |
| [Two decisions](../samples/retries/independent.jsonl) | Two customers each intended one purchase. | Single effect per intent | 0 |
| [Contradictory outcomes](../samples/retries/conflict.jsonl) | One attempt both committed and was definitively rejected. | Conflict | 4 |

## Prepare a minimal ledger

Export an allowlist of fields locally. Replace source identifiers with opaque aliases first, keeping the same mapping across retries. Omit names, prompts, credentials, tool arguments and raw responses. Use stable IDs from the system that applies the change. A response ID or a network request ID alone says nothing about which durable effect occurred.

~~~jsonl
{"intent":"order-a","attempt":"try-1","state":"timeout"}
{"intent":"order-a","attempt":"try-2","state":"committed","effect":"seat-2"}
{"intent":"order-a","attempt":"try-1","state":"committed","effect":"seat-1"}
~~~

| Field | Contract |
| --- | --- |
| `intent` | One user decision across every attempt, including retries with a new idempotency key. Distinct decisions keep separate IDs even with identical payloads. |
| `attempt` | One invocation within this intent. Reuse it for all observations of that invocation. A retry gets its own attempt ID. |
| `state` | `started` and `timeout` leave the outcome open. `committed` acknowledges a durable effect. `rejected` requires definitive evidence that this attempt produced no effect. |
| `effect` | Required only for `committed`. Identifies one durable change across the whole file. A repeated acknowledgement must reuse the same value. |

IDs are case-sensitive strings of 1–64 ASCII letters, digits or `._:-`, starting with a letter or digit. Use one flat JSON object per line in UTF-8, with LF or CRLF endings. One leading byte order mark and one final line ending are allowed. The checker rejects blank records, extra fields, duplicate keys, invalid types and incomplete rows. The maximum input is 1 MiB, with at most 5,000 records and 1,024 bytes per record excluding line endings. Split larger traces at complete intent boundaries and keep related effects together. Cross-file conflicts are invisible.

A transport error does not establish a definitive rejection. Include a `started` record when no acknowledgement exists. Omitting the attempt altogether prevents any checker from seeing the missing outcome. A later cancellation or refund does not erase an earlier side effect. This schema measures recorded effects, without reconstructing the current inventory.

## Read the result

One JSON report goes to stdout. A parsed ledger has `ok: true` even when the diagnostic detects a problem. Gate CI on the exit status or `verdict`. An invalid input or failed reference check produces `ok: false` and a fixed error code, message and line number. Line zero refers to the whole file or command.

| Exit | Verdict | Meaning |
| ---: | --- | --- |
| 0 | `clear` | Every observed attempt has an outcome. Each intent has one recorded effect (`single`) or only rejections (`none`). |
| 1 | `duplicate` | At least two distinct effects are recorded for a single intent. Extra open attempts cannot undo that observation. |
| 2 | Input error | Check the command, local file, encoding, size or event schema. |
| 3 | `unknown` | At least one attempt remains open and there is no stronger diagnosis. |
| 4 | `conflict` | One effect maps to multiple intents or a single attempt has contradictory terminal observations. Reconcile the source data. |
| 5 | Receipt error | The requested public reference check could not be completed. Check the pinned pack, card and dependencies. |

A conflict takes precedence over a duplicate, then an unknown outcome, then clear. The report retains diagnoses for each intent. A clear result describes this file only. Missing events, unstable IDs or a truncated observation window can hide duplicates.

The [mixed ledger](../samples/retries/mixed.jsonl) has six intents. Its first intent references lines 1, 3, 5 and 9. Two attempts return different effects on lines 5 and 9. Intents 5 and 6 share one effect, so the overall exit is 4 while the duplicate remains visible.

- `summary` counts rows, intents, attempts, globally distinct effects, unresolved attempts and intents in each diagnosis.
- `repeated` counts additional acknowledgements of an effect within one intent. Two repeated rows can also reflect duplicate log delivery.
- `intents[].attempts[].observations` retains the line number, state and effect alias for each event. The lines identify input order only. The diagnosis is independent of arrival order.
- `I1` and `E1` identify the first intent and effect in this file. Attempt aliases start at `A1` inside each intent. Reordering lines can change aliases. Reports omit source IDs and paths, but the number and shape of operations can still be sensitive.

### Local CI and browser use

Read a file or pipe the pre-redacted stream through `-`. This command preserves the checker's exit status in a POSIX shell.

~~~sh
node tools/check-retries.mjs - < samples/retries/replay.jsonl > retry-report.json
~~~

Use the same [checker](../tools/retry-ledger.js) in a local HTML page with a classic script tag. The event string stays in memory. Avoid logging it or inserting it into HTML.

~~~html
<script src="../tools/retry-ledger.js"></script>
<script>
  const ledger = globalThis.TrialAtlasLedger
  const result = ledger.analyze(ledger.examples.unknown)
  console.log(result.verdict) // unknown
</script>
~~~

## Verify the public reference

The [booking experiment](../content/booking-retry.md) explains why a retry and a second intentional purchase differ. Its [portable Knolo receipt](../proof/proofs/q0001.receipt.json) identifies the retrieved experiment. The receipt covers that public passage only. It cannot authenticate your trace, establish customer impact or guarantee delivery semantics.

Install the pinned tools once as described in [Build, mount and replay](RUNTIME.md). Then run the local checks.

~~~sh
node tools/check-retries.mjs --verify-receipt samples/retries/replay.jsonl
node tools/atlas.mjs verify --pack pack --source content --bundle proof/proofs/q0001.receipt.json
python -B -m experiments replay booking-retry
node --test --test-concurrency=1 tests/retry-ledger.test.mjs
~~~

The first command mounts the shipped image in a temporary home, runs Knolo receipt verification and citation, then reads the first hit through the read-only MCP server. It compares that passage with the source card and the pinned digest. Knolo receives only the fixed public materials. The temporary home is removed on exit. No hosted service or API key is required.

`reference.verified` is false when the additional check was omitted. With `--verify-receipt`, a successful check returns `scope: "public-card-only"`, the locator and digests while preserving the local verdict and exit status. The [tests](../tests/retry-ledger.test.mjs) substitute a valid receipt for another question and alter the source card separately. Both checks must fail.
