// Reading progress for the same revealed run shown in TopologyView. It never invents a step or an alternate route.
export function runProgress({ hops = [], shown = [], decision = null } = {}) {
  const outcome = String(typeof decision === "string" ? decision : decision?.outcome ?? decision?.decision ?? decision?.status ?? "").toLowerCase();
  const explicitRefusal = ["deny", "refused", "error", "failed"].includes(outcome);
  const explicitPass = ["permit", "allow", "allowed", "ok", "pass", "passed", "complete", "completed", "success"].includes(outcome);
  const seen = new Set(shown.filter(Boolean).map((hop) => hop.n));
  const latest = shown.at(-1)?.n;
  const steps = hops.filter((hop) => hop && hop.from !== hop.to && hop.verdict !== "skip");
  const position = Math.max(1, steps.findIndex((hop) => hop.n === latest) + 1);
  // A refusal can sit on a self-hop (a policy check), which is not a step of its own but still stops the run.
  const refusedHop = hops.find((hop) => hop && hop.verdict !== "skip" && seen.has(hop.n) && (hop.verdict === "deny" || hop.verdict === "error"));
  const refusalPosition = refusedHop ? Math.max(1, steps.filter((hop) => hop.n <= refusedHop.n).length) : position;
  const nextHop = steps[latest == null ? 0 : Math.min(position, steps.length - 1)];
  const currentHop = refusedHop || (nextHop && !seen.has(nextHop.n) ? nextHop : steps[position - 1]);
  // An adapter's overall decision wins: a tester can deliberately record a refused call and still pass.
  // Adapters that do not supply one retain the original hop-derived fallback.
  const refused = explicitRefusal || (!explicitPass && Boolean(refusedHop));
  const held = !refused && !explicitPass && seen.has(currentHop?.n) && ["held", "obligation"].includes(currentHop?.verdict);
  const waitingLabel = currentHop?.verdict === "obligation" ? "Waiting for you" : "Waiting for approval";
  const complete = steps.every((hop) => seen.has(hop.n)) && !refused && !held;
  const state = refused ? "refused" : held ? "held" : complete ? "complete" : "running";
  const status = refused ? `Run stopped at step ${refusalPosition} of ${steps.length}` : complete ? `Run complete · ${steps.length} of ${steps.length} steps` : `Step ${position} of ${steps.length}`;
  const stateLabel = refused ? "Refused" : held ? waitingLabel : complete ? "Complete" : position < steps.length ? `Up next · step ${position + 1}` : "In progress";
  const accessible = `${status} · ${refused ? "Refused" : held ? waitingLabel : complete ? "Complete" : position < steps.length ? `Up next: ${steps[position]?.title || `step ${position + 1}`}` : "In progress"}`;
  return { state, status, stateLabel, accessible, operation: currentHop?.title || "", position, total: steps.length };
}
