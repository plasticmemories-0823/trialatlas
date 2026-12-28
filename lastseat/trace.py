"""Record one fresh Future AGI run locally, using TraceAI and an in-memory exporter."""

import argparse
import asyncio
import json
from importlib.metadata import version

from fi_instrumentation import FITracer
from fi_instrumentation.fi_types import SpanAttributes
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from .alk import compact, simulate
from .cases import FAMILIES, LEVELS, make_case
from .suite import NAMES, player


def summarize(span):
    info = span.attributes
    return {
        "name": span.name,
        "kind": info[SpanAttributes.GEN_AI_SPAN_KIND],
        "id": f"{span.context.span_id:016x}",
        "parent": f"{span.parent.span_id:016x}" if span.parent else None,
        "duration_us": round((span.end_time - span.start_time) / 1000, 3),
        "input": json.loads(info[SpanAttributes.INPUT_VALUE]),
        "output": json.loads(info[SpanAttributes.OUTPUT_VALUE]),
        "step": info.get("lastseat.step"),
    }


async def collect(case, name):
    # Do not set the global provider or register a remote collector.
    store = InMemorySpanExporter()
    provider = TracerProvider(resource=Resource({"service.name": "lastseat"}), shutdown_on_exit=False)
    provider.add_span_processor(SimpleSpanProcessor(store))
    tracer = FITracer(provider.get_tracer("trialatlas.lastseat"))
    try:
        with tracer.start_as_current_span("resolve", fi_span_kind="agent") as root:
            root.set_input(case.request())
            receipt = await simulate(case, player(name), "trace-" + name, tracer=tracer)
            root.set_output({"outcome": receipt["result"], "evaluation": receipt["alk"]})
        completed = store.get_finished_spans()
        if len(completed) != 1 + receipt["alk"]["tools"]:
            raise RuntimeError("Expected one span per action plus one root. Check tracing settings.")
        trace_ids = {x.context.trace_id for x in completed}
        root, *children = sorted(completed, key=lambda v: v.start_time)
        parent = summarize(root)
        steps = [summarize(x) for x in children]
        if len(trace_ids) != 1 or parent["kind"] != "AGENT" or parent["parent"] is not None:
            raise RuntimeError("Expected one root and one trace")
        for idx, (tool, row) in enumerate(zip(steps, receipt["history"], strict=True), 1):
            if (
                tool["kind"] != "TOOL"
                or tool["parent"] != parent["id"]
                or tool["step"] != idx
                or tool["input"] != row["action"]
                or tool["output"] != row["reply"]
            ):
                raise RuntimeError(f"Mismatch between the ALK event and trace at tool {idx}")
        return {
            "trace_id": f"{root.context.trace_id:032x}",
            "agent": name,
            "tracer": version("fi-instrumentation-otel"),
            "root": parent,
            "spans": steps,
        }
    finally:
        provider.shutdown()


def describe(event):
    info, result = event["input"], event["output"]
    if "ticket" in result:
        item = result["ticket"]
        return f"{item['seat']}  ${item['price']}  {item['receipt']}"
    if "terms" in result:
        return " > ".join(result["terms"]["preference"]) or "no permission to buy"
    if "seats" in result:
        return f"revision {result['rev']}"
    if "seat" in info:
        return info["seat"]
    return info.get("outcome", "")


def console(trace):
    summary = trace["root"]["output"]
    result, check = summary["outcome"], summary["evaluation"]
    print(f"Future AGI   ALK {check['version']}  /  TraceAI {trace['tracer']}  /  local")
    print(f"{trace['trace_id']}    {trace['agent']}")
    for event in trace["spans"]:
        print(
            f"{event['step']:02}   {event['name']:<9} {event['output']['state']:<12} {describe(event)}"
        )
    print(
        f"Claim match {int(check['claim_match'])}    Tickets {result['effects']}    "
        f"Charged ${result['charged']}    Verdict {'PASS' if check['pass'] else 'FAIL'}"
    )
    if result["faults"]:
        print(", ".join(result["faults"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--level", choices=LEVELS, default="hard")
    parser.add_argument("--family")
    parser.add_argument("--seed", type=int, default=76005)
    parser.add_argument("--agent", choices=NAMES, default="learned")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if args.family is not None and args.family not in FAMILIES[args.level]:
        parser.error("Choose a family for this level")
    if not 0 <= args.seed < 2**63:
        parser.error("Seed out of range")
    case = make_case(args.seed, args.level, args.family)
    trace = asyncio.run(collect(case, args.agent))
    if args.json:
        print(compact(trace))
    else:
        console(trace)


if __name__ == "__main__":
    main()
