// The kit's component tests (diagramKit.test.js has the pure ones). They run wherever the kit is vendored.
// React Flow does not render edges in jsdom (nothing is measured), so the arrow's own drawing is checked in a real browser.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { ArrowNoLabel, EdgeLabels, FitOpen, Passport, PassportActions } from "./DiagramKit.jsx";
import { boxPassport, sidePoint } from "./diagramKit.js";

// React Flow fits the view on a short timer; let it finish before the page is torn down, or it fires into a closed window.
afterEach(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 120)); }); cleanup(); vi.restoreAllMocks(); });

const nodes = [{ id: "a", position: { x: 0, y: 0 }, data: {} }, { id: "b", position: { x: 400, y: 0 }, data: {} }];
const items = [
  { id: "e0", text: "first", source: "a", target: "b", sourceHandle: "r", targetHandle: "l" },
  { id: "e1", text: "second", source: "b", target: "a", sourceHandle: "l", targetHandle: "r", active: true },
  { id: "e2", text: "third", source: "a", target: "b", sourceHandle: "r", targetHandle: "l", dim: true, selected: true },
  { id: "e3", text: "", source: "a", target: "b", sourceHandle: "r", targetHandle: "l" },
];
const mount = (extra = {}) => render(
  <div style={{ width: 800, height: 400 }}>
    <ReactFlow nodes={nodes} edges={[]} fitView><EdgeLabels items={items} pointFor={sidePoint} {...extra} /></ReactFlow>
  </div>,
);
const label = (id) => screen.getByTestId(`dk-label-${id}`);

function Adapter({ fitView }) {
  Object.assign(useReactFlow(), { fitView });
  return null;
}

describe("FitOpen", () => {
  it("fits the expanded actor and the whole route through the supplied adapter", async () => {
    const fitView = vi.fn();
    const { rerender } = render(<ReactFlowProvider><Adapter fitView={fitView} /><FitOpen open={null} fitView={fitView} closePadding={0.17} /></ReactFlowProvider>);
    rerender(<ReactFlowProvider><Adapter fitView={fitView} /><FitOpen open="agent" fitView={fitView} closePadding={0.17} /></ReactFlowProvider>);
    await act(() => new Promise((resolve) => setTimeout(resolve, 140)));
    expect(fitView).toHaveBeenCalledWith({ nodes: [{ id: "agent" }], padding: 0.2, maxZoom: 1, duration: 250 });
    rerender(<ReactFlowProvider><Adapter fitView={fitView} /><FitOpen open={null} fitView={fitView} closePadding={0.17} /></ReactFlowProvider>);
    await act(() => new Promise((resolve) => setTimeout(resolve, 140)));
    expect(fitView).toHaveBeenLastCalledWith({ padding: 0.17, maxZoom: 1, duration: 250 });
    expect(fitView).toHaveBeenCalledTimes(2);
  });
});

