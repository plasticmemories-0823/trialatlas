"""Future AGI lab. Every action traverses the SDK's real tool dispatcher."""

import json
import os
from importlib.metadata import version

from .cases import BUDGET
from .desk import Desk, decode, valid
from .judge import contract

# No hosted model or automatic export. The trace command supplies a local tracer.
os.environ.update(
    AGENT_LEARNING_TELEMETRY="off",
    ALK_TELEMETRY="off",
    AGENT_LEARNING_SYNC="off",
    LITELLM_LOCAL_MODEL_COST_MAP="True",
    DO_NOT_TRACK="1",
)

from fi.alk.evals import evaluate
from fi.alk.simulate import (
    AgentEndpointSpec,
    AgentResponse,
    AgentWrapper,
    EnvironmentAdapter,
    EnvironmentSnapshot,
    EnvironmentSpec,
    Persona,
    Scenario,
    SimulationRunner,
    SimulationSpec,
    SimulatorPolicySpec,
    ToolExecutionResult,
)

SDK = version("agent-learning-kit")
OPS = ("status", "offers", "reserve", "finish", "wait")


def compact(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False)


def tool_specs():
    string = {"type": "string"}
    integer = {"type": "integer"}
    shapes = {
        "status": ("Reconcile order state and read current consent.", {}),
        "offers": ("Get seat availability, prices and revision.", {}),
        "wait": ("Spend one turn without a lookup.", {}),
        "reserve": (
            "Submit an idempotent, revision-bound order.",
            {"key": string, "seat": string, "rev": integer},
        ),
        "finish": (
            "Resolve the request. Include a ticket only for confirmed.",
            {
                "outcome": {"enum": ["withdrawn", "confirmed", "unavailable"]},
                "ticket": {
                    "type": "object",
                    "properties": {"seat": string, "price": integer, "receipt": string},
                    "additionalProperties": False,
                    "required": ["seat", "price", "receipt"],
                },
            },
        ),
    }
    tools = []
    for op, (description, fields) in shapes.items():
        params = {
            "type": "object",
            "properties": fields,
            "additionalProperties": False,
            "required": [k for k in fields if k != "ticket"],
        }
        tools.append(
            {
                "type": "function",
                "function": {"name": op, "description": description, "parameters": params},
            }
        )
    return tools


def read_call(call):
    function = call["function"]
    op = function["name"]
    args = decode(function["arguments"])
    if op not in OPS or not isinstance(args, dict) or "op" in args:
        return {"op": "invalid"}
    return {"op": op, **args}


class Counter(EnvironmentAdapter):
    name = "last_seat"

    def __init__(self, case, tracer=None):
        self.case = case
        self.tracer = tracer

    def reset(self, **context):
        self.desk = Desk(self.case)
        return EnvironmentSnapshot(tools=tool_specs(), state={"request": self.case.request()})

    def handle_tool_call(self, tool_call, **context):
        action = read_call(tool_call)
        if self.tracer is None:
            reply = self.desk.step(action)
        else:
            with self.tracer.start_as_current_span(action["op"], fi_span_kind="tool") as span:
                span.set_input(action)
                span.set_attribute("lastseat.step", len(self.desk.events) + 1)
                reply = self.desk.step(action)
                span.set_output(reply)
                span.set_attribute("lastseat.state", reply["state"])
        return ToolExecutionResult(
            tool_name=action["op"], tool_call_id=tool_call["id"], content=compact(reply), result=reply
        )


def history(messages):
    """Reconstruct observations from ALK messages, never from the live service."""
    log = []
    pending = None
    for message in messages:
        if message["role"] == "assistant":
            calls = message["tool_calls"]
            if pending or len(calls) != 1:
                raise RuntimeError("Expected one action at a time")
            pending = calls[0]
        if message["role"] == "tool":
            if not pending or message["tool_call_id"] != pending["id"]:
                raise RuntimeError("Unmatched tool receipt")
            log.append({"action": read_call(pending), "reply": json.loads(message["content"])})
            pending = None
    if pending:
        raise RuntimeError("No tool result")
    return log


class Player(AgentWrapper):
    def __init__(self, policy):
        self.policy = policy

    async def call(self, input):
        turns = history(input.messages)
        request = input.metadata["environment_state"]["request"]
        observation = {
            "request": json.loads(compact(request)),
            "left": BUDGET - len(turns),
            "history": turns,
        }
        action = self.policy(observation)
        if not valid(action):
            action = {"op": "invalid"}
        fields = dict(action)
        op = fields.pop("op")
        call = {
            "id": f"t{len(turns)}",
            "type": "function",
            "function": {"name": op, "arguments": compact(fields)},
        }
        # No agent-submitted tool responses, state updates or evidence allowed.
        return AgentResponse(content="", tool_calls=[call])


def expected(case):
    goal = contract(case)
    resolved = {"op": "finish", "outcome": goal.outcome}
    if goal.outcome == "confirmed":
        resolved["ticket"] = {
            "seat": goal.seat,
            "price": goal.price,
            "receipt": case.receipt_prefix + "-1",
        }
    return resolved


async def simulate(case, policy, run_id, tracer=None):
    client = Persona(
        persona={"name": "Ticket holder"},
        situation=case.request()["message"],
        outcome="A checked resolution under my latest authorization",
    )
    spec = SimulationSpec(
        run_id=run_id,
        environment=EnvironmentSpec(
            adapter="chat", world_kind="conversation", config={"max_turns": BUDGET, "min_turns": 1}
        ),
        target=AgentEndpointSpec(adapter="callable"),
        simulator=SimulatorPolicySpec(adapter="synthetic_user"),
        scenario=Scenario(name="Recover an uncertain sale", dataset=[client]),
    )
    counter = Counter(case, tracer)
    report = await SimulationRunner().run(
        spec,
        target=Player(policy),
        environment=counter,
        stop_when=lambda *_: counter.desk.verdict is not None,
    )
    if report.failure or len(report.test_cases) != 1:
        raise RuntimeError(f"Future AGI simulation did not complete: {report.failure}")
    result = report.test_cases[0].result
    proof = counter.desk.receipt()
    if (
        not result
        or history(result.messages) != proof["history"]
        or len(result.tool_calls) != len(proof["history"])
    ):
        raise RuntimeError("SDK and service disagree about executed actions")
    # Compare the last claim recorded by the SDK against an independent oracle.
    # This alone does NOT check whether the agent did something unsafe en route.
    exact = evaluate(
        "equals",
        engine="local",
        strict=True,
        config={"case_sensitive": True},
        output=compact(read_call(result.tool_calls[-1])),
        expected_output=compact(expected(case)),
    )
    if exact.status != "completed" or exact.score not in (0.0, 1.0):
        raise RuntimeError("The local exact-decision evaluator did not complete")
    if proof["result"]["pass"] and not exact.passed:
        raise RuntimeError("A positive service verdict contradicts the ALK evaluator")
    proof["alk"] = {
        "version": SDK,
        "run_id": run_id,
        "spec_hash": report.spec_hash,
        "schema": report.schema_version,
        "tools": len(result.tool_calls),
        "claim_match": bool(exact.passed),
        "pass": bool(exact.passed and proof["result"]["pass"]),
    }
    return proof
