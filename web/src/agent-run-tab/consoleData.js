// Data-only preparation for the future shared ConsoleViews. This module does
// not run a scenario, call an API, or invent a token. Details and Console can
// project the exact same response from POST /api/gateway/call.
import { UC } from "./useCases.js";

/** Every existing chip, unchanged, with the category the Console displays. */
export function consolePrompts() {
  return UC.map(({ id, text, category, stops }) => ({ id, text, category, ...(stops ? { outcome: "DENY" } : {}) }));
}

/** The exchange this run already recorded; no exchange means no trace row. */
export function consoleTraceOf(trace, tool = "") {
  if (!trace?.request || !trace?.response) return [];
  const method = trace.request.body?.method === "tools/list" ? "tools/list" : "tools/call";
  return [{ step: 1, title: `Gateway check: ${method}${method === "tools/call" ? ` ${tool || ""}` : ""}`.trim(), status: trace.response.status ?? null, trace }];
}

/** A pure view of one API response; nothing in `run` is changed. */
export function consoleDataOf(run, { tool = "" } = {}) {
  if (!run) return {
    runId: null, mode: "mock", runKey: "no-run", hops: [], trace: [], tokens: [], refusalHop: null,
    run: { runId: null, mode: "mock", runKey: "no-run", hops: [] },
    tokensEmpty: "No run yet. Run a prompt to see any tokens the run carries.",
  };
  const hops = run.hops ?? [];
  const source = run.trace?.source ?? (hops[0]?.mock === false ? "real" : "mock");
  const refusalHop = hops.find((hop) => hop.verdict === "deny")?.n ?? null;
  // The request carries a server-redacted agent-key marker, never a JWT. The
  // gateway sends no token to this page in either mode, so that absence is the
  // evidence rather than a fabricated token or a decoded credential marker.
  return {
    runId: run.run?.id ?? null,
    mode: source,
    runKey: run.run?.id ?? "no-run",
    hops,
    trace: consoleTraceOf(run.trace, tool),
    tokens: [],
    refusalHop,
    run: { runId: run.run?.id ?? null, mode: source, runKey: run.run?.id ?? "no-run", hops },
    tokensEmpty: source === "real"
      ? "This Real run carries no tokens to show. Its gateway agent key stays on the server; nothing is fabricated."
      : "This Mock run carries no tokens. Its simulated credential is not a JWT; nothing is fabricated.",
  };
}
