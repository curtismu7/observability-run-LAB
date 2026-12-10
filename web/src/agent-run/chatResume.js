import { labKey } from "./agentPlacement";

// Keep the chat on reload (criterion 29.9): the conversation as SHOWN TEXT only, in sessionStorage, per lab and per tab.
// Stored per turn: what was said, the reply text already shown, the status word, the outcome word and the use-case id. Nothing else, ever:
// never a run, a hop, a token, a header or a request. Each field is checked on the way in and on the way out; anything shaped like a JWT
// is cut out of the text. Capped at 30 turns and 32 KB (the oldest turns go first). Storage that is missing or throws is ignored.
// A turn that was still working, pending, ended in an error (status error, an ERROR/FAIL outcome word, or a last step with verdict error), or waiting on a hold (its status or outcome says so, or any step held the call,
// needs approval or is a held tool with no hitl-receipt step after it, whatever follows: skip hops, a step-up's next hop) is stored as done with
// no outcome and no reply, marked interrupted: a reload never brings back a hold or re-runs a failure, and useChatResume never re-runs it.
// The steps are read from `steps`, or from `hops` when `steps` is missing or empty. A turn whose hold WAS answered (a hitl-receipt after it)
// keeps one boolean, answeredHold, so useChatResume can pass { noHold: true }: the lab rebuilds that turn in Mock from its final result and
// never runs up to the hold again. Every other rebuilt turn gets { noHold: false }; it never held, so a plain re-run is right.
// Labs never call these: useChatResume.js does (and AgentColumn's Start over calls clearChat).
export const MAX_TURNS = 30;
export const MAX_BYTES = 32 * 1024;
const STATUS = ["done", "refused", "handoff", "nomatch", "note"];
const STOPPED = new Set(["held", "waiting", "pending", "error"]);
const OUTCOME = /^[A-Z][A-Z_]{1,30}$/;
// An outcome word that means the run stopped or failed: never re-run. Whole words only, split on _ or - (FAILOVER_OK, AWAITING_NOTHING and NO_ERRORS
// are not holds; FAILED, HITL_REQUIRED and PENDING_APPROVAL are).
const HOLDS = /(?:^|[_-])(?:HOLD|HELD|HITL|STEP_UP|WAIT|WAITING|PENDING|ERROR|FAIL|FAILED|FAILURE)(?=[_-]|$)/;
// Walk the steps once: a held / needs-approval (obligation) / held-tool step opens a hold; a later hitl-receipt step with verdict ok answers the latest
// one still open (one receipt answers one hold: two holds and one receipt leave a hold open). A receipt that is itself held or an obligation is a
// pending approval (customer-agent and pingair-airline flow.js emit one): it opens a hold and answers nothing. A last step whose verdict is error
// failed the run. An obligation hop with no ok receipt stays an open hold even when the outcome word says PERMIT: governance.js reads an obligation
// as HOLD and the step records no proof the obligation was met, so the turn is kept as interrupted text rather than rebuilt (safe default).
const holdState = (t) => {
  const steps = Array.isArray(t.steps) && t.steps.length ? t.steps : Array.isArray(t.hops) ? t.hops : [];
  let open = 0;
  let answered = false;
  let last = null;
  for (const s of steps) {
    if (!s || typeof s !== "object") continue;
    last = s;
    if (s.kind === "hitl-receipt" && s.verdict === "ok") { if (open > 0) { open -= 1; answered = true; } }
    else if (s.kind === "hitl-receipt" && s.verdict !== "held" && s.verdict !== "obligation") continue;
    else if (s.verdict === "held" || s.verdict === "obligation" || s.kind === "tool-held") open += 1;
  }
  return { open: open > 0, answered: answered && open === 0, failed: last?.verdict === "error" };
};
const ID = /^[A-Za-z0-9._-]{1,40}$/;
const JWT = /eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.?[A-Za-z0-9_-]*/g;
const keyOf = (labId) => labKey("chat", labId);
// Cut to the cap plus room for one whole token first, so the JWT search reads a bounded string (a 180 KB run would otherwise take seconds) and a
// token that straddles the cap is still whole when it is replaced; then cap. (Cutting at n first kept a header and part of a payload.)
// Accepted gap: a token whose header alone runs past n + 4096 can leave the start of that header behind. A JWT header holds only alg, kid and typ;
// with no payload or signature the fragment cannot be used and identifies no one.
const TOKEN_ROOM = 4096;
const text = (v, n) => (typeof v === "string" ? v.slice(0, n + TOKEN_ROOM).replace(JWT, "[token removed]").slice(0, n) : "");

// One live turn -> the stored fields. `textOf(turn)` lets a lab whose turn keeps its reply elsewhere say what was shown.
export function slimTurn(t, textOf) {
  if (!t || typeof t !== "object") return null;
  const said = text(t.said ?? t.you, 400);
  if (t.status === "note") return said ? { status: "note", said } : null;
  const hold = holdState(t);
  const held = t.held === true || STOPPED.has(t.status) || (typeof t.outcome === "string" && HOLDS.test(t.outcome)) || hold.open || hold.failed;
  const out = { said, status: STATUS.includes(t.status) ? t.status : "done" };
  const uc = t.ucId ?? t.uc?.id;
  if (typeof uc === "string" && ID.test(uc)) out.ucId = uc;
  if (t.working || held || t.interrupted === true) return out.said || out.ucId ? { ...out, status: "done", interrupted: true } : null;
  if (hold.answered || t.answeredHold === true) out.answeredHold = true;
  if (typeof t.outcome === "string" && OUTCOME.test(t.outcome)) out.outcome = t.outcome;
  let reply = t.text ?? t.reply;
  if (typeof textOf === "function") { try { reply = textOf(t) ?? reply; } catch { /* keep the turn's own text */ } }
  const r = text(reply, 1200);
  if (r) out.text = r;
  return out.said || out.ucId || out.text ? out : null;
}

export function saveChat(labId, turns, textOf) {
  let slim = (Array.isArray(turns) ? turns : []).map((t) => slimTurn(t, textOf)).filter(Boolean).slice(-MAX_TURNS);
  let s = JSON.stringify({ v: 1, turns: slim });
  while (s.length > MAX_BYTES && slim.length) { slim = slim.slice(1); s = JSON.stringify({ v: 1, turns: slim }); }
  try {
    if (!slim.length) globalThis.sessionStorage.removeItem(keyOf(labId)); else globalThis.sessionStorage.setItem(keyOf(labId), s);
  } catch { /* storage unavailable: the chat lasts for this page only */ }
}

// The stored chat as turns the page can show ({ id, said, you, text, status, outcome, ucId, restored: true }), or [].
export function loadChat(labId) {
  let raw;
  try {
    const s = globalThis.sessionStorage.getItem(keyOf(labId));
    if (!s || s.length > MAX_BYTES) return [];
    raw = JSON.parse(s);
  } catch { return []; }
  const list = raw && Array.isArray(raw.turns) ? raw.turns.slice(-MAX_TURNS) : [];
  return list.map((t) => slimTurn(t)).filter(Boolean).map((t, i) => ({ ...t, you: t.said, id: `restored-${i + 1}`, restored: true }));
}

export function clearChat(labId) {
  try { globalThis.sessionStorage.removeItem(keyOf(labId)); } catch { /* nothing stored */ }
}
