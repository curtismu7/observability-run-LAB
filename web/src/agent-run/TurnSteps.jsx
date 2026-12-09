import { actorOf, isNote, readsReal, verdictState, verdictWord } from "../evidence/lanes";
import { callOf, callText, statusOf } from "../evidence/calls";
import { Tag } from "../evidence/Tag";
import { visible } from "../evidence/safeText";

// What the agent did, inside its reply (owner 2026-12-02; the approved mock's step list). `steps` is the run's hops, usually live.shown,
// so the list grows with the reveal. Each step: its number, title (else its kind), who talked to whom, the recorded call in compact form
// (secrets hidden as in every call line) and the verdict as a word. AgentColumn's default turn renders it from turn.steps; a lab with its
// own renderTurn imports it. An answer hop reads "Answer to step N", never as a second call; a step with no verdict yet shows no verdict word.
// The list is not a live region of its own (aria-live off): the turn list announces the reply, not each step.
export default function TurnSteps({ steps }) {
  const list = (Array.isArray(steps) ? steps : []).filter(Boolean);
  if (!list.length) return null;
  return (
    <ol className="turn-steps" aria-label="What the agent did" aria-live="off" data-testid="turn-steps">
      {list.map((hop, index) => {
        const n = hop.n ?? index + 1;
        const call = callOf(hop, list);
        const status = statusOf(call);
        const real = readsReal(hop, list);
        const who = isNote(hop) ? actorOf(hop.from, real).label : `${actorOf(hop.from, real).label} to ${actorOf(hop.to, real).label}`;
        return (
          <li key={`${n}-${index}`} className="turn-steps__item" data-testid={`turn-step-${n}`}>
            <span className="turn-steps__n">{n}</span>
            <span className="turn-steps__what">
              <b>{visible(hop.title || hop.kind || `Step ${n}`)}</b>
              <span>{visible(who)}</span>
              {call.kind !== "none" && <code className="turn-steps__call" data-testid="turn-step-call">{call.answer ? (call.hop?.n != null ? `Answer to step ${call.hop.n}` : "Answer") : callText(call, { compact: true })}{status ? ` · ${status}` : ""}</code>}
            </span>
            {hop.verdict != null && <Tag state={verdictState(hop.verdict)}>{verdictWord(hop.verdict)}</Tag>}
          </li>
        );
      })}
    </ol>
  );
}
