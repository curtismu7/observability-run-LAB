import { useEffect, useRef, useState } from "react";
import SequenceView from "../evidence/SequenceView";
import MovieReel from "../evidence/MovieReel";
import StepDetailPanel from "../evidence/StepDetailPanel";
import TopologyView from "./TopologyView";
import TokensView from "./TokensView";
import PingSpinner from "./PingSpinner";
import { saveRun } from "./runFile";

// The evidence column of the standard agent-run page. Four views of ONE run, chosen with small chips: Sequence (the live SequenceView, lanes drawn
// from the whole run via castHops so nothing shifts when a hop lands), Movie reel, Topology (diagram-kit) and Tokens. The step detail is below, and
// a one-row reel strip under every view except Movie reel (which IS the reel). The selected hop is shared by every view. Slot-based, so a lab keeps
// every piece its own column had.
//
//   hops       the whole run (castHops)             shown      the revealed slice (hops.slice(0, n))          started   a run exists
//   selected / onSelect / onCloseDetail             decision   { outcome: "PERMIT"|"DENY"|"HOLD", text } after the run, else null
//   views      subset of ["sequence","reel","topology","tokens"] (default all)      graph   diagram-studio graph for Topology (rule 17)
//   JsonView   the lab's pinned JsonPane (rule 24); the shared Tokens view needs it, so without it (or a viewContent.tokens) the Tokens chip is not offered
//   view       controlled: the view on show, or null for none (the lab keeps it, e.g. in Quick Config); with onView. Uncontrolled: defaultView
//   viewContent { topology, tokens, sequence, reel }  the lab's own node for a view (its DiagramView, its TokenView); default: the shared ones
//   count      node or string beside the title        headerExtra   node at the right of the header (Full page, Play / Pause, spinner)
//   lead       node above the view chips (go deeper, Why, hop sources)     replace   node instead of lead + chips + views (a hand-off summary)
//   working    true while the run is still arriving: the dancing Ping mark shows in the header
//   onReplay   the hook's replay(): adds a Replay button.   saveTurns: the turns of the run on screen, for the file "Save run (JSON)" writes
//              ({ format: "agent-run/1", turns, hops }, plain data only; hops are the run on screen, so pass that run's turn, not the whole chat).
//              Both buttons stay mounted once a run has started (keyboard focus stays on them) and say "Available when the run is complete." until it is.
//   hint       text under the view while no hop is selected                children  the lab's own panels, mounted at the bottom
const ALL = ["sequence", "reel", "topology", "tokens"];
const LABELS = { sequence: "Sequence", reel: "Movie reel", topology: "Topology", tokens: "Tokens" };
const BANNER = { PERMIT: ["ALLOWED", "card--ok"], DENY: ["REFUSED", "card--bad"], HOLD: ["WAITING FOR APPROVAL", "card--warn"] };

export default function EvidenceColumn({
  hops, shown, selected, onSelect, onCloseDetail, decision, started, views = ALL, graph, tokenKinds, view, onView, defaultView = "sequence",
  viewContent = {}, JsonView, count, headerExtra, lead, replace, hint, working, onReplay, saveTurns, children,
}) {
  const shownViews = views.filter((v) => v !== "tokens" || JsonView || viewContent.tokens);
  const [own, setOwn] = useState(defaultView);
  const [said, setSaid] = useState("");   // "Replaying the run." for a screen reader: under reduced motion nothing visible changes
  const sayTimer = useRef(null);
  useEffect(() => () => clearTimeout(sayTimer.current), []);
  const replayNow = () => { onReplay(); setSaid("Replaying the run."); clearTimeout(sayTimer.current); sayTimer.current = setTimeout(() => setSaid(""), 1500); };
  const controlled = view !== undefined;
  const on = controlled ? view : own;
  const choose = (v) => { if (!controlled) setOwn(v); if (onView) onView(v); };
  const [word, cls] = decision ? BANNER[decision.outcome] || BANNER.PERMIT : [];
  const detail = shown.length > 0 && selected != null;
  const lastHeld = shown.length > 0 && shown[shown.length - 1].verdict === "held";
  const complete = Boolean(started) && !working && !lastHeld && hops.length > 0 && shown.length >= hops.length;
  const actions = Boolean(started) && hops.length > 0;
  const content = (v) => {
    if (viewContent[v]) return viewContent[v];
    if (v === "sequence") return <SequenceView hops={shown} castHops={hops} actorStrip={false} selected={selected} onSelect={onSelect} />;
    if (v === "reel") return <div className="reel-main" aria-label="Movie reel"><MovieReel hops={shown} selected={selected} onSelect={onSelect} /></div>;
    if (v === "topology") return <TopologyView hops={hops} shown={shown} selected={selected} onSelect={onSelect} graph={graph} />;
    return <TokensView shown={shown} selected={selected} onSelect={onSelect} tokenKinds={tokenKinds} JsonView={JsonView} />;
  };
  return (
    <section className="evcol" aria-label="Evidence" data-testid="evidence-column">
      <header className="evcol__head">
        <h2 className="evcol__title"><span className="step-num" aria-hidden="true">2</span>Evidence</h2>
        <span className="ev-muted" data-testid="evidence-count">{count !== undefined ? count : started ? `${shown.length} of ${hops.length} hops` : "nothing run yet"}</span>
        {working && <PingSpinner size={22} label="Drawing the run…" className="evcol__spinner" />}
        {headerExtra}
        {actions && onReplay && <button type="button" className="evcol__act" aria-disabled={complete ? undefined : "true"} aria-describedby={complete ? undefined : "evcol-act-why"} onClick={() => { if (complete) replayNow(); }} data-testid="replay-run">Replay</button>}
        {actions && <button type="button" className="evcol__act" aria-disabled={complete ? undefined : "true"} aria-describedby={complete ? undefined : "evcol-act-why"} onClick={() => { if (complete) saveRun({ turns: saveTurns || [], hops }); }} data-testid="save-run">Save run (JSON)</button>}
        {actions && <span id="evcol-act-why" className="sr-only">{complete ? "" : "Available when the run is complete."}</span>}
        <span className="sr-only" role="status" data-testid="replay-announce">{said}</span>
      </header>
      {replace || (
        <>
          {decision && (
            <div className={`decision card ${cls}`} data-testid="decision">
              <strong>{word}</strong>
              <p className="ev-muted">{decision.text}</p>
            </div>
          )}
          {lead}
          <div className="evtabs seg" role="group" aria-label="Evidence view" data-testid="evidence-tabs">
            {shownViews.map((v) => <button key={v} type="button" aria-pressed={on === v ? "true" : "false"} aria-controls="evpanel" data-view={v} data-testid={`evtab-${v}`} onClick={() => choose(v)}>{LABELS[v]}</button>)}
          </div>
          <div id="evpanel" role="region" aria-label={on ? `${LABELS[on]} view` : "Evidence view"} className="evcol__panel" data-testid="evpanel" data-view={on || "none"}>
            {!on && <p className="ev-muted" data-testid="no-view">No evidence view is embedded. Pick a tab above.</p>}
            {on && content(on)}
            {on && detail && <StepDetailPanel hops={shown} selected={selected} onSelect={onSelect} onClose={onCloseDetail} />}
            {on && !detail && shown.length > 0 && hint && <p className="ev-muted">{hint}</p>}
            {on && on !== "reel" && shown.length > 0 && (
              <aside className="reel-vertical" aria-label="Movie reel, one row">
                <MovieReel hops={shown} selected={selected} onSelect={onSelect} />
              </aside>
            )}
          </div>
        </>
      )}
      {children}
    </section>
  );
}
