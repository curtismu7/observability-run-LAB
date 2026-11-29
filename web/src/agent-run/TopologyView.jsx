import { useCallback, useMemo, useState } from "react";
import { Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowNoLabel, EdgeLabels, FitOpen, Passport, PassportActions } from "../diagram-kit/DiagramKit.jsx";
import { boxPassport, sidePoint } from "../diagram-kit/diagramKit.js";
import "../diagram-kit/diagram-kit.css";
import { actorOf, actorsIn, laneVar } from "../evidence/lanes";

// The Topology view of the evidence column: who talks to whom, drawn with the shared diagram-kit (arrow labels that never overlap,
// click a box to expand it in place). It is drawn from the run's own hops, so it can never show a box or an arrow the run did not
// have; every arrow carries its hop number, fills in as hops are revealed, and clicking a label selects that hop everywhere.
// A lab that has a diagram-studio document for the flow passes it as `graph` ({ nodes:[{id,label,group,x?,y?}], edges }) (rule 17).
const HANDLES = [["t", Position.Top], ["b", Position.Bottom], ["l", Position.Left], ["r", Position.Right]];
const nodeTypes = { box: Box };
const edgeTypes = { arrow: ArrowNoLabel };
const FIT = { padding: 0.12 };

function Box({ data }) {
  // The box's NAME is a real button (Tab, then Enter or Space opens its details); the details are its sibling, not its child.
  return (
    <div className={`tp-node${data.passport ? " dk-open" : ""}`} data-on={data.on ? "true" : "false"} style={{ "--lane": data.lane }} data-testid={`tp-node-${data.id}`}>
      {HANDLES.map(([k, pos]) => (
        <span key={k}>
          <Handle id={`s-${k}`} type="source" position={pos} className="tp-handle" />
          <Handle id={`t-${k}`} type="target" position={pos} className="tp-handle" />
        </span>
      ))}
      <button type="button" className="tp-node__name" aria-expanded={!!data.passport} aria-label={`${data.label}: show details`} onClick={(e) => { e.stopPropagation(); data.toggle?.(); }}>{data.label}</button>
      {data.passport && <Passport p={data.passport} />}
    </div>
  );
}

const sides = (a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? ["r", "l"] : ["l", "r"]) : (dy > 0 ? ["b", "t"] : ["t", "b"]);
};

// A reply along the same pair of boxes in the opposite direction leaves from the other side of the box and its label is nudged the other way.
const isReply = (steps, i) => steps.slice(0, i).some((o) => o.from === steps[i].to && o.to === steps[i].from);
const hasReply = (steps, i) => steps.slice(i + 1).some((o) => o.from === steps[i].to && o.to === steps[i].from);

// Snake layout: the cast in order of first appearance, left to right, then the next row right to left, so neighbours in the chain stay neighbours.
function layout(cast) {
  const cols = cast.length <= 4 ? cast.length : Math.ceil(cast.length / 2);
  return Object.fromEntries(cast.map((id, i) => { const row = Math.floor(i / cols), c = i % cols; return [id, { x: (row % 2 ? cols - 1 - c : c) * 240, y: row * 150 }]; }));
}

function Canvas({ hops, shown, selected, onSelect, graph }) {
  const [open, setOpen] = useState(null);
  const cast = useMemo(() => actorsIn(hops), [hops]);
  const g = useMemo(() => graph || {
    nodes: cast.map((id) => ({ id, label: actorOf(id).label, group: actorOf(id).lane })),
    edges: hops.filter((h) => h.from !== h.to && h.verdict !== "skip").map((h) => ({ source: h.from, target: h.to, label: `${h.n}. ${h.title}` })),
  }, [graph, cast, hops]);
  const steps = useMemo(() => hops.filter((h) => h.from !== h.to && h.verdict !== "skip"), [hops]);
  const positions = useMemo(() => { const auto = layout(g.nodes.map((n) => n.id)); return Object.fromEntries(g.nodes.map((n) => [n.id, n.x != null && n.y != null ? { x: n.x, y: n.y } : auto[n.id]])); }, [g]);
  const sel = hops.find((h) => h.n === selected);

  const nodes = g.nodes.map((n) => ({
    id: n.id, type: "box", position: positions[n.id], draggable: true, zIndex: n.id === open ? 10 : undefined,
    data: { id: n.id, label: n.label, lane: laneVar(n.id), on: !!sel && (sel.from === n.id || sel.to === n.id), toggle: () => setOpen((o) => (o === n.id ? null : n.id)), passport: n.id === open ? boxPassport(g, n.id) : null },
  }));
  const edges = steps.map((h, i) => {
    let [a, b] = sides(positions[h.from], positions[h.to]);
    if (isReply(steps, i)) [a, b] = a === "l" || a === "r" ? ["b", "b"] : ["r", "r"];
    const seen = shown.some((s) => s.n === h.n), now = selected === h.n;
    return {
      id: `h${h.n}`, source: h.from, target: h.to, sourceHandle: `s-${a}`, targetHandle: `t-${b}`, type: "arrow", animated: now,
      className: `tp-edge${now ? " tp-edge--now" : ""}${!seen ? " tp-edge--dim" : ""}${h.verdict === "deny" ? " tp-edge--deny" : ""}`,
      markerEnd: { type: MarkerType.ArrowClosed },
    };
  });
  const labels = steps.map((h, i) => {
    const seen = shown.some((s) => s.n === h.n);
    return { id: `h${h.n}`, text: `${h.n}. ${h.title}`, source: h.from, target: h.to, sourceHandle: edges[i].sourceHandle, targetHandle: edges[i].targetHandle, active: selected === h.n, dim: !seen, prefer: isReply(steps, i) ? 16 : hasReply(steps, i) ? -16 : 0 };
  });
  const actions = useMemo(() => ({
    open: (id) => setOpen(id), close: () => setOpen(null),
    link: (id) => { const u = new URL(window.location.href); u.searchParams.set("box", id); return u.toString(); },
  }), []);
  const pick = useCallback((item) => onSelect(Number(String(item.id).slice(1))), [onSelect]);

  return (
    <div className="tp-canvas" data-testid="topology-canvas">
      <PassportActions.Provider value={actions}>
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={FIT} nodesConnectable={false} nodesFocusable={false} minZoom={0.3}
          onNodeClick={(_, n) => setOpen((o) => (o === n.id ? null : n.id))} onPaneClick={() => setOpen(null)} proOptions={{ hideAttribution: true }}>
          <Background variant={BackgroundVariant.Dots} gap={18} />
          <Controls showInteractive={false} fitViewOptions={FIT} />
          <EdgeLabels items={labels} pointFor={(box, handle) => sidePoint(box, String(handle).split("-")[1])} fallback={{ w: 150, h: 56 }} onSelect={pick} />
          <FitOpen open={open} closePadding={FIT.padding} />
        </ReactFlow>
      </PassportActions.Provider>
    </div>
  );
}

export default function TopologyView(props) {
  if (!props.hops.length) return <p className="empty-state" data-testid="topology-empty">Run a use case to draw who talks to whom.</p>;
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
