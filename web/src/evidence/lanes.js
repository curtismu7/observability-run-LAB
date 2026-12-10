import { visible } from "./safeText";

// Actors of the demo-hop/1 format (shared/hop-detail/README.md): label, initials, lane token (evidence.css), and the
// teaching text an actor card shows. An id this table does not know falls back to the neutral lane.
export const ACTORS = {
  browser: { label: "Browser", initials: "BR", lane: "browser", role: "The customer's browser. It signs in with a pi.flow (no redirect) and gives consent. This lab hands it the user token so you can follow it; a production app keeps tokens in the back end.", sees: "the sign-in, the consent screen and, in this lab, the user token", never: "the agent's token or any secret" },
  page: { label: "Page", initials: "PG", lane: "page", role: "The web page the agent is embedded in.", sees: "what the customer types and the agent's replies", never: "tokens or secrets" },
  agent: { label: "Agent", initials: "AG", lane: "agent", role: "The AI agent. It plans the call and asks the back end to run a tool for the customer.", sees: "the customer's request and the tool result", never: "the customer's password or token" },
  bff: { label: "BFF", initials: "BF", lane: "bff", role: "The back end for the front end. A confidential client that keeps the tokens on the server and asks for the exchange.", sees: "the user token, the agent token and the exchanged token", never: "the customer's password" },
  idp: { label: "Mock IdP", initials: "ID", lane: "idp", role: "The identity provider (mock). It signs the customer in, records consent and issues and exchanges tokens.", sees: "credentials at sign-in and every token it issues", never: "what the tool returns" },
  "mcp-as": { label: "MCP auth server", initials: "MA", lane: "mcp-as", role: "The authorization server in front of the MCP server.", sees: "the grant it redeems", never: "the user's password" },
  gateway: { label: "Gateway", initials: "GW", lane: "gateway", role: "Checks every call before a tool sees it: signature, audience, expiry, act, scope and edge policy.", sees: "the delegated token and the tool call", never: "the user password or the agent secret" },
  authorize: { label: "Authorize", initials: "AZ", lane: "authorize", role: "The policy decision point. It answers PERMIT, DENY or a step-up for each call.", sees: "subject, actor, action and context", never: "the token itself" },
  mcp: { label: "MCP tool", initials: "MC", lane: "mcp", role: "The MCP server that runs the tool. It checks the bearer again instead of trusting the gateway.", sees: "the tool call and the delegated token", never: "the user token or the agent secret" },
  a2a: { label: "A2A agent", initials: "A2", lane: "a2a", role: "A second agent reached over the agent-to-agent protocol.", sees: "the nested-act token and the message", never: "the first agent's own key" },
  hitl: { label: "Human approval", initials: "HA", lane: "hitl", role: "The human in the loop who approves a held action.", sees: "what the agent wants to do", never: "the token" },
  privilege: { label: "Privilege gateway", initials: "PV", lane: "privilege", role: "The agent gateway leg that checks the agent key and its grants.", sees: "the agent key and the call", never: "the user's password" },
  registry: { label: "Agent registry", initials: "RG", lane: "registry", role: "The list of registered agents and their owners.", sees: "agent ids and owners", never: "tokens" },
  credentials: { label: "Credential store", initials: "CS", lane: "credentials", role: "Holds the downstream credential that is swapped in for the call.", sees: "the stored credential", never: "the user token" },
  lab: { label: "Lab server", initials: "LB", lane: "lab", role: "The lab's own server. It looks a command key up in a fixed allow-list and starts the tool with fixed arguments.", sees: "the command key and the tool's output (scrubbed of secrets)", never: "a free-form command or the client secret in any reply" },
  pingcli: { label: "Ping CLI", initials: "PC", lane: "agent", role: "The pingcli binary, acting for the admin with a worker profile.", sees: "its private profile, the worker token and the API responses", never: "anything outside its private folder" },
  "pingone-auth": { label: "PingOne token endpoint", initials: "PA", lane: "idp", role: "Issues the worker access token for client credentials.", sees: "the worker client id and secret", never: "what the API returns" },
  "pingone-api": { label: "PingOne management API", initials: "PM", lane: "mcp", role: "The management API that pingcli pingone api calls with the worker token.", sees: "the bearer token and the request", never: "the client secret" },
  llm: { label: "Agent model", initials: "LM", lane: "llm", role: "The agent's model (here: Scripted intent match, mock). It reads the request and proposes a tool call; the policy decides whether it runs.", sees: "the customer's words and the tools it may call", never: "any token or secret" },
  api: { label: "Resource server", initials: "RS", lane: "api", role: "The back-end API behind the tool. It checks the delegated token itself and returns the data.", sees: "the delegated token and the request", never: "the user's password or the agent secret" },
  database: { label: "Database", initials: "DB", lane: "database", role: "The back end's own data store. Only the API talks to it.", sees: "the API's queries", never: "any token" },
};

