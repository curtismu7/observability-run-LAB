// Data preparation for a Real run, with the lab's own Real client and a
// credential-echoing upstream replacement. No process network or live setting.
import assert from "node:assert/strict";
import test from "node:test";
import { createReal } from "../src/gateway/real.js";
import { hopsOf } from "../src/hopsOf.js";
import { consoleDataOf } from "../../web/src/agent-run-tab/consoleData.js";
import { UC } from "../../web/src/agent-run-tab/useCases.js";

const KEY = ["lab", "traveller", "key", "0123456789"].join("-");
const TOOL = UC.find((item) => item.id === "hidden").tool;
const cfg = { ok: true, origin: "https://stub.invalid", apps: ["stub"], callers: [{ id: "traveller", label: "Traveller", key: KEY }] };

// Replacement for createHttpClient: every response belongs to this synthetic
// upstream; its deliberate key echo verifies redaction in the prepared data.
const stubClient = ({ url, capture }) => {
  let closed = false;
  return {
    async rpc(method, params) {
      if (closed) throw new Error("stub called after close");
      capture.push({
        http: "POST", rpcMethod: method,
        request: { method: "POST", url, headers: { authorization: `Bearer ${KEY}` }, body: { jsonrpc: "2.0", id: 1, method, params } },
        response: { status: 403, headers: { "content-type": "application/json" }, body: { jsonrpc: "2.0", id: 1, error: { code: -32600, message: `caller ${KEY}: ${params.name} is not exposed by this aggregate` } } },
      });
      const err = new Error(`caller ${KEY}: ${params.name} is not exposed by this aggregate`);
      err.httpStatus = 403;
      throw err;
    },
    async close() { closed = true; },
  };
};

function realResponse() {
  const real = createReal({ client: stubClient });
  return real.callHidden(cfg, "stub", "traveller", TOOL).then((result) => {
    assert.equal(result.ok, false);
    return {
      ...result,
      hops: hopsOf({ kind: "call", caller: cfg.callers[0], tool: TOOL, view: "aggregate", trace: result.trace }, { mode: "real" }),
      run: { id: "real-stub-run" },
    };
  });
}

test("Real Console data comes from the Real client result and preserves refusal provenance", async () => {
  const result = await realResponse();
  const data = consoleDataOf(result, { tool: TOOL });
  assert.equal(result.trace.source, "real");
  assert.equal(data.run.mode, "real");
  assert.equal(data.run.runId, "real-stub-run");
  assert.equal(data.hops, result.hops);
  assert.equal(data.trace[0].trace, result.trace);
  assert.notEqual(data.trace[0].status, 200, "the upstream refusal remains a refusal");
  assert.ok(data.hops.some((hop) => hop.verdict === "deny"));
  assert.ok(result.trace.decisions.every((decision) => decision.basis !== "checked"));
  assert.deepEqual(data.tokens, []);
  assert.match(data.tokensEmpty, /agent key stays on the server/);
  assert.doesNotMatch(JSON.stringify(data), new RegExp(KEY));
});

test("removing the Real branch fails the preparation provenance assertion", async () => {
  const result = await realResponse();
  const data = consoleDataOf(result, { tool: TOOL });
  const mockOnly = { ...result, trace: { ...result.trace, source: "mock" } };
  assert.notEqual(consoleDataOf(mockOnly, { tool: TOOL }).run.mode, data.run.mode);
});
