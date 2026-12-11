// Criterion 26 (final UI standard, 2026-12-06): Topology draws the run live on an ELK layout that never moves a box mid-run, every fit in
// Topology and Flow is at most 1:1, and Flow stops refitting once the visitor zooms or pans. React Flow and ELK are wrapped so the test can
// see the props, the fits and when the layout lands.
import fs from "node:fs";
import path from "node:path";
import { useRef } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rf = vi.hoisted(() => ({ fit: [], last: null, viewport: { x: 0, y: 0, zoom: 1 } }));
vi.mock("@xyflow/react", async (load) => {
  const actual = await load();
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView: (opts) => { rf.fit.push(opts); return Promise.resolve(true); }, getViewport: () => rf.viewport, setViewport: (viewport) => { rf.viewport = viewport; return Promise.resolve(true); } }),
    ReactFlow: (props) => { rf.last = props; return <actual.ReactFlow {...props} />; },
  };
});
const elk = vi.hoisted(() => ({ pending: [], calls: 0, fail: false }));
vi.mock("elkjs/lib/elk.bundled.js", () => ({
  default: class {
    layout(graph) {
      elk.calls += 1;
      if (elk.fail) return Promise.reject(new Error("elk failed"));
      return new Promise((resolve) => { elk.pending.push(() => resolve({ children: graph.children.map((c, i) => ({ id: c.id, x: 1000 + i * 300, y: 700 })) })); });
    }
  },
}));
const anim = vi.hoisted(() => ({ last: null }));
vi.mock("../diagram-kit/animation/ArrowAnimation.jsx", async (load) => {
  const actual = await load();
  return { ...actual, default: (props) => { anim.last = props; return <actual.default {...props} />; } };
});
import { fireEvent, screen } from "@testing-library/react";
import TopologyView, { clearLayoutCache } from "./TopologyView";
import FlowView, { useContainerFit } from "./FlowView";

