// Save run as JSON (owner 2026-11-28): the turns and the hops of the run on screen, as a file a presenter can keep or replay later.
// Plain data only: no React nodes, no functions. The hops are what the server already sent (Mock tokens raw and labelled, Real redacted on the server).
export const REVOKE_MS = 10000;

export function runToJson({ turns = [], hops = [] }) {
  const plain = (v) => (typeof v === "string" ? v : null);
  return JSON.stringify({
    format: "agent-run/1",
    turns: turns.map((t) => ({ you: plain(t.you ?? t.said), who: plain(t.who), text: plain(t.text), outcome: plain(t.outcome) })),
    hops,
  }, (k, v) => (typeof v === "function" ? undefined : v), 2);
}

export function saveRun({ turns, hops, filename }) {
  const url = URL.createObjectURL(new Blob([runToJson({ turns, hops })], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename || `agent-run-${hops.length}-hops.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS); // not at once: some browsers start the download after click() returns
}
