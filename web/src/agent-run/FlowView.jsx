import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Background, BackgroundVariant, Controls, MarkerType, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowNoLabel, EdgeLabels, FitOpen, PassportActions } from "../diagram-kit/DiagramKit.jsx";
import { boxPassport, sidePoint } from "../diagram-kit/diagramKit.js";
import ArrowAnimation from "../diagram-kit/animation/ArrowAnimation.jsx";
import { actorOf, laneOf, laneStroke, ranReal, stepStroke } from "../evidence/lanes";
import MovieReel from "../evidence/MovieReel";
import StepDetailPanel from "../evidence/StepDetailPanel";
import FlowControls, { useMediaQuery } from "./FlowControls";
import { actorsForFlow, actorLabel, nodeStates, positionsForFlow, stepsOf, toneOf } from "./flowSteps";
import { Box } from "./TopologyView";

const nodeTypes = { flow: (props) => <Box {...props} type="flow" /> };

// A hidden/inline/full-screen transition changes the canvas box, not the run or the visitor's arrangement.
// React Flow sizes the pane, while this refits only its viewport after the new dimensions are observable.
export const useContainerFit = (fitView) => {
  const root = useRef(null);
  const fitNow = useRef(fitView);
  fitNow.current = fitView;
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return undefined;
    let width, height;
    // maxZoom 1 (criterion 26): a refit after a resize, a fold or full screen never blows a box up past its own size either.
    const fit = () => { if (node.clientWidth && node.clientHeight) fitNow.current({ padding: 0.15, duration: 0, maxZoom: 1 }); };
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const nextWidth = entry.contentRect.width, nextHeight = entry.contentRect.height;
      if (width !== undefined && (width !== nextWidth || height !== nextHeight)) fit();
      width = nextWidth; height = nextHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return root;
};
// EdgeLabels draws in the viewport. The base edge draws in SVG, so pass only SVG attributes (not React Flow's component props).
const FlowEdge = (props) => <ArrowNoLabel id={props.id} sourceX={props.sourceX} sourceY={props.sourceY} targetX={props.targetX} targetY={props.targetY} sourcePosition={props.sourcePosition} targetPosition={props.targetPosition} markerEnd={props.markerEnd} style={props.style} />;
const edgeTypes = { arrow: FlowEdge };
// maxZoom 1: a fit never blows a box up past its own size (with two boxes on the canvas it zoomed to 2x and showed one box at a time).
// The wheel scrolls the PAGE over a diagram (owner, 2026-12-06): zoom with a trackpad pinch, Cmd/Ctrl + wheel or the +/- buttons.
const FIT = { padding: 0.16, maxZoom: 1 };

const reply = (steps, index) => steps.slice(0, index).some((step) => step.from === steps[index].to && step.to === steps[index].from);
const hasReply = (steps, index) => steps.slice(index + 1).some((step) => step.from === steps[index].to && step.to === steps[index].from);

export default function FlowView({ hops = [], shown = hops, selected = null, onSelect = () => {}, onCloseDetail = () => {}, runKey = 0, controls = {}, JsonView, active = true, labId }) {
  const suppliedControls = controls;
  const { revealed = shown.length, total = hops.length, playing = false, held = shown.at(-1)?.verdict === "held",
    speed = 650, toggle, replay, stepBack, stepForward, setSpeed, done = revealed >= total && !held } = controls || {};
  if (!hops.length) return <p className="ev-muted ev-starter__line" data-testid="flow-empty">The flow draws here, hop by hop, when the agent runs.</p>;
  return <ReactFlowProvider><FlowCanvas {...{ hops, shown, selected, onSelect, onCloseDetail, runKey, controls: suppliedControls, controlsEnabled: suppliedControls !== null, playing, done, revealed, total, held, speed, toggle, replay, stepBack, stepForward, setSpeed, JsonView, active, labId }} /></ReactFlowProvider>;
}