const H = (n, from, to, extra = {}) => ({ n, from, to, title: `Step ${n}`, kind: "call", verdict: "ok", mock: true, ...extra });
const run = [H(1, "agent", "gateway"), H(2, "gateway", "authorize", { verdict: "held" }), H(3, "gateway", "mcp", { verdict: "deny" }), H(4, "gateway", "agent")];
let phoneViewport = false;
const motion = (reduce) => vi.stubGlobal("matchMedia", (q) => ({ matches: phoneViewport && /max-width:\s*(600|900)px/.test(q) || Boolean(reduce) && /reduce/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
const flush = async () => { await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); };
const landElk = async () => { await flush(); const go = elk.pending.splice(0); go.forEach((f) => f()); await flush(); await act(async () => { await new Promise((r) => setTimeout(r, 40)); }); };
const pos = () => Object.fromEntries(rf.last.nodes.map((n) => [n.id, n.position]));
const elkPlaced = () => Object.values(pos()).every((p) => p.x >= 1000);

beforeEach(() => { clearLayoutCache(); rf.fit.length = 0; rf.last = null; rf.viewport = { x: 0, y: 0, zoom: 1 }; elk.pending.length = 0; elk.calls = 0; elk.fail = false; phoneViewport = false; motion(false); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Topology", () => {
  it("loads ELK lazily: no static import in TopologyView or EvidenceColumn", () => {
    const src = (f) => fs.readFileSync(path.join(process.cwd(), "src", "agent-run", f), "utf8");
    expect(src("TopologyView.jsx")).not.toMatch(/^import[^\n]*elkjs/m);
    expect(src("TopologyView.jsx")).toMatch(/import\("elkjs\/lib\/elk\.bundled\.js"\)/);
    expect(src("EvidenceColumn.jsx")).not.toMatch(/elkjs/);
  });

  it("applies the ELK layout when it lands before the first hop is drawn", async () => {
    render(<TopologyView hops={run} shown={[]} selected={null} onSelect={() => {}} runKey="a" />);
    expect(elkPlaced()).toBe(false);
    await landElk();
    expect(elkPlaced()).toBe(true);
    expect(rf.fit.length).toBeGreaterThan(0);
    rf.fit.forEach((opts) => expect(opts?.maxZoom).toBe(1));
  });

  it("a layout that lands after the first hop never moves a box mid-run; it is kept for the next cast", async () => {
    const { rerender } = render(<TopologyView hops={run} shown={[]} selected={null} onSelect={() => {}} runKey="b" />);
    await flush();
    const snake = pos();
    rerender(<TopologyView hops={run} shown={run.slice(0, 1)} selected={null} onSelect={() => {}} runKey="b" />);
    await landElk();
    expect(pos()).toEqual(snake);
    cleanup();
    render(<TopologyView hops={run} shown={[]} selected={null} onSelect={() => {}} runKey="c" />);
    await flush();
    expect(elkPlaced()).toBe(true);
  });

  it("a layout that lands after a box was dragged never moves a box", async () => {
    const hops = run.map((h) => ({ ...h, title: `${h.title} drag` }));
    const other = [...hops, H(5, "agent", "llm")];
    render(<TopologyView hops={other} shown={[]} selected={null} onSelect={() => {}} runKey="d" />);
    await flush();
    act(() => { rf.last.onNodesChange([{ type: "position", id: "agent", dragging: true, position: { x: 5, y: 5 } }]); });
    const before = pos();
    expect(before.agent).toEqual({ x: 5, y: 5 });
    await landElk();
    expect(pos()).toEqual(before);
  });

  it("recomputes automatic supplied-graph height after dragging an actor in either direction", () => {
    const graph = { nodes: [{ id: "app", x: 0, y: 0 }, { id: "as1", x: 300, y: 0 }], edges: [{ id: "request", source: "app", target: "as1", straight: true }] };
    const onGeometryChange = vi.fn();
    render(<TopologyView graph={graph} hops={[]} shown={[]} futureEdges fitRoutes runKey="drag-supplied-height" onGeometryChange={onGeometryChange} />);
    const initial = onGeometryChange.mock.calls.at(-1)[0];
    expect(initial).toBe(120);
    act(() => { rf.last.onNodesChange([{ type: "position", id: "app", dragging: true, position: { x: 8, y: 1000 } }]); });
    // A dragged desktop actor can grow the automatic canvas to its established 420px cap.
    expect(onGeometryChange.mock.calls.at(-1)[0]).toBe(420);
    act(() => { rf.last.onNodesChange([{ type: "position", id: "app", dragging: false, position: { x: 8, y: 0 } }]); });
    expect(onGeometryChange.mock.calls.at(-1)[0]).toBe(initial);
  });

  it("publishes automatic height when revealing an appended supplied detour at unchanged actor positions", () => {
    const graph = { nodes: [{ id: "app" }, { id: "api" }], edges: [{ source: "app", target: "api" }] };
    const first = H(1, "app", "api");
    const second = H(2, "app", "api");
    const onGeometryChange = vi.fn();
    const props = { graph, futureEdges: true, fitRoutes: true, runKey: "reveal-height", onGeometryChange };
    const rendered = render(<TopologyView {...props} hops={[first, second]} shown={[]} />);
    expect(onGeometryChange).toHaveBeenLastCalledWith(120);
    rendered.rerender(<TopologyView {...props} hops={[first, second]} shown={[first]} />);
    // The first record joins the neutral supplied straight route; no detour has been revealed yet.
    expect(rf.last.edges).toHaveLength(1);
    expect(onGeometryChange).toHaveBeenLastCalledWith(120);
    rendered.rerender(<TopologyView {...props} hops={[first, second]} shown={[first, second]} />);
    expect(rf.last.edges).toHaveLength(2);
    expect(rf.last.edges[1]).toMatchObject({ id: "h2", sourceHandle: "s-t", targetHandle: "t-t", data: { sag: 44 } });
    expect(onGeometryChange).toHaveBeenLastCalledWith(196);
  });

  it("reflows only after a measured supplied phone fit fails, preserving edge identity and explicit Reset", async () => {
    phoneViewport = true;
    class MeasuredResize { constructor(callback) { this.callback = callback; } observe(element) { this.callback([{ target: element, contentRect: { width: 313, height: 360 } }]); } unobserve() {} disconnect() {} }
    vi.stubGlobal("ResizeObserver", MeasuredResize);
    const geometry = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
      if (this.classList.contains("tp-canvas")) return { left: 0, top: 0, x: 0, y: 0, width: 313, height: 360, right: 313, bottom: 360, toJSON() {} };
      const node = this.closest?.(".react-flow__node") || (this.classList.contains("react-flow__node") ? this : null);
      if (node) {
        const actor = node.getAttribute("data-id");
        const p = rf.last?.nodes.find((n) => n.id === actor)?.position || { x: 0, y: 0 };
        const rect = { left: rf.viewport.x + p.x * rf.viewport.zoom, top: rf.viewport.y + p.y * rf.viewport.zoom, width: 150 * rf.viewport.zoom, height: 87 * rf.viewport.zoom };
        return { ...rect, x: rect.left, y: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, toJSON() {} };
      }
      return { left: 0, top: 0, x: 0, y: 0, width: 0, height: 0, right: 0, bottom: 0, toJSON() {} };
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return this.classList.contains("tp-canvas") ? 313 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return this.classList.contains("tp-canvas") ? 360 : 0; } });
    const widths = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const heights = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const computedStyle = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation(function (...args) { const style = computedStyle.apply(this, args); if (!args[0]?.classList.contains("tp-node__name")) return style; return new Proxy(style, { get(target, property) { return property === "fontSize" ? "12px" : target[property]; } }); });
    const wide = [{ id: "app", x: 0, y: 220 }, { id: "as1", x: 520, y: 0 }, { id: "as2", x: 520, y: 440 }, { id: "mcp", x: 1040, y: 440 }];
    const graph = { nodes: wide, edges: [{ id: "request", source: "app", target: "as1", label: "Password grant", sourceHandle: "s-l", targetHandle: "t-r", sag: 77 }] };
    const onSelect = vi.fn();
    const onGeometryChange = vi.fn();
    const shown = [];
    const rendered = render(<TopologyView graph={graph} hops={[]} shown={shown} futureEdges fitRoutes runKey="phone-supplied" onSelect={onSelect} onGeometryChange={onGeometryChange} />);
    await waitFor(() => expect(pos()).toEqual({ app: { x: 0, y: 0 }, as1: { x: 163, y: 0 }, as2: { x: 163, y: 108 }, mcp: { x: 0, y: 108 } }));
    // Two effective rows at y=0/108 give 108 + 96 + 36 = 240px; old y=440 geometry would be larger.
    expect(onGeometryChange).toHaveBeenLastCalledWith(240);
    await waitFor(() => expect(document.querySelector(".tp-canvas")?.dataset.fit).toBe("true"));
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["request"]);
    expect(rf.last.edges[0]).toMatchObject({ sourceHandle: "s-l", targetHandle: "t-r", data: { sag: 77 } });
    // Authored neutral geometry is described even before a run; no returned evidence is invented.
    expect(screen.getByTestId("dk-label-request")).toHaveTextContent("Password grant");
    expect(rf.last.edges[0].className).toMatch(/tp-edge--future/);
    const recorded = { n: 1, from: "app", to: "as1", verdict: "ok", title: "Recorded password grant" };
    const revealed = <TopologyView graph={graph} hops={[recorded]} shown={[recorded]} futureEdges fitRoutes runKey="phone-supplied" onSelect={onSelect} />;
    const pending = <TopologyView graph={graph} hops={[recorded]} shown={[]} futureEdges fitRoutes runKey="phone-supplied" onSelect={onSelect} />;
    rendered.rerender(pending);
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["request"]);
    expect(rf.last.edges[0]).toMatchObject({ sourceHandle: "s-l", targetHandle: "t-r", data: { sag: 77 }, className: expect.stringMatching(/tp-edge--future/) });
    await waitFor(() => expect(screen.queryByTestId("dk-label-request")).toHaveTextContent("Password grant"));
    fireEvent.click(screen.getByTestId("dk-label-request"));
    expect(onSelect).not.toHaveBeenCalled();
    rendered.rerender(revealed);
    fireEvent.click(await rendered.findByText("Password grant"));
    expect(onSelect).toHaveBeenCalledWith(1);
    const passport = rendered.getByRole("button", { name: "app: show details" });
    fireEvent.click(passport);
    expect(passport).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(passport);
    expect(passport).toHaveAttribute("aria-expanded", "false");
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["request"]);
    expect(rf.last.edges[0]).toMatchObject({ sourceHandle: "s-l", targetHandle: "t-r", data: { sag: 77 } });
    act(() => { rf.last.onNodesChange([{ type: "position", id: "app", dragging: true, position: { x: 8, y: 10 } }]); });
    fireEvent.click(rendered.getByRole("button", { name: "Reset positions" }));
    expect(pos().app).toEqual({ x: 0, y: 0 });
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["request"]);
    cleanup();
    const idless = { ...graph, edges: [
      { source: "app", target: "as1", label: "Password grant" },
      { source: "app", target: "as1", label: "Token exchange" },
    ] };
    const paired = [
      { n: 1, from: "app", to: "as1", verdict: "ok", title: "Password" },
      { n: 2, from: "app", to: "as1", verdict: "ok", title: "Exchange" },
    ];
    const parallel = render(<TopologyView graph={idless} hops={[]} shown={[]} futureEdges fitRoutes runKey="phone-idless" />);
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["hdefault-0", "hdefault-1"]);
    parallel.rerender(<TopologyView graph={idless} hops={paired} shown={paired} futureEdges fitRoutes runKey="phone-idless" onSelect={onSelect} />);
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["hdefault-0", "hdefault-1"]);
    expect(screen.getByTestId("dk-label-hdefault-0")).toHaveTextContent("Password grant");
    expect(screen.getByTestId("dk-label-hdefault-1")).toHaveTextContent("Token exchange");
    onSelect.mockClear();
    expect(await screen.findByTestId("dk-label-hdefault-1")).toHaveTextContent("Token exchange");
    fireEvent.click(screen.getByTestId("dk-label-hdefault-1"));
    expect(onSelect).toHaveBeenCalledWith(2);
    cleanup();
    const suppliedFive = { nodes: ["app", "as1", "as2", "mcp"].map((id) => ({ id })), edges: [
      { source: "app", target: "as1", label: "Password grant" },
      { source: "app", target: "as1", label: "Token exchange" },
      { source: "app", target: "as2", label: "ID-JAG redemption" },
      { source: "as2", target: "app", label: "Access token" },
      { source: "app", target: "mcp", label: "Resource request" },
    ] };
    const reversed = { n: 1, from: "as2", to: "as1", title: "Introspection response", verdict: "ok" };
    const joined = render(<TopologyView graph={suppliedFive} hops={[reversed]} shown={[]} futureEdges fitRoutes runKey="reversed-supplied" onSelect={onSelect} />);
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["hdefault-0", "hdefault-1", "hdefault-2", "hdefault-3", "hdefault-4"]);
    expect(joined.container.querySelector(".tp-canvas")).toHaveAttribute("data-evidence-routes", "h1");
    expect(screen.queryByTestId("dk-label-h1")).toBeNull();
    joined.rerender(<TopologyView graph={suppliedFive} hops={[reversed]} shown={[reversed]} futureEdges fitRoutes runKey="reversed-supplied" onSelect={onSelect} />);
    expect(rf.last.edges.map((edge) => edge.id)).toEqual(["hdefault-0", "hdefault-1", "hdefault-2", "hdefault-3", "hdefault-4", "h1"]);
    expect(screen.getByTestId("dk-label-hdefault-3")).toHaveTextContent("Access token");
    fireEvent.click(screen.getByTestId("dk-label-hdefault-2"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("dk-label-h1"));
    expect(onSelect).toHaveBeenCalledWith(1);
    cleanup();
    phoneViewport = false;
    const small = graph.nodes.map((node) => ({ ...node, x: node.x / 10, y: node.y / 10 }));
    render(<TopologyView graph={{ ...graph, nodes: small }} hops={[]} shown={shown} futureEdges fitRoutes runKey="desktop-supplied" />);
    await flush();
    // jsdom has no SVG getBBox here; desktop shows only that successful fitting keeps its coordinates.
    geometry.mockRestore();
    Object.defineProperty(HTMLElement.prototype, "clientWidth", widths);
    Object.defineProperty(HTMLElement.prototype, "clientHeight", heights);
  });

  it("draws only revealed arrows, lights exactly one while nothing is selected, and colours refused and held arrows", async () => {
    render(<TopologyView hops={run} shown={run.slice(0, 3)} selected={null} onSelect={() => {}} runKey="e" />);
    await flush();
    const edges = rf.last.edges;
    expect(edges.map((e) => e.id)).toEqual(["h1", "h2", "h3"]);
    expect(edges.filter((e) => /tp-edge--now/.test(e.className))).toHaveLength(1);
    expect(edges.find((e) => e.id === "h3").className).toMatch(/tp-edge--deny/);
    expect(edges.find((e) => e.id === "h2").className).toMatch(/tp-edge--warn/);
    expect(edges.find((e) => e.id === "h3").animated).toBe(true);
    const idle = rf.last.nodes.filter((n) => n.data.state === "idle").map((n) => n.id);
    expect(idle).toEqual([]);
    // a reached box carries no state at all (never data-state="0")
    expect(rf.last.nodes.every((n) => n.data.state === undefined)).toBe(true);
    expect(document.querySelector('[data-state="0"]')).toBeNull();
  });

  it("before the first arrow every box is idle", async () => {
    render(<TopologyView hops={run} shown={[]} selected={null} onSelect={() => {}} runKey="e0" />);
    await flush();
    expect(rf.last.nodes.map((n) => n.data.state)).toEqual(rf.last.nodes.map(() => "idle"));
    expect(document.querySelector('[data-state="0"]')).toBeNull();
  });

  it("ELK fails (the chunk or the layout rejects): the snake stays, every revealed arrow is drawn, nothing throws", async () => {
    elk.fail = true;
    render(<TopologyView hops={run} shown={[]} selected={null} onSelect={() => {}} runKey="x" />);
    const snake = pos();
    await landElk();
    expect(pos()).toEqual(snake);
    cleanup();
    render(<TopologyView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="x2" />);
    await landElk();
    expect(pos()).toEqual(snake);
    expect(rf.last.edges.map((e) => e.id)).toEqual(["h1", "h2", "h3", "h4"]);
    // nothing was kept from the failure: once ELK works, the next cast gets its layout
    elk.fail = false;
    cleanup();
    render(<TopologyView hops={run} shown={[]} selected={null} onSelect={() => {}} runKey="x3" />);
    await landElk();
    expect(elkPlaced()).toBe(true);
  });

  it("Reset positions puts back the kept ELK layout after a drag, and fits at most 1:1", async () => {
    render(<TopologyView hops={run} shown={run.slice(0, 1)} selected={null} onSelect={() => {}} runKey="rp" />);
    await landElk(); // too late for this run: the first arrow is drawn, so the snake stays
    expect(elkPlaced()).toBe(false);
    act(() => { rf.last.onNodesChange([{ type: "position", id: "agent", dragging: true, position: { x: 5, y: 5 } }]); });
    rf.fit.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Reset positions" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(elkPlaced()).toBe(true);
    expect(rf.fit.length).toBeGreaterThan(0);
    rf.fit.forEach((opts) => expect(opts?.maxZoom).toBe(1));
  });

  it("opening and closing a box refits at most 1:1 (FitOpen)", async () => {
    vi.useFakeTimers();
    render(<TopologyView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="fo" />);
    act(() => { vi.advanceTimersByTime(50); });
    rf.fit.length = 0;
    fireEvent.click(screen.getByRole("button", { name: /Agent.*show details/ }));
    act(() => { vi.advanceTimersByTime(200); });
    fireEvent.click(screen.getByRole("button", { name: /Agent.*show details/ }));
    act(() => { vi.advanceTimersByTime(200); });
    expect(rf.fit.length).toBeGreaterThanOrEqual(2);
    rf.fit.forEach((opts) => expect(opts?.maxZoom ?? 2).toBeLessThanOrEqual(1));
  });

  it("a box the run has not reached is idle (dimmed by fill, never by opacity)", async () => {
    render(<TopologyView hops={run} shown={run.slice(0, 1)} selected={null} onSelect={() => {}} runKey="f" />);
    await flush();
    expect(rf.last.nodes.filter((n) => n.data.state === "idle").map((n) => n.id).sort()).toEqual(["authorize", "mcp"]);
    const css = fs.readFileSync(path.join(process.cwd(), "src", "agent-run", "agent-run.css"), "utf8");
    const rules = [...css.matchAll(/\.tp-node\[data-state="idle"\][^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(" ");
    expect(rules).toMatch(/border-style:\s*dashed/);
    expect(rules).not.toMatch(/opacity/);
    const edgeCss = css.replace(/\s+/g, " ");
    expect(edgeCss).toMatch(/\.tp-edge--deny [^{]*\{[^}]*stroke: var\(--status-deny\)/);
    expect(edgeCss).toMatch(/\.tp-edge--warn [^{]*\{[^}]*stroke: var\(--status-warn\)/);
  });

  it("reduced motion: the newest arrow is lit but not animated", async () => {
    motion(true);
    render(<TopologyView hops={run} shown={run.slice(0, 2)} selected={null} onSelect={() => {}} runKey="g" />);
    await flush();
    const now = rf.last.edges.find((e) => /tp-edge--now/.test(e.className));
    expect(now.id).toBe("h2");
    expect(now.animated).toBe(false);
  });

  it("every fit option it hands React Flow is at most 1:1, and the wheel scrolls the page", async () => {
    render(<TopologyView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="h" />);
    await flush();
    expect(rf.last.fitViewOptions.maxZoom).toBe(1);
    expect(rf.last.zoomOnScroll).toBe(false);
    expect(rf.last.preventScrolling).toBe(false);
  });
});

describe("refits", () => {
  it("the first observed canvas is fitted, including an actor-only supplied graph", () => {
    vi.stubGlobal("ResizeObserver", class { constructor(cb) { this.cb = cb; } observe() { this.cb([{ contentRect: { width: 305, height: 200 } }]); } unobserve() {} disconnect() {} });
    const fit = vi.fn();
    function Probe() {
      const ref = useContainerFit(fit);
      return <div ref={(el) => { ref.current = el; if (el) { Object.defineProperty(el, "clientWidth", { value: 305 }); Object.defineProperty(el, "clientHeight", { value: 200 }); } }} />;
    }
    render(<Probe />);
    expect(fit).toHaveBeenCalledOnce();
    expect(fit.mock.calls[0][0]).toMatchObject({ maxZoom: 1, duration: 0 });
  });

  it("the refit on resize, fold or full screen (useContainerFit) stays at 1:1", () => {
    let observed = null;
    vi.stubGlobal("ResizeObserver", class { constructor(cb) { observed = cb; } observe() {} unobserve() {} disconnect() {} });
    const fit = vi.fn();
    function Probe() {
      const ref = useContainerFit(fit);
      const set = useRef(false);
      return <div ref={(el) => { ref.current = el; if (el && !set.current) { set.current = true; Object.defineProperty(el, "clientWidth", { value: 300 }); Object.defineProperty(el, "clientHeight", { value: 200 }); } }} />;
    }
    render(<Probe />);
    observed([{ contentRect: { width: 300, height: 200 } }]);
    observed([{ contentRect: { width: 600, height: 200 } }]);
    expect(fit).toHaveBeenCalledTimes(2);
    expect(fit.mock.calls[1][0].maxZoom).toBe(1);
  });

  it("Flow refits when a new box joins, at most 1:1, unless the visitor zoomed or panned during this run", async () => {
    vi.useFakeTimers();
    const hops = [H(1, "agent", "gateway"), H(2, "gateway", "mcp"), H(3, "mcp", "api")];
    const view = (shown, runKey = "r1") => <FlowView hops={hops} shown={shown} runKey={runKey} controls={{ revealed: shown.length, total: hops.length }} />;
    const ids = () => rf.last.nodes.map((n) => n.id).sort();
    const { rerender } = render(view(hops.slice(0, 1)));
    act(() => { vi.advanceTimersByTime(200); });
    expect(ids()).toEqual(["agent", "gateway"]);
    rf.fit.length = 0;
    rerender(view(hops.slice(0, 2)));
    act(() => { vi.advanceTimersByTime(200); });
    // every box of the revealed hops is on the canvas, and the refit covers all of them (no `nodes` filter)
    expect(ids()).toEqual(["agent", "gateway", "mcp"]);
    expect(rf.fit.length).toBeGreaterThan(0);
    rf.fit.forEach((opts) => expect(opts.nodes).toBeUndefined());
    rf.fit.forEach((opts) => expect(opts.maxZoom).toBe(1));
    rf.fit.length = 0;
    act(() => { rf.last.onMoveStart?.(new MouseEvent("wheel"), { x: 0, y: 0, zoom: 1 }); });
    rerender(view(hops.slice(0, 3)));
    act(() => { vi.advanceTimersByTime(200); });
    expect(rf.fit).toEqual([]);
    rerender(view(hops.slice(0, 1), "r2"));
    rerender(view(hops.slice(0, 2), "r2"));
    act(() => { vi.advanceTimersByTime(200); });
    expect(rf.fit.length).toBeGreaterThan(0);
  });
});

// Mock v2 acceptance (2026-12-06), findings 1, 2 and 11: the lit arrow is its sender's lane colour (red only for primary actions and
// refusals); an arrow never hides behind a box or on top of another arrow; Reset positions sits with the canvas's own controls.
describe("Topology round 2 (mock v2 acceptance)", () => {
  const row = [H(1, "agent", "gateway"), H(2, "gateway", "authorize"), H(3, "gateway", "mcp"), H(4, "gateway", "agent"), H(5, "agent", "gateway")];
  const css = () => fs.readFileSync(path.join(process.cwd(), "src", "agent-run", "agent-run.css"), "utf8").replace(/\s+/g, " ");

  it("the lit arrow carries its sender's lane colour and the stylesheet never strokes it with the accent", async () => {
    render(<TopologyView hops={run} shown={run.slice(0, 1)} selected={null} onSelect={() => {}} runKey="lane" />);
    await flush();
    const now = rf.last.edges.find((e) => /tp-edge--now/.test(e.className));
    expect(now.style["--lane"]).toBe("var(--sq-stroke-agent, var(--lane-agent))");
    const nowRules = [...css().matchAll(/\.tp-edge--now[^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(";");
    expect(nowRules).toMatch(/stroke: var\(--lane/);
    expect(nowRules).not.toMatch(/--accent/);
    // the active label is drawn in text colour on Topology, never the accent
    expect(css()).toMatch(/\.tp-canvas \{[^}]*--dk-active: var\(--text\)/);
    // and the rule that wins inside the evidence column (.evcol .dk-label--on is accent-tinted for Flow) is overridden for Topology
    expect(css()).toMatch(/\.evcol \.tp-canvas \.dk-label--on \{ border-color: var\(--lane, var\(--text\)\); \}/);
    // the boxes of the chosen step are ringed in text colour, never the accent
    expect(css()).toMatch(/\.tp-node\[data-on="true"\] \{ outline: 2px solid color-mix\(in oklab, var\(--text\)/);
    // a refusal and a hold still win over the lane colour
    expect(css()).toMatch(/\.tp-edge\.tp-edge--deny \.react-flow__edge-path \{[^}]*stroke: var\(--status-deny\)/);
  });

  it("the light-theme lane strokes apply under the Topology canvas too (3:1 on white)", () => {
    const ev = fs.readFileSync(path.join(process.cwd(), "src", "evidence", "evidence.css"), "utf8").replace(/\s+/g, " ");
    expect(ev).toMatch(/\.sq, \.rl2, \.rl2-strip, \.tp-canvas(?:, \.flow)? \{ --sq-stroke-/);
  });

  it("an arrow that would pass behind a box arcs over the row; a reply arcs under; a repeated arrow takes its own arc", async () => {
    render(<TopologyView hops={row} shown={row} selected={null} onSelect={() => {}} runKey="arc" />);
    await flush();
    const e = Object.fromEntries(rf.last.edges.map((x) => [x.id, x]));
    // agent, gateway, authorize, mcp in one row: 1 and 2 are neighbours, drawn straight
    expect([e.h1.sourceHandle, e.h1.targetHandle]).toEqual(["s-r", "t-l"]);
    expect([e.h2.sourceHandle, e.h2.targetHandle]).toEqual(["s-r", "t-l"]);
    // 3 skips authorize: over the top, deeper than the default detour
    expect([e.h3.sourceHandle, e.h3.targetHandle]).toEqual(["s-t", "t-t"]);
    expect(e.h3.data.sag).toBeGreaterThan(44);
    // 4 answers 1: under the row
    expect([e.h4.sourceHandle, e.h4.targetHandle]).toEqual(["s-b", "t-b"]);
    // 5 repeats 1 in the same direction: it must not lie on top of it
    expect([e.h5.sourceHandle, e.h5.targetHandle]).toEqual(["s-t", "t-t"]);
    // no two arrows share the same handles AND the same depth
    const keys = rf.last.edges.map((x) => `${x.source}${x.sourceHandle}>${x.target}${x.targetHandle}@${x.data?.sag ?? 0}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("the arcs follow the boxes: after ELK lands and on a drag the routes are recomputed from the live positions", async () => {
    render(<TopologyView hops={row} shown={row.slice(0, 3)} selected={null} onSelect={() => {}} runKey="arc2" />);
    await flush();
    expect(rf.last.edges.find((x) => x.id === "h3").sourceHandle).toBe("s-t");
    // the visitor drags authorize well below the row: nothing stands between gateway and mcp any more, so hop 3 is drawn straight
    act(() => { rf.last.onNodesChange([{ type: "position", id: "authorize", dragging: true, position: { x: 480, y: 600 } }]); });
    expect([rf.last.edges.find((x) => x.id === "h3").sourceHandle, rf.last.edges.find((x) => x.id === "h3").targetHandle]).toEqual(["s-r", "t-l"]);
  });

  it("Reset positions sits inside the canvas with its controls, not on a row of its own", async () => {
    render(<TopologyView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="rst" />);
    await flush();
    const btn = screen.getByRole("button", { name: "Reset positions" });
    expect(screen.getByTestId("topology-canvas").contains(btn)).toBe(true);
    expect(document.querySelector(".tp-tools")).toBeNull();
  });
});

// Owner, 2026-12-06 ("Fix both now"): every view colours a step by its SENDER's lane, in light and dark. Topology drew every arrow but the
// newest in grey with barely tinted boxes, and Flow coloured by status (green active, blue done).
describe("Topology and Flow colour every step by its sender's lane (kit round 3)", () => {
  const sheet = () => fs.readFileSync(path.join(process.cwd(), "src", "agent-run", "agent-run.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
  const rule = (sel) => [...sheet().matchAll(new RegExp(`(?:^|\\})\\s*${sel}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]).join(";");
  const lane = (id) => `var(--sq-stroke-${id}, var(--lane-${id}))`;
  const byId = () => Object.fromEntries(rf.last.edges.map((x) => [x.id, x]));
  // run: 1 agent>gateway ok, 2 gateway>authorize held, 3 gateway>mcp deny, 4 gateway>agent ok

  it("Topology: every arrow, its head and its label take the sender's lane; a refusal is deny and a hold warn", async () => {
    render(<TopologyView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="r3" />);
    await flush();
    const e = byId();
    expect(e.h1.style["--lane"]).toBe(lane("agent"));
    expect(e.h4.style["--lane"]).toBe(lane("gateway"));
    expect(e.h1.markerEnd.color).toBe(lane("agent"));
    expect(e.h4.markerEnd.color).toBe(lane("gateway"));
    expect(e.h2.markerEnd.color).toBe("var(--status-warn)");
    expect(e.h3.markerEnd.color).toBe("var(--status-deny)");
    expect(screen.getByTestId("dk-label-h1").style.getPropertyValue("--lane")).toBe(lane("agent"));
    expect(screen.getByTestId("dk-label-h4").style.getPropertyValue("--lane")).toBe(lane("gateway"));
    expect(screen.getByTestId("dk-label-h3").style.getPropertyValue("--lane")).toBe("var(--status-deny)");
    // every arrow is stroked with its --lane, not only the newest; never the muted grey
    expect(rule("\\.tp-edge \\.react-flow__edge-path")).toMatch(/stroke: var\(--lane/);
    expect(rule("\\.tp-edge \\.react-flow__edge-path")).not.toMatch(/--muted/);
    expect(rule("\\.tp-canvas \\.dk-label")).toMatch(/border-color: var\(--lane/);
    expect(rule("\\.tp-edge\\.tp-edge--deny \\.react-flow__edge-path")).toMatch(/stroke: var\(--status-deny\)/);
    expect(rule("\\.tp-edge\\.tp-edge--warn \\.react-flow__edge-path")).toMatch(/stroke: var\(--status-warn\)/);
  });

  it("Topology: the newest arrow stays lit (thicker, animated only when motion is allowed)", async () => {
    motion(true);
    render(<TopologyView hops={run} shown={run.slice(0, 1)} selected={null} onSelect={() => {}} runKey="r3m" />);
    await flush();
    expect(byId().h1.className).toMatch(/tp-edge--now/);
    expect(byId().h1.animated).toBe(false);
    expect(rule("\\.tp-edge--now \\.react-flow__edge-path")).toMatch(/stroke-width: 3\.5/);
  });

  it("Topology: each box is outlined in its own lane at 3 px, background unchanged, name in text colour", async () => {
    render(<TopologyView hops={run} shown={run.slice(0, 1)} selected={null} onSelect={() => {}} runKey="r3b" />);
    await flush();
    expect(screen.getByTestId("tp-node-gateway").style.getPropertyValue("--lane")).toBe(lane("gateway"));
    expect(screen.getByTestId("tp-node-agent").style.getPropertyValue("--lane")).toBe(lane("agent"));
    expect(screen.getByTestId("tp-node-agent").dataset.lane).toBe("agent");
    expect(rule("\\.tp-node")).toMatch(/border: 3px solid var\(--lane/);
    expect(rule("\\.tp-node")).toMatch(/background: var\(--surface\)/);
    expect(rule("\\.tp-node__name")).toMatch(/color: var\(--text\)/);
  });

  it("Flow: edges, heads and hop labels in the sender's lane; refusal deny, hold warn; no colour by progress", async () => {
    render(<FlowView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="f3" />);
    await flush();
    const e = byId();
    expect(e.h1.style.stroke).toBe(lane("agent"));
    expect(e.h4.style.stroke).toBe(lane("gateway"));
    expect(e.h1.markerEnd.color).toBe(lane("agent"));
    expect(e.h2.style.stroke).toBe("var(--status-warn)");
    expect(e.h3.style.stroke).toBe("var(--status-deny)");
    expect(e.h2.className).toMatch(/flow-edge--warn/);
    expect(e.h3.className).toMatch(/flow-edge--deny/);
    expect(screen.getByTestId("dk-label-h1").style.getPropertyValue("--lane")).toBe(lane("agent"));
    expect(screen.getByTestId("dk-label-h3").style.getPropertyValue("--lane")).toBe("var(--status-deny)");
    expect(rule("\\.flow \\.flow-edge--seen \\.react-flow__edge-path")).not.toMatch(/flow-beam-seen/);
    expect(rule("\\.flow \\.dk-label--on")).not.toMatch(/flow-beam-seen|accent/);
    // the draw-in and its packet take the same colour as the arrow they draw
    expect(anim.last.colorFor(0)).toBe(lane("agent"));
    expect(anim.last.colorFor(2)).toBe("var(--status-deny)");
  });

  it("Flow: each box keeps its dark fill (standard 4.4) and gains a 3 px outline in its own lane; status keeps its ring", async () => {
    render(<FlowView hops={run} shown={run} selected={null} onSelect={() => {}} runKey="f3b" />);
    await flush();
    expect(screen.getByTestId("tp-node-gateway").style.getPropertyValue("--lane")).toBe(lane("gateway"));
    expect(rule("\\.flow \\.fnode")).toMatch(/border: 3px solid var\(--lane/);
    expect(rule("\\.flow \\.fnode")).toMatch(/background: var\(--box-dark\)/);
    expect(rule('\\.flow \\.fnode\\[data-state="deny"\\]')).toMatch(/--status-deny/);
  });
});