// What an actor is called when the step it takes part in really ran: the table above describes the Mock actors, and a Real run must not read as mock.
const REAL = {
  idp: { label: "Identity provider", role: "The identity provider. It signs the customer in and issues and exchanges tokens." },
  llm: { role: "The agent's model. Each step shows what was sent to it and whether it was answered.", sees: "what the step's request shows" },
};
// A step reads as real when it really ran, or when it is a skipped ("not-run") step of a run that did: a Real run never reads as mock.
export const readsReal = (hop, hops) => hop.source === "real" || (hop.source === "not-run" && (hops || []).some((h) => h.source === "real"));
export const ranReal = (hops, id) => (hops || []).some((h) => (h.from === id || h.to === id) && readsReal(h, hops));

export function actorOf(id, real = false) {
  const a = Object.hasOwn(ACTORS, id) ? ACTORS[id] : null;
  if (a) return { id, ...a, ...(real && Object.hasOwn(REAL, id) ? REAL[id] : null) };
  const label = String(id || "?");
  return { id: label, label, initials: label.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "?", lane: "neutral", role: "An actor this lab does not describe.", sees: "not described", never: "not described" };
}

// CSS custom property for an actor's lane colour (one named block in evidence.css).
export const laneVar = (id) => `var(--lane-${actorOf(id).lane})`;
// A lane colour drawn as a line in Sequence (criterion 26): evidence.css mixes the pale lanes toward --text in the light theme so the stroke
// keeps 3:1 on the background; any other lane (and the dark theme) uses the lane colour itself.
export const laneStroke = (id) => `var(--sq-stroke-${actorOf(id).lane}, var(--lane-${actorOf(id).lane}))`;
// The colour a step is drawn in on every view (owner, 2026-12-06: "Fix both now"): its SENDER's lane stroke, except that a refusal is
// --status-deny and a hold or needs-approval --status-warn (red only for primary actions and refusals). The views also dash those two.
export const stepStroke = (hop) => (["deny", "error"].includes(hop?.verdict) ? "var(--status-deny)" : ["held", "obligation"].includes(hop?.verdict) ? "var(--status-warn)" : laneStroke(hop?.from));
// The lane name an actor is drawn in, for a data-lane attribute (the light theme draws the agent's outlines darker and thicker).
export const laneOf = (id) => actorOf(id).lane;

// The cast in order of first appearance, so columns never move while a run is revealed.
export function actorsIn(hops) {
  const out = [];
  for (const h of hops || []) for (const id of [h.from, h.to]) if (id && !out.includes(id)) out.push(id);
  return out;
}

// The hops a screen draws: every hop that ran, then (only when asked) the ones that did not run (verdict skip), in that order.
export function withSkipped(hops, show) {
  const ran = (hops || []).filter((h) => h.verdict !== "skip");
  return show ? [...ran, ...(hops || []).filter((h) => h.verdict === "skip")] : ran;
}

export const touches = (hop, id) => Boolean(hop) && (hop.from === id || hop.to === id);
export const isNote = (hop) => hop.from === hop.to;

// Verdict words: every status carries a word, never colour alone. State maps onto the app's .tag[data-state].
export const VERDICT_WORD = { ok: "done", deny: "denied", held: "held", obligation: "needs approval", skip: "not in this path", error: "failed" };
export const VERDICT_STATE = { ok: "ok", deny: "bad", held: "warn", obligation: "warn", skip: "info", error: "bad" };
export const verdictWord = (v) => VERDICT_WORD[v || "ok"] || String(v);
export const verdictState = (v) => VERDICT_STATE[v || "ok"] || "info";
export const STAGE_STATE = { pass: "ok", fail: "bad", skip: "info" };

// The screens show what the server sent. Redaction is the server's job (shared hop-detail): Mock keeps MOCK tokens raw for
// teaching (rule 4), Real redacts, secrets are always write-only. Control characters become visible escapes (safeText).
export const txt = (v) => visible(v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));

// "Remembered per lab" (criterion 26): every lab behind the lab-proxy shares one origin, so a preference's key carries the lab's id: the labId
// the lab passes (AgentRunLayout's), else the first segment of the page path, else "root" for a lab served at "/".
// The same id form as agent-run's labIdOf ("/poppy-demo/"), so a lab gets one key whether or not it passes its labId.
export const labIdFor = (labId) => {
  if (labId) return labId;
  if (typeof window === "undefined") return "page";
  const first = window.location.pathname.split("/").filter(Boolean)[0];
  return first ? `/${first}/` : "/";
};
export const labPrefKey = (name, labId) => `${name}:${labIdFor(labId)}`;

// Preferences outlive a reload; storage can be missing or throw (private mode), so every access is guarded.
export function readPref(key, ok, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    return v != null && ok(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
export function writePref(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
}

// Arrow-key navigation between hops, shared by the sequence rows and the reel frames.
export function stepKey(e, n, list, onSelect) {
  const at = list.indexOf(n);
  let next = null;
  if (e.key === "ArrowDown" || e.key === "ArrowRight") next = list[Math.min(list.length - 1, at + 1)];
  else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = list[Math.max(0, at - 1)];
  else if (e.key === "Home") next = list[0];
  else if (e.key === "End") next = list[list.length - 1];
  else if (e.key === "Enter" || e.key === " ") next = n;
  if (next == null) return null;
  e.preventDefault();
  onSelect?.(next);
  return next;
}
