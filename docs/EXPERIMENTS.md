# What did the receipt actually support?

A box office loses a booking reply. The agent retries. How many orders were duplicated?

Open the [interactive box office](../experiments/desk.html) in a browser. Choose ABAB and compare **Separate checks** with **Atomic insert**. Play the same four steps again with **New key on retry**. The coloured seats show changes to the ledger. The letters identify the requests that reserved them. Select a claim below the simulation to see why a verified passage can still contradict an answer.

[Replay the experiment](../experiments/operations.py) and [read its card](../content/booking-retry.md). Each of two attempts must read before it writes. There are six ways to interleave those four steps. In AABB and BBAA the second read sees the first reservation. In the other four schedules both attempts see an empty ledger. A separate read followed by a write can then sell the same intent twice.

| Claim attached to the same search | Decision | Reason |
| --- | --- | --- |
| Four schedules doubled the booking with separate checks and writes. | supported | Four of the six ledger traces end with two seats. |
| Six schedules doubled the booking with separate checks and writes. | contradicted | Six is the result for a different policy that changes the intent key on every retry. |
| No live customer experienced a duplicate booking. | abstain | The experiment measures simulated schedules only. |

These are deterministic simulations. The programs exhaust some small spaces and explicitly list other fixtures. The 516 trace rows mix events, schedules, examples and possible outcomes. They have no common statistical denominator. No customer records or model runs are included.

## Reproduce the decision

Run from the checkout root. The experiments use Python 3.10 or later with the standard library. The receipt checks also use the project's pinned Node dependencies. See [runtime setup and portable verification](RUNTIME.md) for installation and MCP details.

~~~sh
python -B -m experiments check
python -B -m experiments replay booking-retry
python -B -m unittest discover -s tests/experiments -v
~~~

The first command reruns every card and compares the generated text to the committed Markdown. The second prints the two attempts' interleavings, results and exact citation paragraph. The tests include a local build and a two-query receipt replay.

For a fresh end-to-end run, choose unused output directories. These Bash commands keep raw records out of the shared proof directory.

~~~sh
node tools/atlas.mjs build --source content --out .trialatlas/venue
node tools/atlas.mjs batch --pack .trialatlas/venue --out .trialatlas/evidence < experiments/questions.jsonl > /dev/null
python -B -m experiments score --pack .trialatlas/venue --evidence .trialatlas/evidence --show retry
~~~

In PowerShell 7 replace the batch line with the following pipeline.

~~~powershell
Get-Content -Encoding utf8 -LiteralPath experiments/questions.jsonl | node tools/atlas.mjs batch --pack .trialatlas/venue --out .trialatlas/evidence > $null
~~~

Both `score` and `claim` run the project's Knolo verifier before reading the returned passages. This rebuilds the source, checks the pack and the portable exports, and repeats every query in the supplied batch. Allow time for the CLI to verify and cite each receipt. Use the same source files and runtime as the image publisher. Keep the pack, supporting documents and proof directory unchanged during a review.

## Check the browser exhibit

The standalone HTML opens from disk and contains all 24 cards, all 18 booking timelines and the three structured judgments. It makes no network requests and runs no model. The page shows an offline snapshot. To check the embedded data against freshly verified evidence, run the following command after the batch above.

~~~sh
python -B -m experiments.desk --pack .trialatlas/venue --evidence .trialatlas/evidence
~~~

This command rebuilds the public measurements and compares the data block, including the image digest, state root, source object and citation paragraph. Repeated runs omit query-specific receipt IDs and timestamps from the snapshot. To generate an updated copy after changing a case, append `--out .trialatlas/desk.html` and review the new file before replacing the exhibit. The HTML and its rendering logic are separate from the Knowledge Image.

For an optional interaction check, use [browser_check.py](../tests/experiments/browser_check.py) in an environment with Playwright for Python and Chromium. It exercises all policy and schedule combinations, each step, the library and the verdicts at five viewport widths. The script accepts `--executable` with the path to an installed Chromium browser.

~~~sh
python -B tests/experiments/browser_check.py
~~~

## Check a figure for a different question

Choose an ID in the query manifest and a field from a local `replay`. Supply the field as `card-name.measurement`. This example proposes a capacity of 80 for the current blue gallery evening listing.

~~~sh
python -B -m experiments replay citation-scope
python -B -m experiments claim --pack .trialatlas/venue --evidence .trialatlas/evidence --id gallery --field citation-scope.current_capacity --equals 80
~~~

