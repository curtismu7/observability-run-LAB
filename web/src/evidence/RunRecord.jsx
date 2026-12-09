import { NO_CALL, answeredRef, callOf, callText, statusOf } from "./calls";
import { actorOf, readsReal, txt } from "./lanes";

// The run record (criterion 26, owner 2026-12-06): the whole run as one table, one row per hop: who to whom, what, the API call it made
// (or the answer it was, or none) and the outcome. Read only from the hops; a row click picks that step in every view.
// Outcome words (owner, 2026-12-06): Sent = the request went out and no answer was recorded on this hop; Allowed = the receiver accepted it
// (a reply back to the caller, or a recorded 2xx/3xx answer). A refusal (4xx), hold, approval, failure (5xx or error) or skipped hop keeps its own word.
const OTHER = { deny: ["Refused", "bad"], held: ["Held", "warn"], obligation: ["Needs approval", "warn"], error: ["Failed", "bad"], skip: ["Not run", "info"] };
export function outcomeOf(h, hops) {
  if (OTHER[h.verdict]) return OTHER[h.verdict];
  const call = callOf(h, hops);
  const status = Number(call.response?.status ?? h.response?.status);
  if (status >= 500) return ["Failed", "bad"]; // the server broke: not a decision
  if (status >= 400) return ["Refused", "bad"];
  if (call.kind === "answer" || (status >= 200 && status < 400)) return ["Allowed", "ok"];
  return ["Sent", "sent"];
}

export default function RunRecord({ hops = [], selected = null, onSelect }) {
  if (!hops.length) return null;
  // Real only when every step that ran came from a real call (criterion 15); some real and some mock is Mixed, and each mock row says Simulated.
  const ran = hops.filter((h) => h.verdict !== "skip");
  const realCount = ran.filter((h) => h.source === "real").length;
  const real = realCount > 0 && realCount === ran.length ? "true" : realCount > 0 ? "mixed" : "false";
  const badge = real === "true" ? "Real" : real === "mixed" ? `Mixed: ${realCount} of ${ran.length} steps real` : "Simulated";
  const callCell = (h) => {
    const call = callOf(h, hops);
    if (call.kind === "answer") return `${statusOf(call) || "reply"} to ${answeredRef(call)}`;
    if (call.kind === "recorded" && (call.request?.method || call.request?.url)) {
      // the path only: a query string (step 4's sign-in address) would take the width; the full address is in the step detail
      const line = callText(call, { compact: true }).replace(/\?\S*/, "?…");
      return `${line}${statusOf(call) ? ` → ${statusOf(call)}` : ""}`;
    }
    return NO_CALL;
  };
  return (
    <section className="rr card" aria-label="Run record" data-testid="run-record">
      <header className="rr__head">
        <h3 className="rr__title">Run record</h3>
        <span className="rr__src" data-real={real}><span aria-hidden="true">●</span> {badge}</span>
      </header>
      <div className="rr__scroll">
        <table className="rr__table">
          <thead><tr><th scope="col">Hop</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">API call</th><th scope="col">Outcome</th></tr></thead>
          <tbody>
            {hops.map((h) => (
              <tr key={h.n} aria-current={h.n === selected ? "step" : undefined} onClick={() => onSelect?.(h.n)} data-testid={`rr-row-${h.n}`} data-hop-index={h.n}>
                <td><button type="button" className="rr__n" onClick={(e) => { e.stopPropagation(); onSelect?.(h.n); }} aria-label={`Step ${h.n}: show it`}>{h.n}</button></td>
                <td>{actorOf(h.from, readsReal(h, hops)).label} to {actorOf(h.to, readsReal(h, hops)).label}</td>
                <td>{txt(h.title)}{real === "mixed" && h.source !== "real" && h.verdict !== "skip" && <> <span className="rr__sim">Simulated</span></>}</td>
                <td><code className="rr__call">{callCell(h)}</code></td>
                <td>{(() => { const [word, state] = outcomeOf(h, hops); return <span className="rr__out" data-state={state}><span aria-hidden="true">●</span> {word}</span>; })()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
