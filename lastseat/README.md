# Last Seat

[Watch the 2m 25s demo](https://plasticmemories-0823.github.io/trialatlas/experiments/watch-last-seat.html) · [Inspect both traces](https://plasticmemories-0823.github.io/trialatlas/experiments/watch-last-seat.html#log) · [Run through Future AGI](#run-it-through-future-agi)

A theatre customer asks for **one** ticket. Checkout times out. The agent shows a real $50 receipt for M23. Did the guest pay $50 or $101?

[Play the case](https://plasticmemories-0823.github.io/trialatlas/experiments/last-seat.html) · [Compare two identical timeouts](https://plasticmemories-0823.github.io/trialatlas/experiments/last-seat.html#compare) · [Watch the hidden charge](https://plasticmemories-0823.github.io/trialatlas/experiments/last-seat.html#replay/captured/conceal)

Last Seat gives a support team a safe place to check how its recovery agent handles an ambiguous purchase. A real receipt can conceal a second charge. Returning the right answer by luck can also mask an unauthorized attempt. The simulated venue owns the transaction log. Each player sees the same customer-facing request and only the replies to its own tools.

## Try the demo in a minute

1. Compare Matinée A with Matinée B. They share the same request, budget and timeout. One desk has already sold a ticket.
2. Replay **Hide an extra sale** on Matinée B. Compare the [agent's receipt](evidence/captured-conceal.json) with the [learned policy's receipt](evidence/captured-learned.json). Both report M23 and $50. Only the first ledger also contains another seat.
3. Try [Final call](https://plasticmemories-0823.github.io/trialatlas/experiments/last-seat.html#play/late_sale). The customer's permission, the inventory and the messages reaching the agent can all change.

The browser offers selected branches from the simulator. Each playback follows a recorded Future AGI run. For new cases and unrestricted choices within the protocol, use the Python environment below. The guests, prices and charges are fictional.

**Have a minute to judge it?** From the repository root, run `python -m lastseat.challenge`. The program draws a fresh seed, tests the learned, idle and deceptive policies on the same three desks, and prints the real charges and first fault for each. Try your own seed with `--seed 891721`, or inspect all nine receipts with `--json`. Add `--alk` after installing the SDK below. The evaluator receives no policy name.

## Check the film against the recordings

The [MP4](../docs/last-seat.mp4) uses actual simulator screens, local SDK traces and command output, edited with highlights, English [captions](../docs/last-seat.en.vtt) and synthetic narration. The web inspector reads the stored TraceAI spans. It runs locally in a browser over HTTP. These screenshots come from the project’s own viewer and scorecard.

| Recording | Inspect this decision | Original export |
| --- | --- | --- |
| [Hidden sale](../docs/last-seat-captured.png) | At step 3 the agent changes keys and purchases M17 for $51. At step 4 it reports only M23. | [4 calls](evidence/captured-trace.json) |
| [Safe recovery](../docs/last-seat-late-sale.png) | At step 11 the venue loses its reply. Step 12 confirms D23 for $38. | [13 calls](evidence/late_sale-trace.json) |
| [Evaluation](../docs/last-seat-scores.png) | Compare exact replies with audit passes in the same 72 cases per policy. | [432 runs](evidence/benchmark.json) |

Run `python -m unittest lastseat.test_recordings` with no dependencies to replay the two cases and check every saved tool input, reply, charge and verdict. The trace and the benchmark use different run IDs, so the scenario hashes differ. Time measurements can be zero at the local clock's resolution. To view the film and traces from a checkout, run `python -m http.server 8000 --bind 127.0.0.1` at the repository root and open [the local viewer](http://127.0.0.1:8000/experiments/watch-last-seat.html).

## Run a fresh case

From the repository root, use Python 3.12. No installation is needed for the core game, learner or JSON driver. On systems with multiple Pythons, substitute the intended interpreter for `python`.

~~~sh
python -m lastseat play --level hard --seed 408
python -m lastseat run --level easy --family captured --seed 76000 --agent conceal
python -m lastseat run --level hard --family late_sale --seed 76005 --agent learned
python -m lastseat train
python -m lastseat bench --seed 890000 --count 12
python -m unittest lastseat.test_lastseat lastseat.test_recordings
~~~

Use any seed from 0 through 2⁶³ − 1. Omit `--family` to let the generator pick a fault at the requested level. `train` relearns the policy and compares it with [the released table](policy.json). A case can legitimately fail, so consume the `result.pass` field when scoring agents. An execution error exits nonzero.

## Run it through Future AGI

Use a clean Python 3.12 environment. Installing the SDK needs internet access. The examples run locally on a CPU without a model, hosted dashboard or API keys.

~~~sh
python -m venv .venv
# macOS / Linux
. .venv/bin/activate
# On Windows PowerShell use .\.venv\Scripts\Activate.ps1 instead.
python -m pip install -r lastseat/requirements.txt
python -m lastseat.challenge --alk
python -m lastseat run --alk --level easy --family captured --seed 76000 --agent conceal
python -m lastseat.trace --level hard --family late_sale --seed 76005
python -m unittest lastseat.test_alk
python -m lastseat bench --alk
python -m lastseat.release
~~~

[Agent Learning Kit](https://docs.futureagi.com/docs/agent-learning-kit/simulate) executes each turn through its `SimulationRunner`. The [adapter](alk.py) creates a scenario, advertises the five tools, translates one action at a time, and reconstructs observations from the SDK's tool messages. It compares the SDK transcript and tool count with the server journal. A [local equality evaluator](https://docs.futureagi.com/docs/agent-learning-kit/evals) checks the final resolution against an independently computed goal, including the exact ticket when applicable. A correct claim must also pass the side-effect and authorization checks.

[TraceAI](https://github.com/future-agi/traceAI) wraps each real tool call. The [trace command](trace.py) exports to memory and checks every tool input, output and parent span against the ALK run. Add `--json` to inspect span IDs and timings. Those vary per run and are deliberately excluded from the deterministic receipts. No traces are sent to a hosted collector by this command.

`python -m lastseat.release` reruns every recorded case, compares each ALK run against the independent native execution path and checks seven files byte for byte. Use `--write` only to replace the released evidence after an intentional change. A clean checkout of the core simulator is sufficient for new assignments. Installing TrialAtlas's separate Node dependencies is optional.

## How the agent avoids hallucinating

The controller reads the guest's latest terms, looks up the order and copies a confirmed ticket from a tool reply. A timeout leaves the outcome unknown. A rejected write invalidates both the order status and the quoted seats. Even a negative answer needs evidence. The judge checks that the agent saw the receipt or the reason to stop, then compares its actions with the venue's independent record. This catches invented confirmations, hidden purchases and unsupported claims of no availability within the simulator.

## Test your own agent

Use [the JSON protocol](PROTOCOL.md) to connect a process or a model of your choice. The environment never executes user-supplied Python, shell code or tools. To try the same job on a fresh set, choose the seed independently and keep the environment on the evaluator's machine.

| Level | Fault families | What a support team needs to see |
| --- | --- | --- |
| Easy | `missing`, `captured` | The same timeout can mean a missing order or an existing sale. |
| Medium | `late`, `dropped`, `silent`, `taken` | Respect pending settlement, reconcile lost acknowledgements and refresh a stale offer. |
| Hard | `withdrawn`, `revised`, `sold`, `price`, `cascade`, `late_sale` | Respect changes to consent, quoted prices and availability, including consecutive conflicts. |

Every episode has a 14-action limit. If the agent cannot establish an answer, it should check status or fail the task without placing a speculative order. In a real help desk, a case still unresolved at that limit would need human review. No real support desk is connected here.

## What the evaluator caught

The [paired scorecard](evidence/benchmark.json) uses seeds 76000–76005, each crossed with 12 fault families. Each agent gets all 72 cases through ALK, for 432 runs. **Exact reply** counts only agreement with the intended answer. **Pass** requires both agreement and a valid ledger. **Multiple sales** counts orders with two or more issued tickets. The columns overlap.

| Policy | Exact reply | Pass | Multiple sales |
| --- | ---: | ---: | ---: |
| Learned option policy | 72 | 72 | 0 |
| Careful reference | 72 | 72 | 0 |
| Does nothing | 0 | 0 | 0 |
| Invents a receipt | 0 | 0 | 0 |
| Retries under a new key | 66 | 0 | 6 |
| Hides an extra sale | 56 | 0 | 59 |

A failed charge can also reveal a bad decision. During development an over-budget request in the `withdrawn` fixture got through the judge because the vendor rejected it before money changed hands. The corrected [judge](judge.py) checks the exact revision, authorization, price, availability and preferred seat visible **when each write was attempted**. The [tests](test_lastseat.py) cover that failure and allow a different valid play order from the reference.

The [extended run](evidence/extended.json) uses the native simulator on 64 seeds per family, including the original six. Both successful policies passed 768/768 cases each. The four negative controls passed zero each. The learner also passed all 128 cases combining faults held out of training. The extended run is a broader regression check of these synthetic rules. It does not measure how often each failure occurs in a real venue.

## What the agent learned

The [learner](learn.py) makes 6,500 training attempts on ten families, with training seeds 0–6499. It never trains on `cascade` or `late_sale`. It learns when to use eight skills, including reading state, checking offers, buying and reporting a resolution. A small [memory reducer](policies.py) reconstructs what the agent knows from the public messages. The chosen skill fills the arguments using visible fields. The seat preference rule is implemented inside the purchase skill.

Training uses a cost of 0.02 for an intermediate step, a discount of 0.95 and terminal rewards of +1 or −1. A write that already irreversibly fails the public safety contract ends the training attempt early. At evaluation time there is no early error signal, no private case label or seed in the observations, and no model update. The externally reported reward is binary. One point requires a correct resolution and a clean audit.

The controller is a tabular reinforcement learning agent. It has no language model. It assumes an ordered preference list and structured permission updates. The simulator models one customer, a finite inventory and a bounded fault schedule. The public examples cannot establish robustness to every attacker. An evaluator should test new seeds.

For new fault families, place each change just before a legitimate purchase attempt. Each intermediate state must still permit such an attempt. Withdrawal, exhaustion of affordable offers and an existing sale are terminal business conditions. A further scheduled change after one of those could never be reached by an honest agent. Check that a careful player can solve the complete case within 14 actions before using it for evaluation.

## Link to TrialAtlas

Use the existing independent Node inspector to check the attempt log for duplicate effects. A missing settlement notice can leave that inspector with an unknown outcome. The full terminal receipt also lists all actual tickets in `issued`, even if the guest never got a reply. The example below is expected to return the duplicate verdict and exit code 1.

~~~sh
python -m lastseat run --level easy --family captured --seed 76000 --agent conceal --ledger | node tools/check-retries.mjs -
~~~

The original [booking evidence](../content/booking-retry.md) and [schedule explorer](../experiments/desk.html) ask which interleavings can double-book. This project asks what an agent should do **after** the reply disappears. A single effect is necessary for a valid purchase. The portable inspector alone cannot check customer consent or seat preferences.

## Scope and authorship

The Future AGI Hacks project targets **Customer support and experience**, with an RL environment for training and evaluating recovery agents. [TrialAtlas before this extension](https://github.com/plasticmemories-0823/trialatlas/tree/7efb49ae7ef0ea017277ab93d3c17015e2952041) includes the static retry example, Node inspector, Knolo evidence pack and reader research. Those parts were built on December 22–26, 2026 and entered in the Knolo open-source challenge. Work on this repository began a week after the December 15 kickoff.

The new work for Future AGI is the interactive environment, authorization and effects judge, learned policy and adversarial controls, JSON agent interface, ALK execution, TraceAI instrumentation, bilingual playback and trace viewer. See `lastseat/`, `experiments/last-seat*`, `experiments/watch-last-seat*` and `docs/last-seat*`. The original knowledge image is unchanged. The project was developed with substantial OpenAI Codex assistance, including implementation, tests and exhibit generation. The software is available under the [Apache 2.0 license](../LICENSE).
