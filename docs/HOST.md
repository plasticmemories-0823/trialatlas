# Give an agent a reproducible number

A search receipt can establish which paragraph an agent saw. Can it establish that four production orders were duplicated? Run one query against three claims and inspect exactly where the evidence stops.

## Try it with no model

From the repository root, use Node.js 22.14 or newer and Python 3.10 or newer. The Python code uses the standard library. Installing dependencies needs the npm registry or a populated cache. Subsequent calls run locally.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node examples/check-claims.mjs
node examples/check-claims.mjs --json
~~~

The [example client](../examples/check-claims.mjs) starts [the host](../tools/host.mjs) over standard input and output. It negotiates MCP `2025-11-25`, discovers the tools, asks for the catalog and selects the booking card. Its three calls retrieve [the same receipt](../proof/proofs/q0001.receipt.json). Every call starts a fresh read-only Knolo mount and executes the experiment again. The demo exits with a nonzero status if its checks fail.

| Proposed claim about separate checks and writes | Verdict | Why |
| --- | --- | --- |
| 4 simulated schedules cause duplicate reservations | `supported` | The replay counts 4 of 6 orderings. |
| 6 simulated schedules cause duplicate reservations | `contradicted` | The count 6 belongs to the fresh-key strategy. |
| 4 production orders were duplicated | `abstain` | The simulation contains no production observations. |

The last part of the demo reads a separate [three-event sample](../samples/retries/duplicate.jsonl). It reports two distinct effects on one intent. The public receipt cannot authenticate that sample.

## Attach a local client

In a client that supports MCP over stdio, set the executable to Node and pass an absolute path to the script. A client that accepts an `mcpServers` object can use this template after replacing the paths.

~~~json
{
  "mcpServers": {
    "trialatlas": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/trialatlas/tools/host.mjs"],
      "env": { "PYTHON": "/absolute/path/to/python3" }
    }
  }
}
~~~

On Windows use absolute paths such as `C:/work/trialatlas/tools/host.mjs`. If you omit `PYTHON`, the host looks for `python.exe` on Windows or `python3` elsewhere in absolute directories on its PATH. Set the variable explicitly when the client has a different PATH. A server started in a terminal waits for protocol messages. Run the example above for a human-readable output.

Here is a prompt you can try.

> Use the TrialAtlas catalog to find the retry experiment. Check whether 6 schedules duplicate a reservation with separate reads and writes. Report the measured integer, the strategy, the scope and a receipt ID. Then say whether this establishes a production incident count.

### `trialatlas_catalog`

Call with `{}`. The reply lists 24 built-in experiments, their 146 measured integer fields and 56 recorded queries. Each experiment includes a `query_id` that retrieves it first. The catalog recomputes the cards and checks their contents against the pinned sources. Claim verification performs the live search.

### `trialatlas_check_claim`

Use these exact arguments to test the middle row above.

~~~json
{
  "query_id": "retry",
  "field": "booking-retry.separate_duplicates",
  "equals": 6,
  "scope": "simulation"
}
~~~

Read `structuredContent` or parse the identical text result. The following is a projection of the reply.

~~~json
{
  "verdict": "contradicted",
  "reason": "differs_from_simulation",
  "proposed": 6,
  "measured": 4,
  "measured_scope": "simulation",
  "reference": {
    "receiptId": "qr_5b5f004257a44a2da6630846",
    "scope": "public-query-only",
    "verified": true,
    "card": "content/booking-retry.md"
  }
}
~~~

Keep the scope with the number. The complete reply includes a quote, the experiment boundary, the passage locator and hashes when a measured field was found. A query like `astronomy` that misses the selected card yields `no_hit_for_card`. An unknown metric on a matched card yields `unmeasured_field`. Neither case implies a measured zero. A production request yields `abstain` even if the proposed number matches the simulation.

The verifier checks a pinned policy, pack and query manifest, runs Knolo receipt verification and citation, reproduces the ordered search results, and fetches the exact range with `knolo_get`. It then runs the matching Python experiment in isolated mode and compares its generated passage to both the retrieved text and the pinned source. The local checkout and runtime are trusted. These checks detect drift and make the conclusion reproducible. They do not show that these synthetic schedules occur equally often or that a natural-language question was mapped to the right field.

### Explicit search restatements

Start the host with `node tools/host.mjs --restatements` to add `trialatlas_restate_claim`. For a ledger, put `--restatements` before `--ledger`. The tool takes the same four fields as `trialatlas_check_claim`. Run `node examples/restate-claim.mjs` for a live client.

Only the 56 published query IDs are in scope. The operator chooses whether to expose this tool. The original checker never retries with a different question on its own. The new checker verifies the original bundle, derives the query from its retained terms, checks a separate export when the text changes, and demands a live ordered replay of that question against the same pack. It still requires the archived byte ranges and the local experiment before checking a measurement.

Display `originalQuery`, `originalReceiptId`, `replayedQuery`, `receiptId` and `restated` from the reference. When `restated` is true, cite the new receipt for the new search. The previous receipt still describes the previous search. When the words need no change, both IDs are the same. A changed list, missing citation or failed replay returns an error. Production claims always abstain. See [two-reader checks](READERS.md).

### Optional `trialatlas_retry_summary`

The default host exposes two tools. To enable a third, append `"--ledger"` and an absolute path to an anonymized JSON Lines file to the startup arguments. Use [the sample](../samples/retries/duplicate.jsonl) first. See [input rules](RETRIES.md) for the event format and assumptions. The file must be a local regular file with at most 1 MiB and 5,000 rows. A bad selection stops startup.

Call the optional tool with `{}`. Only the operator selects a file. The host reads it once on startup and retains a summary. Replacing the file does not refresh the snapshot. Restart to load a new one. The tool reports totals and at most six flagged intents with up to eight line numbers each. It exposes no raw identifiers, file path or events. The public Knolo process never receives the ledger. The client can still record counts and line positions, so use anonymized data you intend to share with that client.

## Check failures

- Invalid tool arguments or unknown query IDs are errors. Choose a recorded query and an integer within JavaScript's safe range.
- If the tool reports `busy`, wait for the active catalog or verification call to finish. Only one such call runs at once.
- If verification fails, check the interpreter, installed dependencies and unmodified [pack](../pack/pin.json) and [receipts](../proof/manifest.json). Run `npm run test:host` for integration tests and [the direct verification commands](RUNTIME.md) to isolate a failure. Treat failures as unavailable evidence.