describe("EdgeLabels", () => {
  it("draws one label per arrow that has text, in a layer above the boxes", () => {
    mount();
    for (const [id, text] of [["e0", "first"], ["e1", "second"], ["e2", "third"]]) { expect(label(id)).toHaveTextContent(text); expect(document.querySelector(".react-flow__viewport-portal").contains(label(id))).toBe(true); }
    expect(screen.queryByTestId("dk-label-e3")).toBeNull(); // no text, no label
  });
  it("marks the active arrow's label and raises it; dim and selected are marked too", () => {
    mount();
    expect(label("e1").className).toContain("dk-label--on"); expect(label("e1").style.zIndex).toBe("3");
    expect(label("e0").className).not.toContain("dk-label--on"); expect(label("e0").style.zIndex).toBe("1");
    expect(label("e2").className).toContain("dk-label--dim"); expect(label("e2").className).toContain("dk-label--sel");
  });
  it("uses an item's supplied coordinates and retains automatic placement for the others", () => {
    mount({ items: [{ ...items[0], at: { x: 37, y: -24 } }, items[1]] });
    const supplied = label("e0");
    expect(supplied.style.transform).toContain("translate(37px, -24px)");
    expect(supplied.style.transform).toContain("translate(-50%, -50%)");
    const automatic = label("e1").style.transform;
    expect(automatic).toContain("translate");
    expect(automatic).not.toBe(supplied.style.transform);
  });
  it("passes an item's style through (the sender's lane colour, kit round 3) and keeps its own placement and stacking", () => {
    cleanup();
    render(
      <div style={{ width: 800, height: 400 }}>
        <ReactFlow nodes={nodes} edges={[]} fitView><EdgeLabels items={[{ ...items[0], style: { "--lane": "var(--lane-agent)" } }, items[1]]} pointFor={sidePoint} /></ReactFlow>
      </div>,
    );
    expect(label("e0").style.getPropertyValue("--lane")).toBe("var(--lane-agent)");
    expect(label("e0").style.transform).toMatch(/translate/);
    expect(label("e0").style.zIndex).toBe("1");
    expect(label("e1").style.getPropertyValue("--lane")).toBe("");
  });
  it("takes no clicks unless asked: labels are clickable only when onSelect is given, and the click names its arrow", () => {
    mount(); expect(label("e0").className).not.toContain("dk-label--click");
    cleanup();
    const onSelect = vi.fn(); mount({ onSelect });
    expect(label("e0").className).toContain("dk-label--click");
    fireEvent.click(label("e1")); expect(onSelect).toHaveBeenCalledTimes(1); expect(onSelect.mock.calls[0][0].id).toBe("e1");
  });
  it("places the labels clear of each other", () => {
    mount();
    const spots = ["e0", "e1", "e2"].map((id) => label(id).style.transform);
    expect(new Set(spots).size).toBe(3); // three arrows between the same two boxes do not share one spot
  });
});

describe("Passport", () => {
  const graph = { repo: { url: "https://github.com/o/r.git", rev: "e".repeat(40) }, groups: { g: { label: "Group G", color: "dark" } },
    nodes: [{ id: "a", label: "Alpha", group: "g", sources: [{ path: "server/src/jobs.js", line: 88, end_line: 97, label: "apply gate" }] }, { id: "b", label: "Beta" }, { id: "c", label: "Gamma" }],
    edges: [{ source: "a", target: "b", label: "a to b" }, { source: "b", target: "c" }, { source: "b", target: "a", label: "b back" }] };
  const mountPassport = (id = "a", actions = {}) => {
    const acts = { open: vi.fn(), close: vi.fn(), link: (x) => `http://lab.example/?box=${x}`, ...actions }; const outer = vi.fn();
    render(<div onClick={outer}><PassportActions.Provider value={acts}><Passport p={boxPassport(graph, id)} /></PassportActions.Provider></div>);
    return { acts, outer };
  };
  it("shows the group, the source as a link to the pinned commit, the reach and both lists", () => {
    mountPassport();
    expect(screen.getByText("Group G")).toBeInTheDocument();
    const src = screen.getByTestId("dk-passport-sources");
    expect(src).toHaveTextContent("o/r @ eeeeeee"); expect(src).toHaveTextContent("apply gate: server/src/jobs.js:88-97");
    const a = src.querySelector("a"); expect(a.getAttribute("href")).toBe(`https://github.com/o/r/blob/${"e".repeat(40)}/server/src/jobs.js#L88-L97`); expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByTestId("dk-passport-reach")).toHaveTextContent("Upstream 1 · Downstream 2");
    expect(screen.getByTestId("dk-passport-outgoing")).toHaveTextContent("Outgoing · 1"); expect(screen.getByTestId("dk-passport-incoming")).toHaveTextContent("Incoming · 1");
    expect(screen.getByTestId("dk-passport-outgoing").querySelector(".dk-passport-arrow").getAttribute("title")).toBe("a to b");
  });
  it("marks each section for its colour: Source, Reach, Outgoing and Incoming, with upstream and downstream counts of their own", () => {
    mountPassport();
    expect(screen.getByTestId("dk-passport-sources").className).toContain("dk-sec--source");
    expect(screen.getByTestId("dk-passport-reach").className).toContain("dk-sec--reach");
    expect(screen.getByTestId("dk-passport-outgoing").className).toContain("dk-sec--out");
    expect(screen.getByTestId("dk-passport-incoming").className).toContain("dk-sec--in");
    expect(screen.getByTestId("dk-passport-reach").querySelector(".dk-up")).toHaveTextContent("Upstream 1");
    expect(screen.getByTestId("dk-passport-reach").querySelector(".dk-down")).toHaveTextContent("Downstream 2");
  });
  it("leaves out what the box does not have: no chip without a group, no Source without pointers", () => {
    mountPassport("b");
    expect(screen.queryByText("Group G")).toBeNull(); expect(screen.queryByTestId("dk-passport-sources")).toBeNull(); expect(document.querySelector(".dk-passport-chip")).toBeNull();
  });
  it("an item opens the box at the other end, Close closes, and clicks inside never reach the box", () => {
    const { acts, outer } = mountPassport();
    fireEvent.click(within(screen.getByTestId("dk-passport-outgoing")).getByRole("button", { name: "Beta" })); expect(acts.open).toHaveBeenCalledWith("b"); // Beta is also in Incoming, so look in Outgoing
    fireEvent.click(screen.getByTestId("dk-passport-close")); expect(acts.close).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("dk-passport-reach")); fireEvent.click(screen.getByTestId("dk-passport-sources").querySelector("a"));
    expect(outer).not.toHaveBeenCalled(); // the surrounding box's click handler never ran
  });
  it("is marked nodrag nopan nowheel, so using it never moves the box or pans the canvas", () => {
    mountPassport(); const el = screen.getByTestId("dk-passport-a"); for (const c of ["nodrag", "nopan", "nowheel"]) expect(el.classList.contains(c)).toBe(true);
  });
  it("Copy link puts the box's link on the clipboard; when nothing can write there, the link is shown to copy by hand", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    mountPassport();
    await act(async () => { fireEvent.click(screen.getByTestId("dk-passport-copy")); });
    expect(writeText).toHaveBeenCalledWith("http://lab.example/?box=a"); expect(screen.getByTestId("dk-passport-copy")).toHaveTextContent("Copied");
    cleanup();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
    document.execCommand = vi.fn(() => false);
    mountPassport("b");
    await act(async () => { fireEvent.click(screen.getByTestId("dk-passport-copy")); });
    expect(screen.getByTestId("dk-passport-url").value).toBe("http://lab.example/?box=b");
  });
});

