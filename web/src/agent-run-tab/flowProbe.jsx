import React from "react";

// Test-only probe for the real graph passed to React Flow. A real browser verifies
// layout and animation; jsdom records evidence-bearing nodes and edges instead.
export function FlowProbe({ nodes = [], edges = [], nodeTypes }) {
  return <div data-testid="console-topology-mock">
    <span data-testid="console-nodes">{nodes.map((n) => `${n.id}:${n.position.x},${n.position.y}:${n.data?.state || "seen"}:${n.data?.refused ? "refused" : ""}`).join(",")}</span>
    <span data-testid="console-edges" data-edges={JSON.stringify(edges)}>{edges.map((e) => `${e.id}:${e.className || ""}`).join(",")}</span>
    {nodes.map((n) => {
      const Node = nodeTypes[n.type];
      return <div key={n.id}><Node data={n.data} /></div>;
    })}
  </div>;
}
