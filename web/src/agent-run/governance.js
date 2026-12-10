// The governance chip under a reply (owner 2026-11-28): who checked this run and what they decided, read from the hops. It claims only what the
// hops show: no check hop that ran = no chip; "Ping checked this run" only when every checking hop is a real one (mock === false); a mock run says
// it was a simulated check (rule 19: Mock is never presented as Real); a hop that does not say which it is gets the neutral wording.
//   governanceOf(hops) -> { outcome: "PERMIT" | "DENY" | "HOLD" | "ERROR", source: "real" | "mock" | "unknown", tools: [name], text } or null
//   DENY: any hop was refused. HOLD: a check held the call or needs approval (held, obligation). ERROR: a check could not complete. PERMIT only with positive evidence:
//   every check that ran said ok (no verdict at all means ok, as the demo-hop/1 contract says). Any other verdict says nothing (null) rather than guess. A tool that failed after the check passed does not change what the check decided.
import { txt } from "../evidence/lanes";

const CHECKS = new Set(["gateway-check", "authorize-decision", "policy-check", "privilege-gateway-leg", "hitl-receipt", "step-up", "tool-held", "tool-refused"]);
const TOOLS = new Set(["tool-dispatched", "tool-held", "tool-refused", "tool-call", "api-call"]);
const MAX_TOOLS = 6;
const MAX_NAME = 60;

const toolName = (h) => {
  const b = h && h.request && h.request.body;
  const n = b && b.params && b.params.name;
  const r = h && h.response && h.response.body && h.response.body.result && h.response.body.result.tool;
  const name = typeof n === "string" ? n : typeof r === "string" ? r : null;
  return name ? txt(name).slice(0, MAX_NAME) : null; // the same visible() guard as every other engine text, and a cap
};

export function governanceOf(hops = []) {
  const ran = hops.filter((h) => h && h.verdict !== "skip");
  const checks = ran.filter((h) => CHECKS.has(h.kind));
  if (!checks.length) return null;
  const v = (h) => h.verdict ?? "ok";
  const outcome = ran.some((h) => v(h) === "deny") ? "DENY"
    : checks.some((h) => v(h) === "held" || v(h) === "obligation") || ran.some((h) => v(h) === "held") ? "HOLD"
    : checks.some((h) => v(h) === "error") ? "ERROR"
    : checks.every((h) => v(h) === "ok") ? "PERMIT" : null;
  if (!outcome) return null;
  const source = checks.some((h) => h.basis === "inferred") ? "inferred" : checks.every((h) => h.mock === false) ? "real" : checks.some((h) => h.mock === true) ? "mock" : "unknown";
  const tools = [...new Set(ran.filter((h) => TOOLS.has(h.kind)).map(toolName).filter(Boolean))].slice(0, MAX_TOOLS);
  const lead = source === "inferred" ? "Inferred by this lab" : source === "real" ? "Ping checked this run" : source === "mock" ? "Simulated check (mock gateway and policy)" : "Checked this run";
  return { outcome, source, tools, text: `${lead}: ${outcome}${tools.length ? ` · tools covered: ${tools.join(", ")}` : ""}` };
}