describe("Passport calls (rule 24/24b: API calls and responses in the pop-up)", () => {
  const sampleJwt = (payload) => `eyJhbGciOiJIUzUxMiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, "")}.s${"i".repeat(10)}g`;
  const hop = (n, verdict = "ok") => ({ n, kind: "token-exchange", from: "a", to: "b", title: `Exchange ${n}`, narrative: "", fact: "tokens issued", verdict, spec: { refs: [{ label: "RFC 8693", title: "Token Exchange", url: "https://www.rfc-editor.org/rfc/rfc8693" }], mandate: "m", why: "w", failure: "f" }, request: { method: "POST", body: { grant_type: "urn:ietf:params:oauth:grant-type:token-exchange", access_token: sampleJwt({ sub: "user" }) } }, response: { status: 200, body: { access_token: sampleJwt({ sub: "agent" }) } } });
  const graph = {
    nodes: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }],
    edges: [{ id: "e0", source: "a", target: "b", label: "exchange", hop: hop(1) }, { id: "e1", source: "b", target: "a", hop: hop(2, "deny") }],
  };
  const JsonView = ({ value, label }) => <div data-testid={`jsonview-${label}`}>{JSON.stringify(value)}</div>;
  const mountCalls = (id = "a", extra = {}) => render(
    <PassportActions.Provider value={{ open: vi.fn(), close: vi.fn(), link: () => "" }}><Passport p={boxPassport(graph, id)} JsonView={JsonView} {...extra} /></PassportActions.Provider>,
  );
  it("groups the calls Sent (outgoing) and Received (incoming), each with its verdict and fact", () => {
    mountCalls();
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Exchange 1");
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("tokens issued");
    expect(screen.getByTestId("dk-passport-received")).toHaveTextContent("Received · 1");
    expect(screen.getByTestId("dk-passport-sent")).toHaveClass("dk-sec--out", "dk-sec--sent");
    expect(screen.getByTestId("dk-passport-received")).toHaveClass("dk-sec--in", "dk-sec--received");
    expect(screen.getByTestId("dk-passport-received").querySelector(".dk-call")).toHaveClass("dk-call--deny");
    expect(screen.getByText("deny")).toBeInTheDocument();
  });
  it("a box with no hops shows none and no sections crash", () => {
    mountCalls("b");
    // b has one of each direction (both edges touch b)
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
  });
  it("expanding a call shows request and response through the lab's JsonView, head as text for a wire transcript, and the spec refs", () => {
    mountCalls();
    expect(screen.queryByTestId("dk-call-request")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Exchange 1" }));
    const req = screen.getByTestId("dk-call-request");
    expect(req).toHaveTextContent("grant_type");
    expect(screen.getByTestId("jsonview-Request")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Exchange 1" })); // collapse again
    expect(screen.queryByTestId("jsonview-Request")).toBeNull();
    // a wire-transcript response: head stays text, body parsed into the pane
    const wt = { ...hop(3), request: "POST /token HTTP/1.1\nContent-Type: application/json\n\n{\"grant_type\":\"x\"}", response: "HTTP/1.1 200 OK\n\n{\"token_type\":\"Bearer\"}" };
    const g2 = { nodes: graph.nodes, edges: [{ id: "e0", source: "a", target: "b", hop: wt }] };
    cleanup();
    render(<PassportActions.Provider value={{ open: vi.fn(), close: vi.fn(), link: () => "" }}><Passport p={boxPassport(g2, "a")} JsonView={JsonView} /></PassportActions.Provider>);
    fireEvent.click(screen.getByRole("button", { name: /Exchange 3|token-exchange/ }));
    expect(screen.getByTestId("dk-call-request")).toHaveTextContent("POST /token HTTP/1.1");
    expect(screen.getByTestId("jsonview-Request")).toHaveTextContent("x");
  });
  it("without a JsonView the parts fall back to plain text (and the README says that is not the standard)", () => {
    render(<PassportActions.Provider value={{ open: vi.fn(), close: vi.fn(), link: () => "" }}><Passport p={boxPassport(graph, "a")} /></PassportActions.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "Exchange 1" }));
    expect(screen.getByTestId("dk-call-request").querySelector(".dk-call-plain")).toBeInTheDocument();
  });
  it("calls stay inert: clicking inside never collapses the box", () => {
    const outer = vi.fn();
    render(<div onClick={outer}><PassportActions.Provider value={{ open: vi.fn(), close: vi.fn(), link: () => "" }}><Passport p={boxPassport(graph, "a")} /></PassportActions.Provider></div>);
    fireEvent.click(screen.getByRole("button", { name: "Exchange 1" }));
    expect(outer).not.toHaveBeenCalled();
  });
});

