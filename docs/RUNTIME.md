# Build, mount and replay TrialAtlas

A reviewer can rebuild the image, inspect a retrieved passage and verify a query without a hosted service. The commands use the npm releases of [Knolo Box](https://github.com/HiveForensics-AI/knolo-core/tree/main/packages/box), the [stdio MCP server](https://github.com/HiveForensics-AI/knolo-core/tree/main/packages/mcp) and the [portable receipt CLI](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/receipt-bundle.md). TrialAtlas does not upload data or load a model.

## Five-minute rehearsal with the three synthetic cards

Use a recent Node.js 22 or 24 installation and run the commands at the checkout root. The project lockfile fixes the CLI at 6.2.11, Box at 0.1.2, MCP at 0.2.4, Core at 6.2.4, Tools at 0.2.2 and Exchange at 0.1.1. Node.js 24.14.0 and npm 11.9.0 are the reference versions. The first install normally needs access to the npm registry. With all the tarballs already cached, add --offline to npm ci. No command requires a global package, account, browser or API key.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
npm run test:runtime
node tools/atlas.mjs build --source samples/content --out .trialatlas/demo
node tools/atlas.mjs search --pack .trialatlas/demo --out .trialatlas/one --query "routing requests"
node tools/atlas.mjs verify --pack .trialatlas/demo --source samples/content --evidence .trialatlas/one
~~~

Each build, mount, search or batch writes to **a new directory**. Choose fresh output names if repeating the rehearsal. The following values belong to the synthetic fixture only. The release pack has its own pin.

| Property | Expected value |
| --- | --- |
| File | files.v5 |
| Cards / chunks | 3 / 3 |
| Size | 4,615 bytes |
| sha256 | 0d75a32a38db9d9efbb8f47f54817764ce5267c90b6381439f678ba58f4670c6 |
| stateRoot | sha256-1dd3813f898ec46be0589e421e4e45294e08df93af488e6ebd0e0609b4ec26dd |
| First hit | content/paired-route.md |
| Receipt check | record-and-replay, allow, redactedCaller true |

To work from the full release cards, use --source content and a different --out. If a copy of the pack is already present, begin with verify --pack and add --source content to compare a full rebuild. This requires the same canonical source text and matching versions.

## What the build reads

The only input is a selected flat directory of regular UTF-8 Markdown files named with lowercase letters, digits and hyphens. Start each with a single first-level title, then a body. Avoid additional headings and keep each card under 80 lines when one result per card is important. Box creates new chunks at Markdown headings and at 80-line windows. Each hit refers to one chunk. Multiple hits can point to different passages of the same card. The size limit is 256 KiB per file.

The build removes a UTF-8 BOM, normalizes line endings, strips trailing whitespace at the end of the file and appends a final LF. Files are staged under a directory named `content`. Box receives a fresh, isolated home and exactly one files root. Skill, memory and transcript roots are empty. The export uses `--scope files --license Apache-2.0`. A skipped file or publishing finding stops the build. No private-scope or finding overrides are used. Review source material for rights and privacy before including it. A successful export cannot make that judgment.

Only three files belong in a pack.

| File | Purpose |
| --- | --- |
| files.v5 | The exact bytes emitted by the public Box export. |
| policy.json | The Box read and query policy. Access is denied by default. |
| pin.json | The image byte hash, state root, size, chunk count and a manifest of normalized source files. |

The build leaves local paths, build times and receiver configuration out of the pack. Transfer these files byte for byte. Keep *.v5 binary and *.json with LF endings in Git. Run verify --source to check the source manifest, policy bytes and reconstructed image together.

## Run a batch with one MCP process

A batch accepts UTF-8 JSONL on standard input. The shell form below works in Bash.

~~~sh
node tools/atlas.mjs batch --pack .trialatlas/demo --out .trialatlas/four < samples/questions.jsonl
node tools/atlas.mjs verify --pack .trialatlas/demo --evidence .trialatlas/four
~~~

In PowerShell 7 use a pipeline.

~~~powershell
Get-Content -Encoding utf8 -LiteralPath samples/questions.jsonl | node tools/atlas.mjs batch --pack .trialatlas/demo --out .trialatlas/four
node tools/atlas.mjs verify --pack .trialatlas/demo --evidence .trialatlas/four
~~~

Each nonblank input line must supply a unique short string id and a public query. An optional limit from 1 to 8 defaults to 5. Query text follows Knolo's NFKC and whitespace normalization with a maximum of 4,096 UTF-8 bytes.

~~~json
{"id":"routing","query":"routing requests","limit":5}
~~~

The output stream carries one JSON object per request in order. It includes the normalized query, match mode, source file, locator, one-based rank, snippet, byte range, object ID, receipt ID and the original MCP receipt. It also names the three exported proof files relative to the output directory. Keep the raw stream local, since the MCP receipt includes caller information. The portable exports use `--redact` and omit `caller` and `recordDigest`. **The query and excerpts remain visible.** Use only material suitable for disclosure.

The server searches the entire chunk but its default excerpt starts at byte zero and spans at most 1,600 bytes, including the source header. The snippet removes that header for display. The recorded `start` and `end` offsets refer to the original chunk. For a long document, follow `file` and `locator` to read the whole passage. The matching words can occur after the visible excerpt.

The sample includes the following checks.

| Query ID | Match | Hits | Interpretation |
| --- | --- | ---: | --- |
| routing | all | 1 | A direct hit on the paired experiment. |
| search-or-reader | any | 2 | An explicit OR query with a two-hit cap. |
| partial | partial | 2 | At least one retained term matched. Read the passage before drawing a conclusion. |
| absent | none | 0 | The search was allowed. It returned no evidence. |

A successful batch creates manifest.json **last**. Partial output from an interrupted batch should be discarded or retained only for diagnosis. Each numbered group under proofs contains a caller-redacted portable receipt, the unmodified JSON result of CLI verification and the citation object. The manifest retains rank and display data in order. Repeated searches produce new receipt IDs and timestamps. Compare content, source pins and replay outcomes instead of requiring byte-identical receipts from independent searches.

## Verify one receipt with the upstream CLI

These commands use only the transferred image and the first query bundle. The receiver does not need the original audit directory.

~~~sh
node node_modules/@knolo/cli/bin/knolo.mjs verify .trialatlas/demo/files.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify .trialatlas/four/proofs/q0001.receipt.json --pack .trialatlas/demo/files.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite .trialatlas/four/proofs/q0001.receipt.json --pack .trialatlas/demo/files.v5
~~~

Each batch record came from a real knolo_search followed by knolo_get for each returned excerpt. The runner used knolo receipt export with the MCP configuration, receipt ID, --out and --redact. It then ran the two commands above on the resulting bundle. To verify one such bundle through the wrapper, pass --bundle followed by its path to the verify command. With --evidence, the wrapper also opens a new MCP session, repeats all recorded queries and checks the order, authorization result, object IDs, excerpts and saved CLI outputs.

A positive verification checks the pinned image and the recorded authorization and query result. The [citation](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/verified-answer.md) identifies that bundle and pack. Neither determines whether the retrieved text is true, whether an experiment was well designed or whether the answer follows from the source. The zero-hit example also verifies.

## Give a local agent a read-only mount

~~~sh
node tools/atlas.mjs mount --pack .trialatlas/demo --out .trialatlas/host
node node_modules/@knolo/mcp/bin/knolo-mcp.mjs --config "$PWD/.trialatlas/host/knolo-mcp.json"
~~~

The first command calls knolo mount add with the image digest, explicit local path, matching policy, agent reviewer and an empty audit directory. It checks the resulting pin and principal, negotiates MCP over stdio, lists the tools and calls knolo_status and knolo_verify. The four available tools are knolo_search, knolo_get, knolo_status and knolo_verify. There is no automatic rebuild.

The second command illustrates the program a host should launch. It waits for JSON-RPC input. For host configuration, use node as the command and absolute paths to the MCP executable and configuration in the argument list. Keep knolo-mcp.json and audit/ local. They contain machine-specific paths or full records. Generate a new mount if the image moves. Ordinary search, batch and verify commands create isolated temporary receiver homes and close their MCP subprocesses automatically.

The [upstream sharing guide](https://github.com/HiveForensics-AI/knolo-core/blob/main/docs/guides/pack-share-mount.md) also covers registry publishing. TrialAtlas uses the local file workflow only.
