import assert from "node:assert/strict";
import test from "node:test";
import { normalizeConfig } from "../src/gateway/config.js";
import { freshConfig } from "../src/gateway/fixture.js";
import { mockCallTrace } from "../src/gateway/aggregateTrace.js";
import { callAggregate, callerOf } from "../src/gateway/sim.js";
import { hopsOf, replyOf } from "../src/hopsOf.js";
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
    HOP(1, { mock: false, source: "real", kind: "prompt", from: "browser", to: "agent" }),
    HOP(2, { mock: false, source: "real", request: { headers: { authorization: "Bearer <token, 27 characters, kept on the server>" }, body: { method: "tools/call" } } }),
    HOP(3, { mock: false, source: "real", kind: "gateway-check", from: "gateway", to: "gateway" }),
    HOP(4, { mock: false, source: "real", kind: "agent-reply", from: "agent", to: "browser", note: "A loopback stub supplied this reply." }),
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
    { id: "trips", text: "show my upcoming trips", category: "Look up a trip" },
    { id: "book", text: "book a business seat to Denver for $380", category: "Change a booking" },
    { id: "status", text: "what is the status of my flight to Toronto", category: "Look up a trip" },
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
  const answer = data.hops.find((hop) => hop.kind === "agent-reply");
  assert.equal(answer.from, "agent");
  assert.equal(answer.to, "browser");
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
  assert.equal(data.refusalHop, 3);
  assert.equal(data.hops.find((hop) => hop.n === data.refusalHop).kind, "gateway-check");
  assert.equal(data.hops.find((hop) => hop.n === 4).verdict, "deny");
  assert.equal(data.trace[0].status, 403);
  assert.deepEqual(data.hops[2].decision.reasons, run.trace.decisions.filter((decision) => decision.outcome === "fail").map((decision) => decision.evidence));
});

test("Mock resource faults and Real reply faults are ERROR evidence, never policy DENY", () => {
  const cfg = normalizeConfig(freshConfig());
  cfg.members[0].reachable = false;
  const out = callAggregate(cfg, "agent", "flights__list_trips");
  const trace = mockCallTrace({ caller: callerOf(cfg, "agent"), view: "aggregate", member: null, tool: "flights__list_trips", out });
  const mockHops = hopsOf({ kind: "call", caller: callerOf(cfg, "agent"), tool: "flights__list_trips", trace });
  assert.ok(mockHops.some((hop) => hop.verdict === "error"));
  assert.ok(!mockHops.some((hop) => hop.verdict === "deny" || hop.decision?.outcome === "DENY"));
  for (const { decisions, status, outcome = "error", reply } of [
    { decisions: [{ id: "result", outcome: "fail", basis: "observed", evidence: "JSON-RPC error" }], status: 200 },
    { decisions: [{ id: "grant", outcome: "fail", basis: "inferred", evidence: "HTTP 403 policy refusal" }], status: 403, outcome: "deny", reply: { ok: false, refusal: { status: 403, message: "forbidden", layer: "policy" } } },
    { decisions: [{ id: "result", outcome: "fail", basis: "observed", evidence: "the gateway returned a JSON-RPC error: not exposed by this aggregate" }], status: 200, outcome: "deny", reply: { ok: false, refusal: { status: null, message: "not exposed by this aggregate", layer: "tool-filter" } } },
    { decisions: [{ id: "result", outcome: "fail", basis: "observed", evidence: "the call came back as an error: refused by policy" }], status: 200, outcome: "deny", reply: { ok: true, isError: true, text: "refused by policy" } },
    { decisions: [{ id: "authenticated", outcome: "fail", basis: "inferred", evidence: "HTTP 401" }], status: 401, reply: { ok: false, refusal: { status: 401, message: "unauthorized", layer: "key" } } },
  ]) {
    const realTrace = { ...structuredClone(REAL_RESPONSE.trace), decisions };
    realTrace.response.status = status;
    const hops = hopsOf({ kind: "call", caller: { id: "traveller", label: "Traveller" }, tool: "flights__export_all_bookings", trace: realTrace, ...reply }, { mode: "real" });
    assert.equal(hops.find((hop) => hop.kind === "gateway-check")?.verdict, outcome === "deny" ? undefined : "error");
    const stopped = hops.find((hop) => hop.kind === "tool-refused");
    assert.equal(stopped.verdict, outcome);
    assert.equal(Boolean(stopped.decision), outcome === "deny");
  }
});

test("Real HTTP status, skipped-auth and empty-list responses are ERROR, never PERMIT", () => {
  for (const { decisions, status, reply } of [
    { decisions: [{ id: "authenticated", outcome: "fail", evidence: "HTTP 401" }, { id: "grant", outcome: "skipped", evidence: "authentication stopped the listing" }], status: 401, reply: { ok: false, refusal: { status: 401, message: "unauthorized", layer: "key" } } },
    { decisions: [{ id: "status", outcome: "info", evidence: "HTTP 500" }], status: 500, reply: { ok: false, refusal: { status: 500, message: "upstream failed", layer: "other" } } },
    { decisions: [{ id: "authenticated", outcome: "pass", evidence: "HTTP 200" }, { id: "result", outcome: "pass", evidence: "HTTP 200" }], status: 200, reply: { ok: true, tools: [] } },
  ]) {
    const trace = { ...structuredClone(REAL_RESPONSE.trace), request: { ...REAL_RESPONSE.trace.request, body: { method: "tools/list" } }, decisions };
    trace.response.status = status;
    trace.response.body = { result: { tools: [] } };
    const hops = hopsOf({ kind: "list", caller: { id: "traveller", label: "Traveller" }, app: "stub", trace, ...reply }, { mode: "real" });
    assert.ok(hops.some((hop) => hop.verdict === "error"), JSON.stringify(hops));
    assert.ok(!hops.some((hop) => hop.kind === "agent-reply" || hop.decision?.outcome === "PERMIT"));
    assert.equal(replyOf(hops).outcome, "ERROR");
    assert.doesNotMatch(replyOf(hops).text, /0 tool\(s\) listed/);
    assert.deepEqual(hops.find((hop) => hop.kind === "gateway-check").response, hops.find((hop) => hop.kind === "tool-refused").response);
  }
});

test("Real tool errors and empty results are ERROR; policy wording alone remains a denial", () => {
  for (const { reply, expected } of [
    { reply: { ok: true, isError: true, text: "resource could not save the booking" }, expected: "ERROR" },
    { reply: { ok: true, text: "" }, expected: "ERROR" },
    { reply: { ok: true, isError: true, text: "refused by policy" }, expected: "DENY" },
  ]) {
    const trace = structuredClone(REAL_RESPONSE.trace);
    trace.response.body = { result: { content: [{ type: "text", text: reply.text }] } };
    const hops = hopsOf({ kind: "call", caller: { id: "traveller", label: "Traveller" }, tool: "flights__book_flight", trace, ...reply }, { mode: "real" });
    assert.equal(replyOf(hops).outcome, expected);
    assert.equal(hops.some((hop) => hop.kind === "agent-reply"), false);
  }
});

test("a listed-tool stop titles its retained exchange tools/list, not an unsent call", () => {
  const trace = structuredClone(REAL_RESPONSE.trace);
  trace.request.body.method = "tools/list";
  assert.equal(consoleTraceOf(trace, "flights__list_trips")[0].title, "Gateway check: tools/list");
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