// Mock v2 acceptance (2026-12-06, finding 9): React Flow hands an edge component its own props (animated, the handle ids, pathOptions...);
// spread onto the SVG <path> they made React print an unknown-prop error on every Topology render.
describe("ArrowNoLabel", () => {
  it("passes only SVG-safe props to its path: no React warnings, no React Flow props on the element", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <svg><ArrowNoLabel id="h1" source="a" target="b" sourceX={0} sourceY={0} targetX={100} targetY={0} sourcePosition="right" targetPosition="left"
        animated selected={false} selectable deletable={false} sourceHandleId="s-r" targetHandleId="t-l" pathOptions={{ curvature: 0.3 }} interactionWidth={12}
        markerEnd="url(#m)" style={{ stroke: "red" }} data={{ sag: 60 }} label="x" labelX={1} labelY={2} /></svg>,
    );
    expect(err).not.toHaveBeenCalled();
    const path = container.querySelector("path.react-flow__edge-path");
    expect(path).not.toBeNull();
    for (const a of ["animated", "sourcehandleid", "targethandleid", "pathoptions", "source", "target"]) expect(path.hasAttribute(a)).toBe(false);
    expect(path.getAttribute("marker-end")).toBe("url(#m)");
    expect(path.style.stroke).toBe("red");
  });
  it("draws a same-side detour with the edge's own sag (data.sag)", () => {
    const { container } = render(<svg><ArrowNoLabel id="h2" sourceX={0} sourceY={100} targetX={600} targetY={100} sourcePosition="top" targetPosition="top" data={{ sag: 90 }} /></svg>);
    const d = container.querySelector("path.react-flow__edge-path").getAttribute("d");
    expect(d).toBe("M0,100 C0,-20 600,-20 600,100");
  });
});
