import { actorOf, actorsIn } from "../evidence/lanes";

const KNOWN = ["browser", "page", "agent", "llm", "bff", "idp", "mcp-as", "gateway", "privilege", "registry", "authorize", "mcp", "a2a", "hitl", "credentials", "lab", "pingcli", "pingone-auth", "pingone-api", "api", "database"];

// Only drawable hops consume a movement tick. Skips stay in the detail rail but never become a second packet ahead of the chat.
export const stepsOf = (hops = [], shown = hops.length) => hops.slice(0, Math.max(0, shown)).filter((h) => h.from !== h.to && h.verdict !== "skip");
export const toneOf = (hop) => hop?.verdict === "ok" ? "ok" : ["deny", "error"].includes(hop?.verdict) ? "deny" : ["held", "obligation"].includes(hop?.verdict) ? "wait" : "info";

export const actorLabel = (id, real = false) => actorOf(id, real).label;

// Stable known-cast order; unknown ids are explicit, never silently relabelled as a familiar actor.
export function actorsForFlow(hops = []) {
  const present = actorsIn(hops);
  return [...KNOWN.filter((id) => present.includes(id)), ...present.filter((id) => !KNOWN.includes(id))];
}

export const positionsForFlow = (actors, narrow = false) => Object.fromEntries(actors.map((id, index) => [id, narrow
  ? { x: 0, y: index * 170 }
  : { x: index * 250, y: ["hitl", "idp"].includes(id) ? 155 : 0 }
]));

// Only the deciding and last contacted nodes keep a ring after the reveal completes.
export function nodeStates(hops, playing, done) {
  const states = Object.fromEntries(actorsIn(hops).map((id) => [id, "idle"]));
  const ran = hops.filter((hop) => hop?.verdict !== "skip");
  const last = ran.at(-1);
  const deciding = [...ran].reverse().find((hop) => ["deny", "error", "held", "obligation"].includes(hop?.verdict));
  if (playing && last && !deciding) states[last.to] = "active";
  else {
    if (deciding) states[deciding.to] = toneOf(deciding);
    if (last) states[last.to] = toneOf(last);
    if (done && !deciding && last) states[last.from] = "ok";
  }
  return states;
}
