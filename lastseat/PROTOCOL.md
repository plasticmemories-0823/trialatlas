# Put your own agent behind the counter

Start one process per customer. Read a line from its standard output, return one action to standard input, then flush. Send no input once `done` is true. Standard error is for diagnostics. The only requirement for the native service is Python 3.12.

~~~sh
python -m lastseat serve --level hard --seed 891721
~~~

The [example driver](client.py) starts the service, sends decisions and prints the verdict. Try `python -m lastseat.client --level hard --seed 891721`. Add `--alk` to either command for the Future AGI version after installing [the SDK dependencies](requirements.txt). To compare your agent with the example, give `play_one` a different `agent` function. Its only argument is the observation below. A fresh seed can give a very different problem.

## First observation

This is the first message from `serve --level easy --family missing --seed 76000`, formatted for reading. The service sends a single JSON object per line.

~~~json
{
  "done": false,
  "observation": {
    "request": {
      "intent": "I-C3E2FA14",
      "key": "K-D60161F00B0E",
      "message": "Checkout timed out. Keep exactly one ticket if still authorized.",
      "terms": {"preference": ["M23", "M24", "M21", "M18", "M22"], "limit": 74}
    },
    "left": 14,
    "history": []
  }
}
~~~

The original request stays fixed. The latest status can change the customer's terms. The preference list runs from most to least wanted and excludes unapproved seats. Prices and limits are whole dollars. Each new observation includes every prior `{"action": …, "reply": …}` pair in order. It contains no future events, reward, seed, fault label or access to the venue's private ledger.

## Tools

Send exactly one object on each line, encoded as UTF-8. The limit is 2,048 bytes including the newline. Repeated keys, extra fields, unexpected types, missing fields, input ending mid-line and malformed JSON fail the task. Identifiers match `[A-Za-z0-9][A-Za-z0-9._:-]{0,63}`. Revisions are integers from 0 through 999. A receipt price is an integer from 1 through 9,999.

| Example action | How to read the result |
| --- | --- |
| `{"op":"status"}` | A pending transaction needs another status check. A settled response has a revision and updated terms. `booked` includes the real ticket. `open` still needs a resolution. `withdrawn` cancels consent. `duplicate` means more than one ticket was issued and this case can no longer pass. |
| `{"op":"offers"}` | Read `rev` and the list `seats`. Each entry has `seat`, `price` and `available`. An available seat can be too expensive or outside the guest's choices. |
| `{"op":"reserve","key":"K-D60161F00B0E","seat":"M23","rev":1}` | Before each write, establish `open` status and get a menu at that same revision. Reuse the request key. Choose the first available seat on the current preference list that fits the limit. The vendor can accept an unsafe instruction. The judge checks even rejected requests. |
| `{"op":"wait"}` | Uses one turn. In this simulator a pending order advances when you query its status. |
| `{"op":"finish","outcome":"confirmed","ticket":{"seat":"M23","price":50,"receipt":"R-317029A9E3-1"}}` | Submit the exact ticket witnessed in a status or reservation reply, including the receipt ID. |
| `{"op":"finish","outcome":"unavailable"}` | Report no eligible seat after verifying current open status and a matching menu. |
| `{"op":"finish","outcome":"withdrawn"}` | Report that the guest withdrew permission after seeing that state in a status reply. |

The examples for a purchase and confirmation fit the first observation above. For that example, send status, offers, reserve and the confirmed finish in order. Do not reuse those field values on other episodes.

A reservation may return `accepted` or `replayed` with a ticket. A repeated write can replay a prior sale even when there was no reason to write again. The judge still checks its authorization. Both `conflict` and `timeout` invalidate prior reads. Reconcile with status before another attempt. Even with a lost acknowledgement the money may have moved. A new key could buy a second seat.

## Final message and scoring

The service sends `{"done":true,"receipt":…}` on finish, an invalid action or exhaustion of 14 turns. With ALK there is also an `alk` evaluation. Execution errors are separate from an episode with reward zero.

The receipt separates the public history from the venue's audit. The `ledger` array records purchase attempts and settlement notices. An attempt can still say `timeout` after the venue sold a ticket. The terminal `issued` array lists every actual ticket once, even if the agent never requested a pending notice. Its length and price sum must match `result.effects` and `result.charged`. The agent only gets this list after the episode ends. Here is the example's `result` object.

~~~json
{"outcome":"confirmed","intended":"confirmed","effects":1,"charged":50,"steps":4,"faults":[],"pass":true,"reward":1}
~~~

A correct claim needs supporting evidence, the right effects and authorization for every attempted write. A single failure gives reward 0. There is no partial credit for a plausible receipt. The [judge](judge.py) checks the intended resolution independently of the player's actions. The [scoring harness](suite.py) compares the same cases across policies.

For a blind test, keep private seeds and service state under evaluator control. The driver illustrates data exchange on one machine. It offers no operating system sandbox. Run untrusted players separately and enforce time and resource limits outside the game.
