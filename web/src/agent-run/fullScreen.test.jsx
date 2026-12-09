import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import AgentRunLayout from "./AgentRunLayout";
import AgentColumn from "./AgentColumn";
import EvidenceColumn from "./EvidenceColumn";
import FullScreen from "./FullScreen";
import { Json } from "../components/JsonPane";
import FloatingDialog from "../floating-dialog/FloatingDialog";

const flowDrag = vi.hoisted(() => ({ current: null }));
const nodeEvents = vi.fn();
vi.mock("@xyflow/react", async (load) => {
  const actual = await load();
  return { ...actual, ReactFlow: ({ onNodesChange, nodes, ...props }) => {
    flowDrag.current = onNodesChange;
    nodeEvents({ nodes });
    return <actual.ReactFlow nodes={nodes} onNodesChange={onNodesChange} {...props} />;
  } };
});

const request = { method: "POST", url: "https://id.example/check", headers: { Authorization: "secret-never-visible" }, body: {} };
const hops = [
  { n: 1, from: "agent", to: "gateway", kind: "gateway-check", title: "Call", narrative: "Call", fact: "sent", request, response: { status: 202 } },
  { n: 2, from: "gateway", to: "agent", kind: "tool-dispatched", title: "Answer", narrative: "Answer", fact: "refused", answers: 1, response: { status: 403 } },
  { n: 3, from: "agent", to: "gateway", kind: "authorize-decision", title: "Held", narrative: "Held", fact: "waiting", request: { ...request, url: "https://id.example/wait" }, verdict: "held" },
];
function Page({ held = false, active = true, composer = { kind: "chat", onSubmit: () => {} } } = {}) {
  return <AgentRunLayout agent={<AgentColumn agent={{ initials: "AI", name: "Test agent" }} status={held ? "held" : "ready"} turns={[{ id: "tool", text: "Tool checked" }, ...(held ? [{ id: "held", text: "Approval needed", extra: <div className="approval"><button type="button">Approve</button></div> }] : [])]} composer={composer} />}
    evidence={<EvidenceColumn active={active} hops={hops} shown={hops} started selected={2} JsonView={Json} onSelect={() => {}} />} />;
}
beforeEach(() => localStorage.clear());
afterEach(cleanup);
describe("agent fold and in-page full screen", () => {
  test("standard full screen keeps its original direct child; only the Console modal adds a body wrapper", () => {
    const child = <div data-testid="full-screen-content">Evidence</div>;
    const standard = render(<FullScreen label="Evidence full screen">{child}</FullScreen>);
    expect(screen.getByTestId("full-screen-content").parentElement).toHaveClass("fullscreen", "fullscreen--fixed");
    expect(screen.getByTestId("full-screen-content").parentElement).not.toHaveClass("console-modal");
    standard.rerender(<FullScreen modal label="Trace evidence">{child}</FullScreen>);
    expect(screen.getByTestId("full-screen-content").parentElement).toHaveClass("console-modal__body");
    expect(screen.getByTestId("full-screen-content").parentElement.parentElement).toHaveClass("console-modal");
  });

  test("a standard view remains a direct grid child; only the Console modal adds a body wrapper", () => {
    const { rerender } = render(<FullScreen open={false} label="Details grid"><section className="evcol" data-testid="evidence-grid-child" /></FullScreen>);
    expect(screen.getByTestId("evidence-grid-child").parentElement).toHaveClass("fullscreen--inline");
    rerender(<FullScreen modal label="Trace detail"><section className="evcol" data-testid="evidence-grid-child" /></FullScreen>);
    expect(screen.getByTestId("evidence-grid-child").parentElement).toHaveClass("console-modal__body");
    expect(screen.getByTestId("evidence-grid-child").parentElement.parentElement).toHaveClass("console-modal");
  });
  test("a direct AgentColumn keeps its existing expanded approval card by default", () => {
    render(<AgentColumn agent={{ name: "Test agent" }} renderTurn={() => <div className="approval"><button type="button">Approve</button></div>} turns={[{ id: 1 }]} composer={<p>Composer</p>} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });
  // Standard §1 criterion 20 and after-hitl-full-app.html: the agent starts OPEN; only the visitor's own fold is remembered.
  test("starts open, remembers the visitor's fold, preserves a typed draft and opens on a hold", () => {
    const { rerender, unmount } = render(<Page />);
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
    const input = screen.getByLabelText("Message the agent");
    fireEvent.change(input, { target: { value: "Draft survives the fold" } });
    fireEvent.click(screen.getByRole("button", { name: "Fold the agent" }));
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Show the agent — Test agent" }));
    expect(input).toHaveValue("Draft survives the fold");
    fireEvent.click(screen.getByTestId("evtab-reel"));
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
    expect(input).toHaveValue("Draft survives the fold");
    fireEvent.click(screen.getByRole("button", { name: "Fold the agent" }));
    rerender(<Page held />);
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
    unmount();
    render(<Page />);
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
  });
  test("a supplied pending Beat unfolds and focuses even when the lab status stays ready", async () => {
    function PendingBeat() {
      return <div className="beat" data-testid="pending-beat"><button type="button" className="primary">Approve pending beat</button></div>;
    }
    const agent = <AgentColumn agent={{ name: "Ready agent" }} status="ready" turns={[]} composer={{ kind: "chat", onSubmit: () => {} }} />;
    const evidence = <EvidenceColumn hops={[]} shown={[]} started={false} onSelect={() => {}} />;
    const { rerender } = render(<AgentRunLayout agent={agent} evidence={evidence} />);
    fireEvent.click(screen.getByRole("button", { name: "Fold the agent" }));
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
    rerender(<AgentRunLayout agent={<AgentColumn agent={{ name: "Ready agent" }} status="ready" beat={<PendingBeat />} turns={[]} composer={{ kind: "chat", onSubmit: () => {} }} />} evidence={evidence} />);
    await vi.waitFor(() => expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden"));
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("pending-beat")));
  });

  test.each([
    ["a turn extra", { turns: [{ id: "approval", text: "Approval", extra: <div className="approval"><button type="button" className="primary">Approve turn</button></div> }] }],
    ["a held Now line", { now: { state: "held", text: "Waiting for an approval", word: "Waiting" } }],
    ["a ready status with a Beat", { beat: <div className="beat"><button type="button" className="primary">Approve Beat</button></div> }],
  ])("%s unfolds independently of status", async (_name, extra) => {
    render(<AgentRunLayout agent={<AgentColumn agent={{ name: "Independent approval" }} status="ready" composer={{ kind: "chat", onSubmit: () => {} }} {...extra} />} evidence={<EvidenceColumn hops={[]} shown={[]} started={false} onSelect={() => {}} />} />);
    await vi.waitFor(() => expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden"));
    if (extra.turns || extra.beat) await vi.waitFor(() => expect(document.activeElement).toHaveTextContent(/Approve/));
  });

  test("folding and unfolding transfer focus to the surviving reciprocal controls", async () => {
    render(<Page />);
    const foldButton = screen.getByRole("button", { name: "Fold the agent" });
    foldButton.focus();
    fireEvent.click(foldButton);
    await vi.waitFor(() => expect(document.activeElement).toHaveAttribute("aria-label", "Show the agent — Test agent"));
    fireEvent.click(document.activeElement);
    await vi.waitFor(() => expect(document.activeElement).toHaveAttribute("aria-label", "Fold the agent"));
  });

  test("call bar, evidence tabs, detail switch and fullscreen preserve the run", async () => {
    render(<Page />);
    expect(screen.getByTestId("evidence-call")).toHaveTextContent("Answer to call 1");
    expect(screen.getByTestId("evidence-call")).toHaveTextContent("403");
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("POST /check");    expect(screen.getByTestId("evidence-column").textContent).not.toContain("secret-never-visible");
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
    expect(screen.getByTestId("step-detail")).toBeTruthy();
    screen.getByTestId("evidence-fullscreen").focus();
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    expect(screen.getByRole("dialog", { name: "Sequence view, full screen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Details", pressed: false })).toBeTruthy();
    const view = screen.getByTestId("evpanel");
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
    expect(screen.getByRole("dialog", { name: "Sequence view, full screen" })).toBeTruthy();
    const detail = screen.getByTestId("step-detail");
    expect(detail.parentElement).toHaveProperty("hidden", false);
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: true }));
    expect(screen.getByTestId("step-detail").parentElement).toHaveProperty("hidden", true);
    fireEvent.click(screen.getByRole("button", { name: "Details", pressed: false }));
    expect(screen.getByTestId("step-detail").parentElement).toHaveProperty("hidden", false);
    expect(screen.getByTestId("step-detail")).toBe(detail);
    expect(screen.getByTestId("evpanel")).toBe(view);
    fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: /full screen/ })).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toHaveAttribute("aria-label", "Full screen"));
  });
  test("each completed chat turn keeps its own tool hops while the inspector shows the latest run", () => {
    const earlier = { ...hops[0], n: 11, request: { method: "POST", url: "https://id.example/earlier" }, response: { status: 200 } };
    const latest = { ...hops[0], n: 21, request: { method: "GET", url: "https://id.example/latest" }, response: { status: 200 } };
    render(<AgentRunLayout agent={<AgentColumn agent={{ name: "Test agent" }} turns={[{ id: "first", text: "First", call: { hop: earlier, hops: [earlier] } }, { id: "latest", text: "Latest", call: { hop: latest, hops: [latest] } }]} />}
      evidence={<EvidenceColumn hops={[latest]} shown={[latest]} selected={null} started onSelect={() => {}} />} />);
    expect(within(screen.getAllByTestId("turn")[0]).getByTestId("agent-api-call")).toHaveTextContent("POST /earlier");
    expect(within(screen.getAllByTestId("turn")[1]).getByTestId("agent-api-call")).toHaveTextContent("GET /latest");
    expect(within(screen.getAllByTestId("turn")[0]).getByTestId("agent-api-call")).not.toHaveTextContent("GET /latest");
  });

  test("a new explicit no-call turn never borrows the previous run; older unassociated rows keep their record", () => {
    const earlier = { ...hops[0], n: 11, request: { method: "POST", url: "https://id.example/previous" }, response: { status: 200 } };
    const { rerender } = render(<AgentRunLayout agent={<AgentColumn agent={{ name: "Test agent" }} turns={[{ id: "first", text: "Recorded", call: { hop: earlier, hops: [earlier] } }]} />}
      evidence={<EvidenceColumn hops={[earlier]} shown={[earlier]} selected={null} started onSelect={() => {}} />} />);
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("POST /previous");
    rerender(<AgentRunLayout agent={<AgentColumn agent={{ name: "Test agent" }} turns={[{ id: "first", text: "Recorded", call: { hop: earlier, hops: [earlier] } }, { id: "unscripted", text: "No scripted answer", call: null }]} />}
      evidence={<EvidenceColumn hops={[earlier]} shown={[earlier]} selected={null} started onSelect={() => {}} />} />);
    expect(screen.getAllByTestId("agent-api-call")).toHaveLength(1);
    expect(within(screen.getAllByTestId("turn")[0]).getByTestId("agent-api-call")).toHaveTextContent("POST /previous");
  });

  test("three consecutive turns retain only the explicit earlier record, including two narrative replies", () => {
    const earlier = { ...hops[0], n: 11, request: { method: "POST", url: "https://id.example/previous" }, response: { status: 200 } };
    const turns = [
      { id: "first", text: "Recorded", call: { hop: earlier, hops: [earlier] } },
      { id: "narrative-one", who: "Agent", text: "No scripted answer", call: null },
      { id: "narrative-two", who: "Agent", text: "No scripted answer again", call: null },
    ];
    const { rerender } = render(<AgentRunLayout agent={<AgentColumn agent={{ name: "Test agent" }} turns={turns.slice(0, 1)} />} evidence={<EvidenceColumn hops={[earlier]} shown={[earlier]} selected={null} started onSelect={() => {}} />} />);
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("POST /previous");
    rerender(<AgentRunLayout agent={<AgentColumn agent={{ name: "Test agent" }} turns={turns} />} evidence={<EvidenceColumn hops={[earlier]} shown={[earlier]} selected={null} started onSelect={() => {}} />} />);
    expect(screen.getAllByTestId("turn")).toHaveLength(3);
    expect(screen.getAllByTestId("agent-api-call")).toHaveLength(1);
    expect(within(screen.getAllByTestId("turn")[0]).getByTestId("agent-api-call")).toHaveTextContent("POST /previous");
    expect(within(screen.getAllByTestId("turn")[1]).queryByTestId("agent-api-call")).toBeNull();
    expect(within(screen.getAllByTestId("turn")[2]).queryByTestId("agent-api-call")).toBeNull();
  });

  test("a tool row with no recorded request never borrows another route", () => {
    render(<AgentRunLayout agent={<AgentColumn agent={{ initials: "AI", name: "Test agent" }} turns={[{ id: "no-record", text: "Tool checked" }]} />}
      evidence={<EvidenceColumn hops={[{ n: 9, from: "agent", to: "gateway", kind: "tool-dispatched", title: "Tool", fact: "No recorded tool request" }]} shown={[{ n: 9, from: "agent", to: "gateway", kind: "tool-dispatched", title: "Tool", fact: "No recorded tool request" }]} started onSelect={() => {}} />} />);
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("No recorded request");
  });
  test("focus wraps both ways; a nested custom dialog gets the first Escape, a closed select exits (native popup timing is not emulated)", () => {
    const closeFrame = vi.fn();
    const { unmount } = render(<><button type="button">Outside</button><FullScreen label="Nested test" onClose={closeFrame}><button type="button">First</button><select aria-label="Speed"><option>Slow</option></select><button type="button">Last</button></FullScreen></>);
    const exit = screen.getByRole("button", { name: "Exit full screen" });
    fireEvent.keyDown(exit, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toHaveTextContent("Last");
    fireEvent.keyDown(document.activeElement, { key: "Tab" });
    expect(document.activeElement).toHaveAttribute("aria-label", "Exit full screen");
    const select = screen.getByLabelText("Speed");
    select.focus();
    fireEvent.keyDown(select, { key: "Escape" });
    expect(closeFrame).toHaveBeenCalledOnce();
    cleanup();
    closeFrame.mockClear();
    function ActorDialog() {
      const [actorOpen, setActorOpen] = useState(true);
      return <><FullScreen label="Nested test" onClose={closeFrame}><button type="button">Open actor details</button></FullScreen><FloatingDialog isOpen={actorOpen} onClose={() => setActorOpen(false)} title="Actor details" modal><p>Recorded actor</p></FloatingDialog></>;
    }
    render(<ActorDialog />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Actor details" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Nested test" })).toBeTruthy();
    expect(closeFrame).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
    expect(closeFrame).toHaveBeenCalledOnce();
    unmount();
    expect(screen.queryByRole("dialog", { name: "Actor details" })).toBeNull();
  });
  test("without native inert external focus and pointer actions are kept outside the frame", async () => {
    const inert = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "inert");
    Object.defineProperty(HTMLElement.prototype, "inert", { configurable: true, value: undefined });
    const clicked = vi.fn();
    try {
      render(<><button type="button" onClick={clicked}>Outside</button><Page /></>);
      const outside = screen.getByRole("button", { name: "Outside", hidden: true });
      fireEvent.click(screen.getByTestId("evidence-fullscreen"));
      expect(outside).toHaveAttribute("aria-hidden", "true");
      outside.focus();
      fireEvent.focusIn(outside);
      await vi.waitFor(() => expect(outside).not.toBe(document.activeElement));
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
      expect(fireEvent.pointerDown(outside)).toBe(false);
      expect(fireEvent.click(outside)).toBe(false);
      expect(clicked).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
      await vi.waitFor(() => expect(outside).not.toHaveAttribute("inert"));
      outside.focus();
      expect(outside).not.toHaveAttribute("aria-hidden");
      fireEvent.click(outside);
      expect(clicked).toHaveBeenCalledOnce();
    } finally {
      if (inert) Object.defineProperty(HTMLElement.prototype, "inert", inert);
      else delete HTMLElement.prototype.inert;
    }
  });
  test("Story and an inactive evidence tab leave fullscreen; Story opens the agent", () => {
    const { rerender } = render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "Fold the agent" }));
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent(window, new CustomEvent("story:view", { detail: { on: true } }));
    expect(screen.queryByRole("dialog", { name: /full screen/ })).toBeNull();
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    rerender(<Page active={false} />);
    expect(screen.queryByRole("dialog", { name: /full screen/ })).toBeNull();
  });
  // Never the Approve button itself: one Enter would approve (review of #856). The card is focused; Tab reaches Approve.
  test("Answer exits fullscreen and focuses the approval card, not its button", async () => {
    render(<Page held />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    await vi.waitFor(() => expect(document.activeElement.classList.contains("approval")).toBe(true));
    expect(screen.queryByRole("dialog", { name: /full screen/ })).toBeNull();
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
  });
  test("detail full screen can exit through its own controls", async () => {
    render(<Page />);
    screen.getByTestId("detail-fullscreen").focus();
    fireEvent.click(screen.getByTestId("detail-fullscreen"));
    expect(screen.getByRole("dialog", { name: "Step 2 details, full screen" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Details" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: /full screen/ })).toBeNull();

    await vi.waitFor(() => expect(document.activeElement).toHaveAttribute("aria-label", "Full screen details"));
  });
  test("a supplied view keeps its mounted instance and local state through fullscreen", () => {
    function StatefulView() {
      const [count, setCount] = useState(0);
      return <button type="button" data-testid="mounted-view" onClick={() => setCount((value) => value + 1)}>View edits {count}</button>;
    }
    render(<EvidenceColumn hops={hops} shown={hops} started selected={2} viewContent={{ sequence: <StatefulView /> }} onSelect={() => {}} />);
    const view = screen.getByTestId("mounted-view");
    fireEvent.click(view);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    expect(screen.getByTestId("mounted-view")).toBe(view);
    expect(view).toHaveTextContent("View edits 1");
    fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
    expect(screen.getByTestId("mounted-view")).toBe(view);
    expect(view).toHaveTextContent("View edits 1");
  });
  test("Flow keeps the same nodes and visitor-arranged positions through fullscreen", () => {
    render(<EvidenceColumn hops={hops} shown={hops} started selected={2} defaultView="flow" flowControls={false} onSelect={() => {}} />);
    const node = () => screen.getByTestId("tp-node-agent");
    const position = () => node().closest('[class*="react-flow__node"]').style.transform;
    const original = node();
    const untouched = position();
    act(() => flowDrag.current([{ id: "agent", type: "position", dragging: true, position: { x: 345, y: 67 } }]));
    act(() => flowDrag.current([{ id: "agent", type: "position", dragging: false, position: { x: 345, y: 67 } }]));
    expect(position()).not.toBe(untouched);
    const observed = nodeEvents.mock.calls.at(-1)[0].nodes.find((candidate) => candidate.id === "agent")?.position;
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    expect(node()).toBe(original);
    expect(nodeEvents.mock.calls.at(-1)[0].nodes.find((candidate) => candidate.id === "agent")?.position).toBe(observed);
    fireEvent.keyDown(screen.getByRole("button", { name: "Exit full screen" }), { key: "Escape" });
    expect(node()).toBe(original);
    expect(nodeEvents.mock.calls.at(-1)[0].nodes.find((candidate) => candidate.id === "agent")?.position).toBe(observed);
  });
  test("Topology retains dragged positions through selection and refit, then replaces the layout for a new cast", () => {
    const observers = [];
    class Observer {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(target) { this.target = target; }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", Observer);
    const onSelect = vi.fn();
    try {
      const { rerender } = render(<EvidenceColumn hops={hops.slice(0, 2)} shown={hops.slice(0, 2)} started selected={1} defaultView="topology" runKey="replay" onSelect={onSelect} />);
      const position = () => screen.getByTestId("tp-node-agent").closest('[class*="react-flow__node"]').style.transform;
      act(() => flowDrag.current([{ id: "agent", type: "position", dragging: true, position: { x: 321, y: 87 } }]));
      act(() => flowDrag.current([{ id: "agent", type: "position", dragging: false, position: { x: 321, y: 87 } }]));
      expect(position()).toContain("translate(321px,87px)");
      rerender(<EvidenceColumn hops={hops} shown={hops} started selected={2} defaultView="topology" runKey="replay" onSelect={onSelect} />);
      expect(position()).toContain("translate(321px,87px)");
      const observer = observers.find((candidate) => candidate.target === screen.getByTestId("topology-canvas"));
      observer.callback([{ target: observer.target, contentRect: { width: 1200, height: 700 } }]);
      expect(position()).toContain("translate(321px,87px)");
      const next = [...hops, { n: 4, from: "gateway", to: "api", title: "A new actor", verdict: "ok" }];
      rerender(<EvidenceColumn hops={next} shown={next} started selected={4} defaultView="topology" onSelect={onSelect} />);
      expect(position()).not.toContain("translate(321px,87px)");
      expect(screen.getByTestId("tp-node-api")).toBeTruthy();
      act(() => flowDrag.current([{ id: "agent", type: "position", dragging: false, position: { x: 407, y: 101 } }]));
      rerender(<EvidenceColumn hops={next} shown={next} started selected={4} defaultView="topology" runKey="next-run" onSelect={onSelect} />);
      expect(position()).not.toContain("translate(407px,101px)");
      expect(screen.getByTestId("tp-node-api")).toBeTruthy();
    } finally { vi.unstubAllGlobals(); }
  });

  test("no browser Fullscreen API is requested", () => {
    document.documentElement.requestFullscreen = vi.fn(() => Promise.resolve());
    const spy = document.documentElement.requestFullscreen;
    render(<Page />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    expect(spy).not.toHaveBeenCalled();
  });
});
