import { useEffect, useRef, useState } from "react";
import SequenceView from "../evidence/SequenceView";
import MovieReel from "../evidence/MovieReel";
import StepDetailPanel from "../evidence/StepDetailPanel";
import CallLine from "../evidence/CallLine";
import RunRecord from "../evidence/RunRecord";
import FullScreen from "./FullScreen";
import { useAgentFold } from "./AgentRunLayout";
import TopologyView from "./TopologyView";
import FlowView from "./FlowView";
import TokensView from "./TokensView";
import PingSpinner from "./PingSpinner";
import { saveRun } from "./runFile";
import { actorOf, labPrefKey, laneVar, readPref, writePref } from "../evidence/lanes";

// The evidence column of the standard agent-run page. Five views of ONE run, chosen with small chips (criterion 26): Sequence (the live
// SequenceView, lanes drawn from the whole run via castHops so nothing shifts when a hop lands), Movie reel (a player), Topology (diagram-kit,
// ELK layout), Tokens (the token chain, with its own decoder and Encoder) and Flow. The step detail is below, a one-row reel strip rides under
// Topology and Tokens, and the Run record (a header toggle, off by default, remembered per lab) is a table at the bottom. The selected hop is
// shared by every view. Slot-based, so a lab keeps every piece its own column had.
//
//   hops       the whole run (castHops)             shown      the revealed slice (hops.slice(0, n))          started   a run exists
//   selected / onSelect / onCloseDetail             decision   { outcome: "PERMIT"|"DENY"|"HOLD", text } after the run, else null
//   views      subset of ["sequence","reel","topology","tokens","flow"] (default all five, in that order)   graph   diagram-studio graph for Topology (rule 17)
//   expectAct  optional (token) => boolean: the lab says which tokens must name their actor in act; Tokens flags one that does not
//   JsonView   the lab's pinned JsonPane (rule 24), used by the step detail and the boxes' details; Tokens has its own decoder and shows without it
//   view       controlled: the view on show, or null for none (the lab keeps it, e.g. in Quick Config); with onView. Uncontrolled: defaultView
//   viewContent { topology, tokens, sequence, reel }  the lab's own node for a view (its DiagramView, its TokenView); default: the shared ones
//   count      node or string beside the title        headerExtra   node at the right of the header (Full page, Play / Pause, spinner)
//   lead       node above the view chips (go deeper, Why, hop sources)     replace   node instead of lead + chips + views (a hand-off summary)
//   working    true while the run is still arriving: the dancing Ping mark shows in the header
//   onReplay   the hook's replay(): adds a Replay button.   saveTurns: the turns of the run on screen, for the file "Save run (JSON)" writes
//              ({ format: "agent-run/1", turns, hops }, plain data only; hops are the run on screen, so pass that run's turn, not the whole chat).
//              Both buttons stay mounted once a run has started (keyboard focus stays on them) and say "Available when the run is complete." until it is.
//   hint       text under the view while no hop is selected                children  the lab's own panels, mounted at the bottom
//   holds      "pause" (default) or "terminal": with "terminal" a held hop is the end of the run (a simulated hold nobody answers), so Replay and Save
//              come when the last hop is shown. Use the same value as useRevealedHops({ holds }).
//   onSkip     the hook's skip(): while the run is still being drawn a "Show all steps" button appears (nobody has to wait for the reveal)
//   noViewText text for the no-view state (default: "No evidence view is embedded. Pick a tab above.")
//   onCallChange ({ hop: the latest tool dispatch shown, hops: the SAME RUN }) feeds the chat's tool row (inside AgentRunLayout
//                this goes through context; the prop still works). Selecting a step never changes it. It is only the
//                newest-unassociated-turn fallback: a completed AgentColumn turn supplies its own `call`.
//   runKey identifies a new run: Topology remounts/recomputes layout; a same-cast replay keeps positions.
//   labId        the lab's id for its remembered choices (Run record, Sequence and reel settings); default: AgentRunLayout's labId, else the page path
//   real         the next run will be a Real one: the starter card names the real actors (a drawn run is named by its own hops).
//   starterCast  actor ids of the starter card shown before the first run (default browser, idp, agent, gateway, authorize, mcp), or [{ id, label }]
//   Before the first run the column is never blank (owner amendment 1): a starter card with the cast and, under each view chip, a line saying what
//   draws there. A view the lab supplies in viewContent keeps its own content; the card goes when the run starts.
const ALL = ["sequence", "reel", "topology", "tokens", "flow"];
const AVAILABLE = ALL;
// Every lab behind the lab-proxy shares one origin, so a remembered choice carries the lab's id (criterion 26): the labId the lab gives
// AgentRunLayout (or this column's own labId prop), else the first segment of the page path (https://local.ping-devops.com:8443/<lab>/),
// or "root" for a lab served at "/" (lanes.js labPrefKey).
const LABELS = { sequence: "Sequence", reel: "Movie reel", topology: "Topology", tokens: "Tokens", flow: "Flow" };
const BANNER = { PERMIT: ["ALLOWED", "allow"], DENY: ["REFUSED", "deny"], HOLD: ["WAITING FOR APPROVAL", "wait"] };
// An outcome this banner does not know is never read as ALLOWED: it shows its own word on a neutral card (a lab passes decision={null} when it has no verdict to claim).
const bannerOf = (d) => BANNER[d.outcome] || [d.outcome ? String(d.outcome).slice(0, 40) : "RESULT", "none"];
const shownTool = (hops) => [...(hops || [])].reverse().find((hop) => hop.kind === "tool-dispatched");
// Fullscreen resizes the live view container; the diagram's existing resize observer retains visited positions.
const STARTER_CAST = ["browser", "idp", "agent", "gateway", "authorize", "mcp"];
const STARTER = {
  sequence: "The sequence diagram draws here: one lane per actor, one arrow per hop of the run.",
  reel: "The movie reel fills here: one numbered frame per hop, click a frame for the actual call.",
  topology: "The delegation chain draws here: sign-in to consent to exchange to gateway to tool.",
  tokens: "The tokens of a run appear here raw and decoded: user, agent, delegated. Client secrets and passwords never reach this page.",
  flow: "The flow draws here, hop by hop, when the agent runs.",
};

