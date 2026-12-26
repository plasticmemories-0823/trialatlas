# Would a reader upgrade change the evidence?

Open the [interactive report](https://plasticmemories-0823.github.io/trialatlas/experiments/reader-lab.html#proof/retry) or [its offline file](../experiments/reader-lab.html). It displays a saved [report](../migration/report.json). Its buttons do not contact an agent, query a service or create receipts. Download the repository to follow the relative evidence links offline.

The booking question ends in `effects?`. The old reader keeps the question mark in that term. The new one removes it from an unquoted word. Both searches put **booking-retry** first. At rank four the new list adds **model-drift**, moves **keyboard-paths** to fifth, and drops **blind-review**. Checking only the first hit misses the change.

| Question | Evidence |
| --- | --- |
| Does retrying a timed-out booking cause duplicate effects? | [Original receipt](../proof/proofs/q0001.receipt.json) |
| Does retrying a timed-out booking cause duplicate "effects?" | [Fresh receipt](../migration/receipts/proof-retry.receipt.json) · [CLI verification](../migration/receipts/proof-retry.verify.json) · [Citation](../migration/receipts/proof-retry.cite.json) |

Both questions are visible to the caller. The second search cannot retroactively verify the first. Quoting a literal can preserve an earlier choice of words even when a newer tokenizer would suit a new search better.

## Reproduce one or all

Use Node.js 22.14+ and Python 3.10+. Run the commands at the repository root. The first command requires the public npm registry or a populated npm cache. There is no remote model or service.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
npm run readers -- --query proof:retry
npm run readers -- --query evaluation:unseen-21
node examples/restate-claim.mjs
npm run test:readers
~~~

To verify the full report and every published receipt, run `npm run readers`. This invokes the CLI repeatedly and can take several minutes. It reports progress on standard error and returns a nonzero status on any mismatch. To generate independent caller-redacted receipts in a fresh directory, run `npm run readers -- --export .trialatlas/my-comparison`. New receipt IDs and times will differ. This command never overwrites the published files. To check the offline view against the shipped report, run `python -B experiments/readers/build.py --check`.

The comparison uses the same V5 file, SHA-256, state root, `box:reader` policy, Core 6.2.4, limit of five and 1,600-byte excerpt budget throughout. Tools 0.2.2 is the regular dependency. Tools 0.2.5 is a development-only alias. Each version runs its real `KnoloOpenClawService`. The [MCP example](../examples/restate-claim.mjs) separately exercises the actual local stdio host and the installed MCP server. To try an upgrade in a disposable checkout, install only the production dependencies with `npm install --omit=dev --ignore-scripts --no-audit --no-fund --save-exact @knolo/tools@0.2.5`. Confirm with `npm ls @knolo/tools @knolo/core @knolo/mcp` and run the example again. Keep the original checkout for the two-reader audit.

### What the MCP client observed

In [three isolated installs](reader-installations.json) the client asked how many of six schedules produced duplicate reservations when reads and writes were separate. With Tools 0.2.2, both the archived search and the new one supported four. With 0.2.5, the original tool returned `verification_failed`. The caller then chose the separate search, which supported four and identified its own receipt. A third run removed the new citation and the host refused to verify that search. These checks measure a simulation. They say nothing about a live reservation system.

## Count the changes

| Observation | All records | Distinct question and limit pairs |
| --- | ---: | ---: |
| Archived requests | 152 | 106 |
| Nonempty old results | 143 | 100 |
| At least one old passage missing | 40 | 29 |
| Missing a passage or a changed first result | 46 | 33 |
| Identical ordered passages on the new reader | 100 | 68 |
| Full archived search replay on the new reader | 54 | 32 |
| Fresh questions issued | 98 | 74 |
| Ordered passages after preserving terms | 152 | 106 |

The [public experiments](../proof/manifest.json) contain 56 requests. The [retrieval panels](../evaluation/evidence/manifest.json) contain 96. Some repeat the same text and limit. Both counts include the nine empty records. An empty result is not proof that a claim is false.

The 40 incomplete lists lost 51 passage occurrences. Of those 40 lists, 28 still had the original first hit. Six other lists kept every old passage and changed the first hit. These groups explain the 46 affected records. A more demanding test asks whether the question, pinned image, authorization, query result including its plan, match mode, count and ordered byte intervals replay exactly. Even an unchanged list can fail that test.

## Why the restatement works here

1. Verify the old export with the upstream CLI. Check its citation and replay the original search on the pinned reader. Read every hit and match the bytes against a card regenerated from its local experiment.
2. Build the proposed wording from the question and its retained terms. For this unquoted English archive, protect retained words ending in a comma, period or question mark with double quotes. The [function](../tools/reader-bridge.mjs) sees no expected answer, document ID, rank or search result list.
3. Search again on both readers. Require identical plans and authorization for the new wording, the same retained term texts as in the archive, and the exact original order of object IDs and UTF-8 byte ranges. Fetch and compare all the bytes. Every changed query gets an independent exported receipt, verification and citation. Unchanged queries reuse the original receipt.
4. Rerun the experiments and compare the 59 predefined integer decisions for the original, upgraded and preserved-term lists. These checks ask whether the required passage is available and what its experiment shows. The strict host separately requires the original plan and entire ordered result to replay before it answers.

The [strict MCP tool](HOST.md) remains available. The additional tool requires explicit opt-in. Neither silently falls back to a wider search or treats a recovered card as the result of the original question. For other corpora test the parser and authorization behavior independently. This bridge rejects pre-quoted input, ambiguous escaping and unsupported query formats. The counts above describe one public pack and these versions only.

## Credit

[AALWindfall's independent comparison](https://github.com/HiveForensics-AI/knolo-core/issues/294#issuecomment-8027833591) drew attention to the change. We reproduced it against our two original directories. TrialAtlas uses a fresh search to test whether preserving the old terms can recover the complete ranked list with the same hit limit. The implementation and its fixtures are local to this repository.
