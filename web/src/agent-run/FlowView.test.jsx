import { act, cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
const fitView = vi.hoisted(() => vi.fn());
const nodeEvents = vi.hoisted(() => []);
vi.mock("@xyflow/react", async (load) => {
  const actual = await load();
  return { ...actual, useReactFlow: () => ({ fitView }), ReactFlow: ({ children, nodes, onNodesChange, ...props }) => {
    nodeEvents.push({ nodes, onNodesChange });
    return <actual.ReactFlow nodes={nodes} onNodesChange={onNodesChange} {...props}>{children}</actual.ReactFlow>;
  } };
});
import FlowView from "./FlowView";
import FlowControls, { factorOf } from "./FlowControls";

const hops = [{ n: 1, from: "agent", to: "gateway", verdict: "held", title: "Approval required" }];
const controls = () => ({ revealed: 1, total: 3, speed: 650, toggle: vi.fn(), replay: vi.fn(), stepBack: vi.fn(), stepForward: vi.fn(), setSpeed: vi.fn() });
afterEach(cleanup);
describe("Flow view", () => {
  it("draws only the run's actual actors, takes hops from the given reveal slice and keeps one selected step", () => {
    render(<FlowView hops={hops} shown={hops} controls={controls()} onSelect={vi.fn()} />);
    expect(screen.getByTestId("tp-node-agent")).toBeTruthy();
    expect(screen.getByTestId("tp-node-gateway")).toHaveAttribute("data-state", "wait");
    expect(screen.queryByText("not invented")).toBeNull();
    cleanup();
    const future = [...hops, { n: 2, from: "gateway", to: "api", verdict: "skip" }, { n: 3, from: "gateway", to: "hitl", verdict: "skip" }];
    render(<FlowView hops={future} shown={hops} controls={controls()} />);
    expect(screen.queryByTestId("tp-node-api")).toBeNull();
    expect(screen.queryByTestId("tp-node-hitl")).toBeNull();
    expect(screen.getAllByRole("button", { name: /show details/ })).toHaveLength(2);
  });
  it("uses the kit selectors for its real hop ids and exposes responsive layout", async () => {
    render(<FlowView hops={hops} shown={hops} controls={controls()} />);
    expect(screen.getByTestId("flow-canvas")).toHaveAttribute("data-layout", "horizontal");
    expect(document.querySelector(".flow-detail")).toBeTruthy();
    expect(document.querySelector(".flow-packet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset positions" }));
    expect(document.querySelector(".flow-packet").style.opacity).toBe("0");
    expect(screen.getByRole("button", { name: "Reset positions" }).closest(".flow-view__controls")).toBeTruthy();
    await waitFor(() => expect(fitView).toHaveBeenCalled());
  });
  it("keeps the selected hop's request and response without the redundant Hop / Box selector", async () => {
    const selected = [{ ...hops[0], request: { text: "POST /mock/transfer amount=300" }, response: { body: { decision: "HITL" } } }];
    const BoxEvidence = ({ value, label }) => <div data-testid={`flow-evidence-${label}`}>{JSON.stringify(value)}</div>;
    render(<FlowView hops={selected} shown={selected} selected={1} controls={controls()} JsonView={BoxEvidence} />);
    expect(screen.getByTestId("flow-detail")).toHaveTextContent("POST /mock/transfer amount=300");
    expect(screen.getByTestId("flow-evidence-Step 1 response")).toHaveTextContent("HITL");
    expect(screen.queryByRole("group", { name: "Flow detail" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Agent: show details" }));
    expect(await screen.findByTestId("dk-passport-sent")).toBeTruthy();
    expect(screen.getByTestId("flow-detail")).toHaveTextContent("POST /mock/transfer amount=300");
  });
  it("closes the old run's actor evidence when a new run starts", async () => {
    const calls = [{ ...hops[0], request: { body: { amount: 300 } }, response: { body: { decision: "HITL" } } }];
    const { rerender } = render(<FlowView hops={calls} shown={calls} runKey="run-one" controls={controls()} />);
    fireEvent.click(screen.getByRole("button", { name: "Agent: show details" }));
    expect(await screen.findByTestId("dk-passport-sent")).toBeTruthy();
    rerender(<FlowView hops={calls} shown={calls} runKey="run-two" controls={controls()} />);
    await waitFor(() => expect(screen.queryByTestId("dk-passport-sent")).toBeNull());
    // The passport itself is the owned actor state; ArrowAnimation owns the packet's opacity after Reset.
  });
  it("passes the real hop and the lab JsonPane to an expanded box", async () => {
    const JsonView = ({ value, label }) => <div data-testid={`flow-json-${label}`}>{JSON.stringify(value)}</div>;
    const calls = [{ ...hops[0], title: "Check grant", request: { body: { grant: "limited" } }, response: { body: { allowed: true } } }];
    render(<FlowView hops={calls} shown={calls} controls={controls()} JsonView={JsonView} />);
    fireEvent.click(screen.getByRole("button", { name: "Agent: show details" }));
    expect(await screen.findByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Check grant");
    fireEvent.click(await screen.findByRole("button", { name: "Check grant" }));
    expect(await screen.findByTestId("flow-json-Request")).toHaveTextContent("limited");
  });
  it("keeps one actor when a new hop starts and uses the layout's own fit control after reset", () => {
    const { rerender } = render(<FlowView hops={hops} shown={hops} controls={controls()} />);
    const agent = document.querySelector('[data-testid="tp-node-agent"]');
    const next = [...hops, { n: 2, from: "gateway", to: "api", verdict: "ok", title: "Issue the refund" }];
    rerender(<FlowView hops={next} shown={next} controls={controls()} />);
    expect(document.querySelector('[data-testid="tp-node-agent"]')).toBe(agent);
    const move = nodeEvents.at(-1);
    const agentStyle = () => document.querySelector('[data-testid="tp-node-agent"]').closest('[class*="react-flow__node"]').style.transform;
    act(() => move.onNodesChange([{ id: "agent", type: "position", dragging: true, position: { x: 345, y: 67 } }]));
    act(() => move.onNodesChange([{ id: "agent", type: "position", dragging: false, position: { x: 345, y: 67 } }]));
    expect(agentStyle()).toMatch(/translate\(\s*345px,\s*67px\s*\)/);
    rerender(<FlowView hops={next} shown={next} controls={controls()} />);
    expect(agentStyle()).toMatch(/translate\(\s*345px,\s*67px\s*\)/);
    fireEvent.click(screen.getByRole("button", { name: "Reset positions" }));
    expect(agentStyle()).not.toMatch(/translate\(\s*345px,\s*67px\s*\)/);
    expect(document.querySelector(".react-flow__controls-fitview")).toBeTruthy();
  });
  it("adds a newly revealed actor without moving a dragged one", () => {
    const { rerender } = render(<FlowView hops={hops} shown={hops} controls={controls()} />);
    const move = nodeEvents.at(-1);
    const styles = () => [...document.querySelectorAll('[data-testid^="tp-node-"]')].map((node) => [node.dataset.testid, node.closest('[class*="react-flow__node"]').style.transform]);
    act(() => move.onNodesChange([{ id: "agent", type: "position", dragging: true, position: { x: 345, y: 67 } }]));
    act(() => move.onNodesChange([{ id: "agent", type: "position", dragging: false, position: { x: 345, y: 67 } }]));
    const next = [...hops, { n: 3, from: "agent", to: "api", verdict: "ok", title: "Call the API" }];
    rerender(<FlowView hops={next} shown={next} controls={controls()} />);
    expect(styles().find(([id]) => id === "tp-node-agent")?.[1]).toMatch(/translate\(\s*345px,\s*67px\s*\)/);
    expect(styles().map(([id]) => id)).toContain("tp-node-api");
  });
  it("fits the actual changed canvas size without resetting moved node data", () => {
    const observers = [];
    class Observer {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(target) { this.target = target; }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", Observer);
    try {
      render(<FlowView hops={hops} shown={hops} controls={controls()} />);
      fitView.mockClear();
      const latest = nodeEvents.at(-1).nodes.find((node) => node.id === "agent");
      const observer = observers.find((candidate) => candidate.target === screen.getByTestId("flow-canvas"));
      expect(observer).toBeTruthy();
      Object.defineProperties(observer.target, { clientWidth: { configurable: true, value: 1100 }, clientHeight: { configurable: true, value: 700 } });
      const entry = { target: observer.target, contentRect: { width: 900, height: 600 } };
      observer.callback([entry]);
      observer.callback([{ ...entry, contentRect: { width: 1100, height: 700 } }]);
      expect(fitView).toHaveBeenCalledWith({ padding: 0.15, duration: 0, maxZoom: 1 });
      expect(nodeEvents.at(-1).nodes.find((node) => node.id === "agent").position).toBe(latest.position);
    } finally { vi.unstubAllGlobals(); }
  });
  it("reduced motion hides replay/play but preserves stepping", () => {
    render(<FlowControls {...controls()} reducedMotion />);
    expect(screen.queryByTestId("flow-replay")).toBeNull();
    expect(screen.queryByTestId("flow-play")).toBeNull();
    fireEvent.click(screen.getByTestId("flow-prev"));
    fireEvent.change(screen.getByLabelText("Flow speed"), { target: { value: "2" } });
    expect(screen.getByTestId("flow-count")).toHaveTextContent("Step 1 of 3");
  });
  it("maps 0.5/1/2 factors to the hook's milliseconds", () => {
    const c = controls();
    render(<FlowControls {...c} />);
    fireEvent.change(screen.getByLabelText("Flow speed"), { target: { value: "0.5" } });
    expect(c.setSpeed).toHaveBeenCalledWith(1300);
    fireEvent.change(screen.getByLabelText("Flow speed"), { target: { value: "2" } });
    expect(c.setSpeed).toHaveBeenCalledWith(325);
    expect(factorOf(650)).toBe(1);
  });
});

describe("Flow view actor names follow the run", () => {
  it("a real run's identity provider node is not called mock", () => {
    const real = [{ n: 1, from: "agent", to: "idp", verdict: "ok", title: "Token", source: "real" }];
    render(<FlowView hops={real} shown={real} controls={controls()} />);
    expect(screen.getByTestId("tp-node-idp").textContent).toMatch(/Identity provider/);
    expect(screen.getByTestId("tp-node-idp").textContent).not.toMatch(/mock/i);
  });
});

describe("Flow view names follow the next run too", () => {
  const run = (source) => [{ n: 1, from: "agent", to: "idp", verdict: "ok", title: "Token", source }];
  it.each([["real", "mock", /Mock IdP/], ["mock", "real", /Identity provider/]])("%s then %s with the same actors", (first, second, after) => {
    const { rerender } = render(<FlowView hops={run(first)} shown={run(first)} controls={controls()} />);
    const next = run(second);
    rerender(<FlowView hops={next} shown={next} controls={controls()} />);
    expect(screen.getByTestId("tp-node-idp").textContent).toMatch(after);
  });
});
