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

const LOWERED = ["hitl", "idp"];

// Wide screens: actors are placed in the order the run reaches them, so a box never moves as the run grows. One row, except that an actor whose
// first partner is not the box beside it goes under that partner: a line along the row would otherwise pass behind the boxes between them
// (a gateway talks to three actors and only two can sit next to it).
export function positionsForFlow(actors, narrow = false, hops = []) {
  if (narrow) return Object.fromEntries(actors.map((id, index) => [id, { x: 0, y: index * 170 }]));
  const reached = actorsIn(hops).filter((id) => actors.includes(id));
  const at = {};
  let next = 0;
  for (const id of [...reached, ...actors.filter((a) => !reached.includes(a))]) {
    const first = hops.find((h) => h.from === id || h.to === id);
    const partner = first && at[first.from === id ? first.to : first.from];
    if (!LOWERED.includes(id) && partner?.y === 0 && partner.x !== (next - 1) * 250) {
      let x = partner.x;
      while (Object.values(at).some((p) => p.y === 170 && p.x === x)) x += 250;
      at[id] = { x, y: 170 };
    } else at[id] = { x: next++ * 250, y: LOWERED.includes(id) ? 155 : 0 };
  }
  return at;
}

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
