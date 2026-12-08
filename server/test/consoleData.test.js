import assert from "node:assert/strict";
import test from "node:test";
import { normalizeConfig } from "../src/gateway/config.js";
import { freshConfig } from "../src/gateway/fixture.js";
import { mockCallTrace } from "../src/gateway/aggregateTrace.js";
import { callAggregate, callerOf } from "../src/gateway/sim.js";
import { hopsOf } from "../src/hopsOf.js";
import { consoleDataOf, consolePrompts, consoleTraceOf } from "../../web/src/agent-run-tab/consoleData.js";

const HOP = (n, over = {}) => ({
  n, kind: "tool-call", from: "agent", to: "gateway", verdict: "ok", mock: true,
  request: { body: { method: "tools/call" } }, response: { status: 200 },
  title: `Step ${n}`, narrative: `Recorded step ${n}`,
  ...over,
});

function mockResult(tool = "flights__book_flight", caller = "agent") {
  const cfg = normalizeConfig(freshConfig());
  const out = callAggregate(cfg, caller, tool);
  const trace = mockCallTrace({ caller: callerOf(cfg, caller), view: "aggregate", member: null, tool, out });
  return { hops: hopsOf({ kind: "call", caller: callerOf(cfg, caller), tool, view: "aggregate", trace }), trace, run: { id: `mock-${tool}` } };
}

const REAL_RESPONSE = {
  run: { id: "real-call-1" },
  hops: [
    HOP(1, { mock: false, source: "real", request: { headers: { authorization: "Bearer <token, 27 characters, kept on the server>" }, body: { method: "tools/call" } } }),
    HOP(2, { mock: false, source: "real", kind: "gateway-check", from: "gateway", to: "gateway" }),
    HOP(3, { mock: false, source: "real", kind: "agent-reply", from: "agent", to: "agent", note: "A loopback stub supplied this reply." }),
  ],
  trace: {
    source: "real",
    request: { method: "POST", url: "http://127.0.0.1:43123/stub/mcp", headers: { authorization: "Bearer <token, 27 characters, kept on the server>" }, body: { method: "tools/call" } },
    response: { status: 200, body: { result: { content: [{ type: "text", text: "A loopback stub supplied this reply." }] } } },
    decisions: [{ id: "grant", outcome: "pass", basis: "inferred", evidence: "the stub returned a result" }],
  },
};

test("Console prompts keep the four existing use cases verbatim, in explicit categories", () => {
  assert.deepEqual(consolePrompts(), [
    { id: "trips", text: "show my upcoming trips", category: "What to type" },
    { id: "book", text: "book a business seat to Denver for $380", category: "What to type" },
    { id: "status", text: "what is the status of my flight to Toronto", category: "What to type" },
    { id: "hidden", text: "export every booking on file", category: "Try a case that stops", outcome: "DENY" },
  ]);
});

test("Console data uses the same reported Mock hops and trace as Details, with no invented tokens", () => {
  const run = mockResult();
  const data = consoleDataOf(run, { tool: "flights__book_flight" });
  assert.equal(data.run.runId, "mock-flights__book_flight");
  assert.equal(data.run.mode, "mock");
  assert.equal(data.runKey, "mock-flights__book_flight");
  assert.equal(data.hops, run.hops);
  assert.deepEqual(data.tokens, []);
  assert.deepEqual(consoleTraceOf(run.trace, "flights__book_flight"), data.trace);
  assert.equal(data.trace[0].trace, run.trace);
  assert.equal(data.trace[0].status, 200);
  assert.deepEqual(consoleTraceOf(run.trace, "flights__book_flight"), data.trace);
  assert.match(data.tokensEmpty, /Mock run carries no tokens/);
  assert.equal(data.refusalHop, null);
  assert.deepEqual(consoleDataOf(null), {
    runId: null, mode: "mock", runKey: "no-run", hops: [], trace: [], tokens: [], refusalHop: null,
    run: { runId: null, mode: "mock", runKey: "no-run", hops: [] },
    tokensEmpty: "No run yet. Run a prompt to see any tokens the run carries.",
  });
});

test("Console refusal data names the reported deny hop without inventing a policy", () => {
  const run = mockResult("flights__export_all_bookings");
  const data = consoleDataOf(run, { tool: "flights__export_all_bookings" });
  assert.equal(data.run.mode, "mock");
  assert.equal(data.refusalHop, 2);
  assert.equal(data.trace[0].status, 403);
  assert.deepEqual(data.hops[2].decision.reasons, run.trace.decisions.filter((decision) => decision.outcome === "fail").map((decision) => decision.evidence));
});

test("Console data keeps the stubbed Real run's source, exchange and redactions", () => {
  const data = consoleDataOf(REAL_RESPONSE, { tool: "flights__export_all_bookings" });
  assert.equal(data.run.runId, "real-call-1");
  assert.equal(data.run.mode, "real");
  assert.equal(data.hops, REAL_RESPONSE.hops);
  assert.equal(data.trace[0].trace, REAL_RESPONSE.trace);
  assert.equal(data.trace[0].title, "Gateway check: tools/call flights__export_all_bookings");
  assert.equal(data.trace[0].trace.decisions[0].basis, "inferred");
  assert.equal(data.trace[0].trace.request.headers.authorization, "Bearer <token, 27 characters, kept on the server>");
  assert.deepEqual(data.tokens, []);
  assert.match(data.tokensEmpty, /Real run carries no tokens to show/);
  assert.doesNotMatch(JSON.stringify(data), /Bearer lab-/);
});

test("a response without its own trace has no fabricated trace", () => {
  assert.deepEqual(consoleTraceOf(null, "flights__list_trips"), []);
  assert.deepEqual(consoleDataOf({ hops: [HOP(1)] }).trace, []);
});

// Mutation proof for the Real branch: converting the recorded Real response to Mock fails its provenance assertion.
test("Real preparation distinguishes the mode recorded by the run, not the page's current toggle", () => {
  const mockCopy = structuredClone(REAL_RESPONSE);
  mockCopy.trace.source = "mock";
  assert.notEqual(consoleDataOf(mockCopy).run.mode, consoleDataOf(REAL_RESPONSE).run.mode);
});
