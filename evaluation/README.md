# How often does the right document turn up?

The raw search remains the first request. For some questions the local [router](../tools/route.mjs) suggests a second one. It measures the overlap of normalized English word stems with the card title, filename, body and a small [editorial vocabulary](concepts.json). Rare shared terms get more weight. If two candidates are too close, the router leaves the original search alone. Otherwise it chooses two distinctive words appearing in the proposed source and runs a new query.

The router can read the source cards first. This is a navigation aid for people who have a local copy. It is a weak baseline for situations where the corpus is hidden. A probe receipt records the two keywords and the passage they returned. It does **not** certify an answer to the original question.

## Evaluation design

[Development questions](paraphrases.jsonl) informed the vocabulary. For the [separate panel](unseen.jsonl), a second agent received only the filenames and project setting. It supplied one question per file and two negative controls. Its [protocol note](PROTOCOL.md) records the limits of these labels. The holdout file was frozen before the router was scored. Neither the router nor the search process reads the expected file field. Labels are used later for scoring.

| Step | Development | Separate panel |
| --- | ---: | ---: |
| Positive questions | 24 | 24 |
| First native result is the expected file | 10 | 14 |
| Expected file in native top five | 16 | 19 |
| Extra requests | 22 | 22 |
| Expected file in either top-five list | 23 | 24 |
| Negative questions with no hits | 2/2 | 1/2 |

These are small, topic-balanced synthetic panels. The counts cannot establish an accuracy rate for user traffic. The added coverage costs up to five more excerpts per question. In the second panel, a question about the colour of copper retrieved passages on reviewer order and citation scope. No supplementary query was issued for it. Empty and irrelevant results are both reasons to seek better evidence.

## Check and repeat

The two panels used 52 original requests and 44 additional requests. All 96 passed verification and replay with the same pinned image. The receipt set in this folder is separate from the [development demonstration](../proof) which also includes a copy of the first 26 paraphrases. Repeated questions across those directories do not provide independent evidence.

~~~sh
python -B evaluation/panel.py evaluation/evidence
python -B evaluation/panel.py .trialatlas/new-panel --build
node --test tests/router.test.mjs
~~~

Run from the repository root after the [one-time install](../README.md). The first command verifies all receipts through the upstream CLI and checks their replay on a fresh MCP mount. The second performs new searches and requires an unused output directory. Compare the [result rows](results.json) and the [manifest](evidence/manifest.json). Receipt identifiers and timestamps change with each run. All shared receipt bundles are caller-redacted. Query text and excerpts remain public.

For a new public question on standard input try

~~~sh
echo '{"id":"example","query":"Can a retry double a ticket reservation?"}' | node tools/route.mjs plan
~~~

Use `batch` in place of `plan` to emit only Knolo input records. The IDs distinguish each original request from its optional probe. Never use a private question in evidence intended for publication.