The result is `contradicted`. Four sources mention 80, but only one matches the exact room, performance and status. It gives 65. A human can inspect the returned quote and open the saved citation identified in the JSON. A separate query for a lunar eclipse gives an allowed receipt with zero hits. It cannot support even a correct number from another card.

The checker compares an integer with the recomputed value of the named field. It requires the whole card in the retrieved passage. Missing cards and unmeasured fields cause abstention. A changed passage or failed replay stops the command. The program has no general language understanding. The person or agent choosing a field must still justify why it answers the question. Knolo attests to the query record and returned passages. Reviewing the scenario assumptions and code is a separate step.

## Pick a release test

| Decision | Experiments |
| --- | --- |
| Can a second attempt change state twice? | [Booking retry](../content/booking-retry.md), [concurrent edits](../content/concurrent-edits.md), [tool replay](../content/tool-replay.md) |
| What happens after a prior decision changes? | [Approval expiry](../content/approval-expiry.md), [partial rollback](../content/partial-rollback.md), [callback order](../content/callback-order.md), [price cache](../content/quote-cache.md) |
| Will the agent finish within the limits? | [Tool calls](../content/action-budget.md), [context truncation](../content/context-window.md), [latency](../content/deadline-tail.md), [missing outcomes](../content/missing-results.md), [human reviews](../content/handoff-capacity.md) |
| Does an upgrade earn its headline gain? | [Paired changes](../content/paired-deltas.md), [case mix](../content/case-mix.md), [group leakage](../content/group-leakage.md), [selection bias](../content/best-run.md), [parser change](../content/model-drift.md), [blinded votes](../content/blind-review.md) |
| Can every user act on the answer? | [Keyboard reachability](../content/keyboard-paths.md), [accessible names](../content/accessible-names.md), [duration units](../content/duration-units.md) |
| Can the sources carry the conclusion? | [Claim scope](../content/citation-scope.md), [mirrored reports](../content/mirrored-reports.md), [complete evidence chains](../content/source-coverage.md) |

## Development measurements

The [questions](../experiments/questions.jsonl) and [expected cards and verdicts](../experiments/expectations.json) were authored alongside this pack. They check behavior on known requests. They cannot estimate the hit rate for unfamiliar users or establish which agent works best in production.

| Check | Observed in the reference run |
| --- | --- |
| Generated source | 24 cards, 146 integer fields, largest card 938 UTF-8 bytes |
| Image | 37,762 bytes, one chunk per card |
| Single-card questions | 24 of 24 expected cards ranked first, mean reciprocal rank at five 1.000 |
| Two-card searches | All four OR queries returned both required cards within five hits |
| Unrelated searches | Both returned zero hits with allowed query receipts |
| Query replay | 30 verified, 30 replayed, 23 partial matches, five any matches, two empty |
| Integer checks | 59 of 59 as expected, split into 32 supported, 24 contradicted and three abstentions |

The search match mode describes how query terms matched. A partial match can still bring back the most useful source. For each single-card question the scoring script records the reciprocal of the expected card's rank, counting a miss as zero. Joint queries require every designated card. Empty controls require an empty hit list. Each entry in `checks` contains a field, proposed integer and expected verdict. Assertions in the same record share evidence and are correlated.

Image SHA-256 is `4c32c6ec7ee4f04214d767f7936ce7eef90315e1c7b76eac8e44eac3a6e1c6f3`. The state root is `sha256-69b4f7ddd219e3de3126e70fbbf468425705e787ab109433d51193b9ef342689`. The reference run used Windows, Node 24.14.0 and Python 3.10.11. The experiment tests also passed on Python 3.12.14.

## Add an independent question or a new card

For an independent query, use a new ID and a separate label sheet. A batch containing all development questions can include additional queries. The CLI verifies every receipt and lists the extra IDs under `ungraded_ids`. A `claim` check can use any verified ID. Omitting a development question, changing its query or changing its limit stops `score`. The command exits with code 1 for a missing required hit, a nonempty negative control or an unexpected verdict. Protocol and input errors exit with code 2.

For a new experiment, register a `Case` in one of the four modules imported by [deck.py](../experiments/deck.py). Its function returns a `Run` with exact integers and a trace. Expose every measurement in the result paragraph, keep the input and the limitation readable on their own, and add a test using a second calculation or control. Generate a fresh source tree with `python -B -m experiments render --out .trialatlas/new-content`. Compare it before replacing the old cards, add development questions and update the counts in the tests. A changed source needs a new pack and new proof. Preserve the earlier release if old citations must remain verifiable.

OpenAI Codex produced the original experiments, synthetic fixtures, cards and development queries with tests. They are part of this Apache-2.0 project.