function FlowCanvas({ hops, shown, selected, onSelect, onCloseDetail, runKey, controlsEnabled, playing, done, revealed, total, held, speed, toggle, replay: onReplay, stepBack, stepForward, setSpeed, JsonView, active, labId }) {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const narrow = useMediaQuery("(max-width: 599px)");
  const { fitView } = useReactFlow();
  const canvas = useContainerFit(fitView);
  const [open, setOpen] = useState(null);
  const [detailMode, setDetailMode] = useState("hop");
  const [resetKey, setResetKey] = useState(0);
  const [replaySignal, setReplaySignal] = useState(0);
  const seenSteps = useMemo(() => stepsOf(hops, shown.length), [hops, shown.length]);
  const cast = useMemo(() => actorsForFlow(seenSteps), [seenSteps.map((s) => s.n).join("\0")]);
  const steps = seenSteps;
  const latest = seenSteps.at(-1);
  const currentStep = latest ? steps.findIndex((hop) => hop.n === latest.n) : -1;
  const tone = toneOf(latest);
  const positions = useMemo(() => positionsForFlow(cast, narrow), [cast, narrow]);
  // The names are part of the key: the next run can have the same actors and be Mock where this one was Real, or the other way round.
  const names = cast.map((id) => actorLabel(id, ranReal(hops, id))).join("\0");
  const initialNodes = useMemo(() => cast.map((id) => ({
    id, type: "flow", position: positions[id], draggable: true,
    data: { id, label: actorLabel(id, ranReal(hops, id)), sub: actorOf(id).initials, lane: laneStroke(id), laneName: laneOf(id) },
  })), [cast.join("\0"), names, positions]);
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState(initialNodes);
  const resetPositions = useCallback(() => {
    setOpen(null); setSelectedActor(null); setResetKey((value) => value + 1);
    setFlowNodes(initialNodes);
  }, [initialNodes, setFlowNodes]);
  useEffect(() => { if (resetKey) requestAnimationFrame(() => fitView(FIT)); }, [resetKey, fitView]);
  // A live run adds boxes as it goes: each new box refits the viewport (never the boxes' positions) so every box drawn so far stays in view,
  // unless the visitor has zoomed or panned during this run (criterion 26). React Flow passes the browser event only for a visitor's own move.
  const moved = useRef(false);
  useEffect(() => { moved.current = false; }, [runKey]);
  const castKey = cast.join("\0");
  useEffect(() => {
    if (moved.current) return undefined;
    const t = setTimeout(() => { if (!moved.current) fitView({ ...FIT, duration: reducedMotion ? 0 : 300 }); }, 60);
    return () => clearTimeout(t);
  }, [castKey, fitView]); // eslint-disable-line react-hooks/exhaustive-deps
  const states = useMemo(() => nodeStates(shown, playing, done), [shown, playing, done]);
  const graph = useMemo(() => ({ nodes: cast.map((id) => ({ id, label: actorLabel(id, ranReal(hops, id)), group: actorOf(id).lane })), edges: hops.filter((hop) => hop.from !== hop.to && hop.verdict !== "skip").map((hop) => ({ source: hop.from, target: hop.to, label: hop.title, hop })) }), [cast, hops]);
  // Preserve the actor through a skip/self-hop so the detail does not disappear while its rail frame is selected.
  const selectedHop = shown.find((hop) => hop.n === selected) || shown.findLast?.((hop) => hop.n <= selected) || shown.at(-1);
  const [selectedActor, setSelectedActor] = useState(null);
  useEffect(() => { setSelectedActor(null); setDetailMode("hop"); }, [runKey]);
  useEffect(() => { if (selectedHop && detailMode === "hop") setOpen(null); }, [selectedHop?.n, detailMode]);

  const openActor = useCallback((id) => {
    const hop = [...shown].reverse().find((candidate) => candidate.from === id || candidate.to === id);
    setSelectedActor(id); setOpen((current) => current === id ? null : id); setDetailMode("box");
    if (hop) onSelect?.(hop.n);
  }, [shown, onSelect]);
  const selectHop = useCallback((id) => {
    setDetailMode("hop"); setOpen(null); onSelect?.(Number(String(id).replace(/^h/, "")));
  }, [onSelect]);

  const nodes = flowNodes.map((node) => ({
    ...node, zIndex: node.id === open ? 10 : undefined,
    // CSS gives the closed box its stable dimensions up front; never hide the first render while XYFlow measures it.
    // After measuring (or a long-name / passport resize) React Flow's own observed size takes over.
    style: { visibility: "visible" },
    data: { ...node.data, state: node.id === selectedActor && open ? "active" : states[node.id], toggle: () => openActor(node.id), passport: node.id === open ? boxPassport(graph, node.id) : null, JsonView },
  }));
  useEffect(() => {
    // A newly revealed actor joins the cast without moving actors the viewer arranged. Reset positions still uses initialNodes directly.
    setFlowNodes((current) => initialNodes.map((node) => {
      const previous = current.find((candidate) => candidate.id === node.id);
      return previous ? { ...node, position: previous.position } : node;
    }));
  }, [initialNodes, setFlowNodes]);
  const edges = steps.map((hop, index) => {
    const seen = seenSteps.some((candidate) => candidate.n === hop.n);
    const current = latest?.n === hop.n;
    let [source, target] = positions[hop.from] && positions[hop.to] ? chooseSides(positions[hop.from], positions[hop.to]) : ["r", "l"];
    if (reply(steps, index)) [source, target] = source === "l" || source === "r" ? ["b", "b"] : ["r", "r"];
    // Every step in its SENDER's lane colour, as in every other view (owner, 2026-12-06: "Fix both now"); a refusal is --status-deny and a
    // hold --status-warn, both dashed. The newest is thicker; status by progress lives on the boxes' rings and in the rail's verdict words.
    const color = seen ? stepStroke(hop) : "var(--flow-beam-idle)";
    const hopTone = toneOf(hop);
    return { id: `h${hop.n}`, source: hop.from, target: hop.to, sourceHandle: `s-${source}`, targetHandle: `t-${target}`, type: "arrow",
      className: `flow-edge flow-edge--${seen ? "seen" : "idle"}${current ? " flow-edge--now" : ""}${hopTone === "deny" ? " flow-edge--deny" : hopTone === "wait" ? " flow-edge--warn" : ""}`,
      markerEnd: { type: MarkerType.ArrowClosed, color }, style: { stroke: color } };
  });
  const labels = steps.map((hop, index) => ({ id: `h${hop.n}`, text: String(hop.n), source: hop.from, target: hop.to,
    sourceHandle: edges[index].sourceHandle, targetHandle: edges[index].targetHandle, active: hop.n === latest?.n,
    dim: !seenSteps.some((candidate) => candidate.n === hop.n), selected: selectedHop?.n === hop.n,
    style: { "--lane": stepStroke(hop) }, prefer: reply(steps, index) ? 16 : hasReply(steps, index) ? -16 : 0 }));
  const actions = useMemo(() => ({
    open: (id) => openActor(id), close: () => { setOpen(null); setSelectedActor(null); setDetailMode("hop"); },
    link: (id) => { const url = new URL(window.location.href); url.searchParams.set("box", id); return url.toString(); },
  }), [openActor]);

  return (
    <div className="flow-view" data-testid="flow-view">
      {controlsEnabled && <div className="flow-view__controls"><FlowControls {...{ revealed, total, playing, held, speed, reducedMotion, active }}
        onToggle={toggle} onReplay={() => { setReplaySignal((value) => value + 1); onReplay?.(); }} onStepBack={stepBack}
        onStepForward={stepForward} onSpeed={setSpeed} />
        <button type="button" className="flow-view__reset" onClick={resetPositions}>Reset positions</button>
      </div>}
      {!controlsEnabled && <div className="flow-view__controls"><span /><button type="button" className="flow-view__reset" onClick={resetPositions}>Reset positions</button></div>}
      <PassportActions.Provider value={actions}>
        <div ref={canvas} className={`flow${narrow ? " flow--v" : ""}`} style={{ "--flow-rows": cast.length }} data-testid="flow-canvas" data-layout={narrow ? "vertical" : "horizontal"}>
          <ReactFlow zoomOnScroll={false} preventScrolling={false} onMoveStart={(event) => { if (event) moved.current = true; }} nodes={nodes} edges={edges} onNodesChange={onNodesChange} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={FIT}
            nodesConnectable={false} nodesFocusable={false} onlyRenderVisibleElements={false} minZoom={0.25} onNodeClick={(_, node) => openActor(node.id)}
            onPaneClick={() => { setOpen(null); setSelectedActor(null); }} proOptions={{ hideAttribution: true }}>
            <Background variant={BackgroundVariant.Dots} gap={18} />
            <Controls key={resetKey} showInteractive={false} fitViewOptions={FIT} onZoomIn={() => { moved.current = true; }} onZoomOut={() => { moved.current = true; }} />
            <EdgeLabels items={labels} pointFor={(box, handle) => sidePoint(box, String(handle).split("-")[1])} fallback={{ w: 150, h: 64 }} onSelect={(item) => selectHop(item.id)} />
            {active && <ArrowAnimation steps={seenSteps} step={currentStep} tone={tone} colorFor={(index) => stepStroke(seenSteps[index])} stepMs={speed} replaySignal={replaySignal}
              runKey={runKey} cancelKey={resetKey} hidePacket={!!open} playing={playing}
              edgeSelector={(index) => `.react-flow__edge[data-id="h${seenSteps[index]?.n}"] path.react-flow__edge-path`}
              boxSelector={(id) => `[data-testid="tp-node-${id}"]`} />}
            <FitOpen open={open} closePadding={FIT.padding} />
          </ReactFlow>
        </div>
      </PassportActions.Provider>
      <aside className="reel-vertical flow-rail" aria-label="Flow step rail" data-testid="flow-rail">
        <MovieReel hops={shown} selected={selectedHop?.n} onSelect={(n) => { setDetailMode("hop"); setOpen(null); onSelect?.(n); }} strip />
      </aside>
      {selectedHop && <div className="flow-detail" data-testid="flow-detail">
        <div className="flow-detail__switch" role="group" aria-label="Flow detail">
          <button type="button" aria-pressed={detailMode === "hop" ? "true" : "false"} onClick={() => { setDetailMode("hop"); setOpen(null); }}>Hop</button>
          <button type="button" aria-pressed={detailMode === "box" ? "true" : "false"} onClick={() => openActor(selectedActor || selectedHop.to)}>Box</button>
        </div>
        {detailMode === "box" && open ? <p className="ev-muted">The selected actor's raw evidence is open in the diagram. Close it to return to this hop.</p>
          : <StepDetailPanel hops={shown} selected={selectedHop.n} onSelect={onSelect} onClose={onCloseDetail} hot={["decision", "outcome", "error"]} JsonView={JsonView} labId={labId} />}
      </div>}
    </div>
  );
}

function chooseSides(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? ["r", "l"] : ["l", "r"]) : (dy > 0 ? ["b", "t"] : ["t", "b"]);
}
