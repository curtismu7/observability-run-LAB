import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { installRightDragScroll } from "./rightDragScroll";
import useAgentPlacement from "./useAgentPlacement";

const AgentFold = createContext({});
const RunCall = createContext(null);
// Where the agent sits (criterion 24) changes on every pointermove of a drag, so it has a context of its own that only
// AgentColumn reads: the evidence column (a useAgentFold consumer) is not re-rendered by a drag or a resize.
const AgentPlace = createContext(null);
export const useAgentFold = () => useContext(AgentFold);
export const useRunCall = () => useContext(RunCall);
export const useAgentPlace = () => useContext(AgentPlace);

// The two-column frame owns the fold props and the Answer hand-off. Both slots are rendered as given (never cloned), so a
// plain element or the lab's own wrapper component works: AgentColumn and EvidenceColumn find the layout through context.
//   folded / onFold   control the fold (default: AgentColumn keeps it, starting OPEN, remembered per lab); they win over the column's own
//   onAnswer          called at once when the visitor asks to answer (Answer in a full-screen view, or the folded rail during a hold);
//                     the column then opens and the card gets focus on the next frame
// Criteria 24 and 25 (final UI standard, 2026-12-06):
//   labId             the lab's id for "remembered per lab" (width, floating place, steps choice); default: the page path's first
//                     segment ("/poppy-demo/"), which names the lab behind the lab-proxy (every lab there shares one origin).
//                     A lab served at the origin root with its own routes passes one.
//   evidence          the evidence column node (criterion 26). "Show each step" starts OFF everywhere, with or without it (criterion 29.7)
//   onStartOver({ generation, story })   the lab's clear: stop the run, clear the conversation, the evidence and composer.history,
//                     pass `generation` to its Beat, and end Story when `story` is true. Without it Start over is off, with a reason.
//   denyHeld()        the lab's Deny for a held call that is not a docked shared Beat with onDeny (a turn's approval card).
//                     Resolve when the deny was accepted; reject or resolve false when it failed: then Start over clears nothing.
//   heldAt            the product that holds the call, for the failed-deny line ("... could not be denied at <heldAt>: deny it there")
// The column is docked on every load; the visitor can resize it (the bar between the columns), float it or open it in its own
// window (useAgentPlacement.js). Below 900px it is docked only.
export default function AgentRunLayout({ agent, evidence, folded, onFold, onAnswer, labId, onStartOver, denyHeld, heldAt, view }) {
  // Criterion 26: hold the left button, then the right, and drag to scroll the page (owner, 2026-12-06); on while an agent page is on screen.
  useEffect(() => installRightDragScroll(), []);
  const [answerRequest, setAnswerRequest] = useState(0);
  const [call, setCall] = useState(null);
  const answerProp = useRef(onAnswer);
  answerProp.current = onAnswer;
  const workRef = useRef(null);
  const placement = useAgentPlacement({ labId, workRef });
  const answerPlace = useRef(placement.answer);
  answerPlace.current = placement.answer;
  const requestAnswer = useCallback(() => { answerPlace.current(); setAnswerRequest((value) => value + 1); answerProp.current?.(); }, []);
  // The chat's tool row: the latest tool call of the run on screen. Kept as is when nothing changed, so a lab's wrapper that
  // builds new hop arrays on every render cannot start a render loop.
  const callChange = useCallback((next) => setCall((prev) => (prev?.hop === next?.hop && prev?.hops?.length === next?.hops?.length ? prev : next)), []);
  const hasEvidence = evidence != null && evidence !== false;
  const value = useMemo(() => ({ folded, onFold, onAnswer: requestAnswer, answerRequest, onCallChange: callChange, labId, onStartOver, denyHeld, heldAt, hasEvidence }),
    [folded, onFold, requestAnswer, answerRequest, callChange, labId, onStartOver, denyHeld, heldAt, hasEvidence]);
  const p = placement;
  const sized = hasEvidence && p.effW != null;
  // ConsumerViews ports the same mounted layout into both its three skins and Console's two destinations.
  const detailsView = view !== "console";
  const placed = { ...p, detailsView, view };
  return (
    <AgentFold.Provider value={value}>
      <AgentPlace.Provider value={placed}>
      <RunCall.Provider value={call}>
        <div className={`work${!detailsView ? " console-view" : ""}${hasEvidence && detailsView && p.wide && p.place === "dock" ? " agent-run--two-column" : ""}`} data-testid="agent-run" ref={workRef} data-flow={view} data-agent-place={p.place} data-agent-sized={sized ? "" : undefined} style={sized ? { "--agent-w": `${p.effW}px` } : undefined}>
          {p.note && <p className="agentcol-note notice" data-tone="warn" role="status" data-testid="agent-place-note"><span className="notice__body">{p.note}</span></p>}
          {agent}
          {/* criteria 24-25: the resize bar, and the slot a dragged agent docks into */}
          <div className="agentcol-split" role="separator" aria-orientation="vertical" aria-label="Agent column width" tabIndex={0} hidden={!(hasEvidence && p.wide && p.place === "dock")}
            aria-valuemin={p.limits.min} aria-valuemax={p.limits.max} aria-valuenow={p.nowW} aria-valuetext={`${p.nowW} pixels wide`}
            onKeyDown={p.sepKeyDown} onPointerDown={p.sepPointerDown} onDoubleClick={p.sepDoubleClick} data-testid="agent-split"><span /></div>
          <div className={`agentcol-slot ${p.hot ? "is-hot" : ""}`} ref={p.slotRef} hidden={!p.dragging} aria-hidden="true" data-testid="agent-slot"><span>Drop here to put the agent back</span></div>
          {p.edgeOn && <div className="agentcol-edge" aria-hidden="true"><p>Let go to open the agent in its own window</p></div>}
          <span className="sr-only" role="status" data-testid="agent-place-announce">{p.announce}</span>
          {evidence}
        </div>
      </RunCall.Provider>
      </AgentPlace.Provider>
    </AgentFold.Provider>
  );
}