export default function EvidenceColumn({
  hops, shown, selected, onSelect, onCloseDetail, decision, started, views = ALL, graph, tokenKinds, view, onView, defaultView = "sequence",
  viewContent = {}, JsonView, expectAct, count, headerExtra, lead, replace, hint, working, onReplay, saveTurns, holds = "pause", starterCast = STARTER_CAST, onSkip, noViewText, children, real = false,
  runKey = "", flowControls = true, stale = false, active = true, onCallChange, labId: ownLabId,
}) {
  const root = useRef(null);
  const panel = useRef(null);
  const viewOpener = useRef(null);
  const detailOpener = useRef(null);
  const fold = useAgentFold();
  const [full, setFull] = useState(null);
  const [showDetail, setShowDetail] = useState(false);
  // The run record table (criterion 26): a header toggle, off by default, remembered per lab.
  const labId = ownLabId ?? fold.labId;
  const recordKey = labPrefKey("cal.ev.record", labId);
  const [record, setRecord] = useState(() => readPref(recordKey, (v) => v === "on" || v === "off", "off") === "on");
  const toggleRecord = () => setRecord((v) => { writePref(recordKey, v ? "off" : "on"); return !v; });
  const answer = () => { setFull(null); fold.onAnswer?.(); };
  useEffect(() => { if (!active) setFull(null); }, [active]);
  const toolCall = shownTool(shown);
  const selectedCall = selected == null ? toolCall : shown.find((hop) => hop.n === selected) || toolCall;
  // Both get it: the lab's own onCallChange and, inside AgentRunLayout, the layout (for the chat's tool row).
  const layoutCall = fold.onCallChange;
  useEffect(() => { const call = { hop: toolCall, hops }; onCallChange?.(call); layoutCall?.(call); }, [onCallChange, layoutCall, toolCall, hops]);
  const shownViews = views.filter((v) => AVAILABLE.includes(v));
  const [own, setOwn] = useState(defaultView);
  const [said, setSaid] = useState("");   // "Replaying the run." for a screen reader: under reduced motion nothing visible changes
  const sayTimer = useRef(null);
  useEffect(() => () => clearTimeout(sayTimer.current), []);
  const replayNow = () => { onReplay(); setSaid("Replaying the run."); clearTimeout(sayTimer.current); sayTimer.current = setTimeout(() => setSaid(""), 1500); };
  const controlled = view !== undefined;
  const on = controlled ? view : own;
  const choose = (v) => { if (!controlled) setOwn(v); if (onView) onView(v); };
  const visibleDecision = stale ? null : decision;
  const [word, cls] = visibleDecision ? bannerOf(visibleDecision) : [];
  const detail = on !== "flow" && shown.length > 0 && selected != null && shown.some((hop) => hop.n === selected);
  // The run is stopped at a hold right now (not a terminal one): only then does a full-screen bar say "Waiting for approval".
  const lastHeld = holds !== "terminal" && shown.length > 0 && shown[shown.length - 1].verdict === "held";
  // Full screen never shows an empty frame: it ends when the detail it shows closes, the run resets, no view is on, or a hand-off replaces the column.
  const fullOn = replace ? null : full === "detail" && !detail ? null : full === "view" && !on ? null : full;
  useEffect(() => { if (full && !fullOn) setFull(null); }, [full, fullOn]);
  const detailsAvailable = detail && fullOn === "view";
  const detailsVisible = !fullOn || fullOn === "detail" || showDetail;
  const complete = Boolean(started) && !working && !lastHeld && hops.length > 0 && shown.length >= hops.length;
  const actions = Boolean(started) && hops.length > 0;
  // Prev / Next walk the steps shown so far, never a step the run has not reached.
  // Full screen never sits on a row of its own (criterion 20). Sequence and Movie reel carry Details and Full screen at the right end of
  // their own controls bar (owner, 2026-12-06, Movie reel review), when the shared view itself is drawn with its bar (the reel has one
  // only once a hop is revealed). Every other case (Topology, Tokens, Flow, a lab-supplied view, the pre-run starter line) carries them at
  // the right end of the view-tab row.
  const inBar = (v) => !viewContent[v] && hops.length > 0 && (v === "sequence" || (v === "reel" && shown.length > 0));
  const tabRowTools = on && !inBar(on) && (detailsAvailable || !fullOn);
  const viewTools = (detailsAvailable || !fullOn) ? <>{detailsAvailable && <button type="button" aria-pressed={showDetail} onClick={() => setShowDetail((value) => !value)}>Details</button>}{!fullOn && <button ref={viewOpener} type="button" data-testid="evidence-fullscreen" aria-label="Full screen" onClick={() => { setShowDetail(false); setFull("view"); }}>Full screen</button>}</> : null;
  const detailPanel = <StepDetailPanel hops={shown} selected={selected} onSelect={onSelect} onClose={onCloseDetail} onFullScreen={fullOn ? undefined : () => { setShowDetail(false); setFull("detail"); }} fullScreenRef={detailOpener} fullScreen={fullOn === "detail"} hot={on === "flow" ? ["decision", "outcome", "error"] : ["tool", "arguments", "status"]} labId={labId} />;
  const content = (v) => {
    if (viewContent[v]) return viewContent[v];
    if (!hops.length) return <p className="ev-muted ev-starter__line" data-testid={`${v}-starter`}>{STARTER[v]}</p>;
    if (v === "sequence") return <SequenceView hops={shown} castHops={hops} actorStrip={false} selected={selected} onSelect={onSelect} tools={viewTools} labId={labId} />;
    if (v === "reel") return <div className="reel-main" aria-label="Movie reel"><MovieReel hops={shown} selected={selected} onSelect={onSelect} holds={holds} tools={viewTools} labId={labId} /></div>;
    if (v === "topology") return <TopologyView hops={hops} shown={shown} selected={selected} onSelect={onSelect} graph={graph} JsonView={JsonView} runKey={runKey} />;
    if (v === "flow") return <FlowView hops={hops} shown={shown} selected={selected} onSelect={onSelect} onCloseDetail={onCloseDetail} runKey={runKey} controls={flowControls === false ? null : typeof flowControls === "object" ? flowControls : {}} JsonView={JsonView} active={active} labId={labId} />;
    return <TokensView shown={shown} selected={selected} onSelect={onSelect} tokenKinds={tokenKinds} JsonView={JsonView} expectAct={expectAct} />;
  };
  const panelContent = <>
    {!on && <p className="ev-muted" data-testid="no-view">{noViewText || "No evidence view is embedded. Pick a tab above."}</p>}
    {/* the call bar sits UNDER the view (standard §1 criterion 19, the approved mock) */}
    {on && <div className={`evcol__view ${fullOn === "view" && detailsVisible ? "evcol__view--detail" : ""} ${fullOn === "detail" ? "evcol__view--detail-only" : ""}`}><div className="evcol__canvas" hidden={fullOn === "detail"}>{content(on)}<CallLine hop={selectedCall} hops={hops} testId="evidence-call" className="evcol__call" />{on !== "reel" && on !== "sequence" && on !== "flow" && shown.length > 0 && <aside className="reel-vertical" aria-label="Movie reel, one row"><MovieReel hops={shown} selected={selected} onSelect={onSelect} strip /></aside>}</div>{detail && (fullOn ? <div hidden={!detailsVisible}>{detailPanel}</div> : detailPanel)}</div>}
    {!on && detail && detailPanel}
    {on && !detail && shown.length > 0 && hint && <p className="ev-muted">{hint}</p>}
  </>;
  return (
    <section ref={root} className="evcol" aria-label="Evidence" data-testid="evidence-column">
      <p className="sr-only" role="status" data-testid="verdict-announce">{active && complete && visibleDecision ? `${word}. ${visibleDecision.text || ""}` : ""}</p>
      <header className="evcol__head">
        <h2 className="evcol__title"><span className="step-num" aria-hidden="true">2</span>Evidence</h2>
        <span className="ev-muted" data-testid="evidence-count">{count !== undefined ? count : started ? `${shown.length} of ${hops.length} hops` : "nothing run yet"}</span>
        {working && <PingSpinner size={22} label="Drawing the run…" className="evcol__spinner" />}
        {headerExtra}
        {actions && <button type="button" className="evcol__act" aria-pressed={record} onClick={toggleRecord} data-testid="toggle-run-record">Run record</button>}
        {working && onSkip && <button type="button" className="evcol__act" onClick={onSkip} data-testid="skip-reveal">Show all steps</button>}
        {actions && onReplay && <button type="button" className="evcol__act" aria-disabled={complete ? undefined : "true"} aria-describedby={complete ? undefined : "evcol-act-why"} onClick={() => { if (complete) replayNow(); }} data-testid="replay-run">Replay</button>}
        {actions && <button type="button" className="evcol__act" aria-disabled={complete ? undefined : "true"} aria-describedby={complete ? undefined : "evcol-act-why"} onClick={() => { if (complete) saveRun({ turns: saveTurns || [], hops }); }} data-testid="save-run">Save run (JSON)</button>}
        {actions && <span id="evcol-act-why" className="sr-only">{complete ? "" : "Available when the run is complete."}</span>}
        <span className="sr-only" role="status" data-testid="replay-announce">{said}</span>
      </header>
      {replace || (
        <>
          {stale && <div className="notice" data-tone="warn" role="status" data-testid="evidence-stale"><p className="notice__body">{stale === "empty" ? "The previous run is not being shown. Run the new prompt to see its evidence." : "The previous run does not match this use case. Run the use case to see its evidence."}</p></div>}
          {visibleDecision && (
            <div className="verdict" data-verdict={cls} data-testid="verdict-banner">
              <svg className="verdict__mark" width="36" height="36" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="none" stroke="currentColor" strokeWidth="2" /><path d={cls === "allow" ? "m11 18 5 5 10-10" : cls === "deny" ? "m12 12 12 12m0-12L12 24" : cls === "wait" ? "M18 10v9l6 4" : "M12 18h12"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <strong className="verdict__word">{word}</strong>
              <p className="verdict__why">{visibleDecision.text}</p>
            </div>
          )}
          {!started && (
            <section className="ev-starter card" aria-label="What you will see after the first run" data-testid="evidence-starter">
              <p className="kicker">What you will see after the first run</p>
              <ul className="ev-starter__cast">
                {starterCast.map((c) => {
                  const id = typeof c === "string" ? c : c.id;
                  const a = actorOf(id, real);
                  return (
                    <li key={id} className="ev-starter__tile" style={{ "--lane": laneVar(id) }} data-testid={`starter-actor-${id}`}>
                      <span className="ev-ini" aria-hidden="true">{a.initials}</span>
                      <span>{(typeof c === "object" && c.label) || a.label}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {lead}
          {/* The frame holds the view tabs and the panel, so a full-screen view keeps its tabs (the wrapper is display: contents until it opens). */}
          <FullScreen open={Boolean(fullOn)} returnFocusRef={fullOn === "detail" ? detailOpener : viewOpener} label={fullOn === "detail" ? `Step ${selected} details, full screen` : `${LABELS[on]} view, full screen`} waiting={lastHeld} onAnswer={answer} onClose={() => setFull(null)}>
            <div className="evcol__tabrow" hidden={fullOn === "detail"}>
              <div className="evtabs seg" role="group" aria-label="Evidence view" data-testid="evidence-tabs">
                {shownViews.map((v) => <button key={v} type="button" aria-pressed={on === v ? "true" : "false"} aria-controls="evpanel" data-view={v} data-testid={`evtab-${v}`} onClick={() => choose(v)}>{LABELS[v]}</button>)}
              </div>
              {tabRowTools && <span className="evcol__tabend">{viewTools}</span>}
            </div>
            <div ref={panel} id="evpanel" role="region" aria-label={on ? `${LABELS[on]} view` : "Evidence view"} className={`evcol__panel ${fullOn ? "evcol__panel--full" : ""}`} data-testid="evpanel" data-view={on || "none"}>
              {panelContent}
            </div>
          </FullScreen>
          {/* the run record sits at the bottom, after the view and its step detail (owner, 2026-12-06) */}
          {record && shown.length > 0 && <RunRecord hops={shown} selected={selected} onSelect={onSelect} />}
        </>
      )}
      {children}
    </section>
  );
}
