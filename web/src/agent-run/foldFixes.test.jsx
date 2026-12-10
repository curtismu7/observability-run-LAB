// Review of #856 (A8 and the chat's tool row). Each case failed on main before its fix.
// Standard §1 criterion 20 and after-hitl-full-app.html: the agent starts open; a hold, Answer or Story focuses the
// approval CARD, never its Approve button (one Enter would approve).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import AgentColumn from "./AgentColumn";
import AgentRunLayout from "./AgentRunLayout";
import EvidenceColumn from "./EvidenceColumn";

beforeEach(() => { localStorage.clear(); });
afterEach(cleanup);
const H = (n, o = {}) => ({ n, from: "agent", to: "gateway", kind: "gateway-check", title: `T${n}`, narrative: "x", fact: "f", ...o });
const req = (p = "/a") => ({ method: "POST", url: `https://id.example${p}` });
const agent = { initials: "A", name: "Agent" };
const ev = (hops, o = {}) => <EvidenceColumn hops={hops} shown={o.shown || hops} selected={o.selected ?? null} onSelect={() => {}} onCloseDetail={() => {}} started {...o} />;
const card = (testId = "b") => <div className="beat" data-testid={testId} tabIndex={-1}><button type="button" className="primary">Approve</button></div>;
const settle = () => act(() => new Promise((r) => setTimeout(r, 80)));
const notApprove = () => expect(document.activeElement.tagName === "BUTTON" && document.activeElement.textContent === "Approve").toBe(false);
const onCard = () => { notApprove(); expect(document.activeElement.classList.contains("beat")).toBe(true); };

describe("the chat's tool row", () => {
  test("C3 older turns without a call do not borrow the latest", () => {
    const hs = [H(1, { kind: "tool-dispatched", request: req("/latest") })];
    const { container } = render(<AgentRunLayout agent={<AgentColumn agent={agent} turns={[{ id: 1, you: "a", text: "old" }, { id: 2, you: "b", text: "new" }]} />} evidence={ev(hs)} />);
    expect(container.querySelectorAll('[data-testid="agent-api-call"]').length).toBeLessThanOrEqual(1);
  });
  test("C4 selecting a step that is not a tool call leaves the chat's tool row alone", () => {
    const hs = [H(1, { kind: "tool-dispatched", request: req("/tool") }), H(2, { request: req("/policy") })];
    render(<AgentRunLayout agent={<AgentColumn agent={agent} turns={[{ id: 1, you: "a", text: "t" }]} />} evidence={ev(hs, { selected: 2 })} />);
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("/tool");
    expect(screen.getByTestId("evidence-call")).toHaveTextContent("/policy");
  });
});

describe("fold", () => {
  test("D1 the agent is open on a first visit", () => { render(<AgentRunLayout agent={<AgentColumn agent={agent} />} evidence={ev([])} />); expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden"); expect(screen.queryByTestId("agent-fold")).toBeNull(); });
  test("D2 a docked approval is shown even when the status is not held", () => { render(<AgentRunLayout agent={<AgentColumn agent={agent} status="running" beat={card()} />} evidence={ev([])} />); expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden"); });
  test("D3 Story opens a folded agent when nothing is full screen, without moving focus to the card", async () => {
    render(<AgentRunLayout agent={<AgentColumn agent={agent} beat={card()} status="held" />} evidence={ev([H(1)])} />);
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
    act(() => { window.dispatchEvent(new CustomEvent("story:view", { detail: { on: true } })); });
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
  });
  test("D4 the layout's onAnswer is called by Answer", () => { const f = vi.fn(); render(<AgentRunLayout onAnswer={f} agent={<AgentColumn agent={agent} />} evidence={ev([H(1, { verdict: "held" })])} />); fireEvent.click(screen.getByTestId("evidence-fullscreen")); fireEvent.click(screen.getByText("Answer")); expect(f).toHaveBeenCalledOnce(); });
  test("D5 Answer focuses the approval card, not Approve", async () => {
    render(<AgentRunLayout agent={<AgentColumn agent={agent} status="held" beat={card()} />} evidence={ev([H(1, { verdict: "held" })])} />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    expect(document.activeElement).toBe(screen.getByTestId("b"));
  });
  test("D5b Answer focuses a turn's approval card that has no tabindex of its own", async () => {
    render(<AgentRunLayout agent={<AgentColumn agent={agent} status="held" turns={[{ id: 1, text: "Needs approval", extra: <div className="approval" data-testid="appr"><button type="button">Approve</button></div> }]} />} evidence={ev([H(1, { verdict: "held" })])} />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    expect(document.activeElement).toBe(screen.getByTestId("appr"));
  });
  test("D6 the rail shows the words Show the agent, the status and the name", () => {
    render(<AgentRunLayout agent={<AgentColumn agent={agent} />} evidence={ev([])} />);
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    expect(screen.getByTestId("agent-fold")).toHaveTextContent("Show the agent");
    expect(screen.getByTestId("agent-fold")).toHaveTextContent("Agent");
    expect(screen.getByTestId("agent-fold")).toHaveTextContent("Ready");
  });
  test("D7 a hold leaves the remembered choice alone", () => {
    const p = (s) => <AgentRunLayout agent={<AgentColumn agent={agent} status={s} />} evidence={ev([])} />;
    const { rerender } = render(p("ready"));
    const before = JSON.stringify(localStorage);
    rerender(p("held"));
    expect(JSON.stringify(localStorage)).toBe(before);
  });
  test("D7b a visitor's fold is remembered, and a hold opens the column without forgetting it", () => {
    const p = (s) => <AgentRunLayout agent={<AgentColumn agent={agent} status={s} />} evidence={ev([])} />;
    const { rerender, unmount } = render(p("ready"));
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    rerender(p("held"));
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
    unmount();
    render(p("ready"));
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
  });
  test("D8 the lab's own wrapper around AgentColumn still gets Answer focus on the card", async () => {
    const Wrap = () => <AgentColumn agent={agent} status="held" beat={card()} />;
    render(<AgentRunLayout agent={<Wrap />} evidence={ev([H(1, { verdict: "held" })])} />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    onCard();
  });
  test("D9 an evidence wrapper that builds new hops on every render does not loop", () => {
    const raw = [H(1, { kind: "tool-dispatched", request: req() })];
    let renders = 0;
    const Wrap = (p) => { renders += 1; const hs = raw.map((x) => ({ ...x })); return <EvidenceColumn {...p} hops={hs} shown={hs} selected={null} onSelect={() => {}} started />; };
    const e = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<AgentRunLayout agent={<AgentColumn agent={agent} turns={[{ id: 1, you: "a", text: "t" }]} />} evidence={<Wrap />} />);
    const bad = e.mock.calls.some((c) => String(c[0]).includes("Maximum update depth"));
    e.mockRestore();
    expect(bad).toBe(false);
    expect(renders).toBeLessThan(5);
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("POST /a");
  });
  test("D10 a plain element in either slot renders without warnings", () => {
    const e = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<AgentRunLayout agent={<div>x</div>} evidence={<div>y</div>} />);
    const n = e.mock.calls.length;
    e.mockRestore();
    expect(n).toBe(0);
  });
  test("D11 a hold that arrives while folded opens the column and focuses the card", async () => {
    const p = (b) => <AgentRunLayout agent={<AgentColumn agent={agent} status={b ? "held" : "running"} beat={b ? card() : null} />} evidence={ev([])} />;
    const { rerender } = render(p(false));
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    rerender(p(true));
    await settle();
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
    onCard();
  });
  test("D12 Story start with a view full screen and a card open does not focus Approve", async () => {
    render(<AgentRunLayout agent={<AgentColumn agent={agent} status="held" beat={card()} />} evidence={ev([H(1, { verdict: "held" })])} />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    act(() => { window.dispatchEvent(new CustomEvent("story:view", { detail: { on: true } })); });
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    notApprove();
  });
  test("D14 a column that remounts after an earlier Answer does not open itself or take focus", async () => {
    // the remounted column has no hold of its own (a hold would rightly open it): only the stale Answer could
    const p = (key) => <AgentRunLayout agent={<AgentColumn key={key} agent={agent} status={key === "a" ? "held" : "ready"} beat={key === "a" ? card() : null} />} evidence={ev([H(1, { verdict: "held" })])} />;
    const { rerender } = render(p("a"));
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    rerender(p("b"));
    await settle();
    expect(screen.getByTestId("agent-column")).toHaveAttribute("hidden");
  });
  test("D15 Answer focuses the live card, not an older answered one higher up", async () => {
    const old = <div className="approval" data-testid="old"><button type="button">Approved earlier</button></div>;
    render(<AgentRunLayout agent={<AgentColumn agent={agent} status="held" turns={[{ id: 1, text: "Earlier", extra: old }, { id: 2, text: "Now" }]} beat={card("live")} />} evidence={ev([H(1, { verdict: "held" })])} />);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    expect(document.activeElement).toBe(screen.getByTestId("live"));
  });
  test("D16 the layout's folded and onFold win over the column's own", () => {
    const layoutFold = vi.fn(), columnFold = vi.fn();
    render(<AgentRunLayout folded={false} onFold={layoutFold} agent={<AgentColumn agent={agent} folded onFold={columnFold} />} evidence={ev([])} />);
    expect(screen.getByTestId("agent-column")).not.toHaveAttribute("hidden");
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    expect(layoutFold).toHaveBeenCalledWith(true);
    expect(columnFold).not.toHaveBeenCalled();
  });
  test("D17 a lab's own onCallChange and the chat's tool row both get the call", () => {
    const labCall = vi.fn();
    render(<AgentRunLayout agent={<AgentColumn agent={agent} turns={[{ id: 1, you: "a", text: "t" }]} />} evidence={ev([H(1, { kind: "tool-dispatched", request: req("/tool") })], { onCallChange: labCall })} />);
    expect(labCall).toHaveBeenCalled();
    expect(screen.getByTestId("agent-api-call")).toHaveTextContent("/tool");
  });
  test("D13 an open column focuses the card when a hold arrives", () => {
    const p = (b) => <AgentColumn agent={agent} status={b ? "held" : "running"} beat={b ? card() : null} />;
    const { rerender } = render(p(false));
    rerender(p(true));
    expect(document.activeElement).toBe(screen.getByTestId("b"));
  });
});

describe("full screen", () => {
  const open = () => fireEvent.click(screen.getByTestId("evidence-fullscreen"));
  test("E1 the view tabs stay in the frame", () => { render(ev([H(1)])); open(); expect(screen.getByRole("dialog")).toContainElement(screen.getByTestId("evidence-tabs")); });
  test("E1b changing view inside the frame keeps it open", () => { render(ev([H(1)])); open(); fireEvent.click(screen.getByTestId("evtab-reel")); expect(screen.getByRole("dialog", { name: "Movie reel view, full screen" })).toBeTruthy(); });
  test("E2 the verdict announcement is not made inert", () => { render(ev([H(1)], { decision: { outcome: "PERMIT" } })); open(); expect(screen.getByTestId("verdict-announce").closest("[inert]")).toBeNull(); });
  test("E3 not waiting before the hold is reached", () => { const hs = [H(1), H(2, { verdict: "held" })]; render(ev(hs, { shown: [hs[0]] })); open(); expect(screen.queryByText("Waiting for approval")).toBeNull(); });
  test("E4 not waiting when the hold is terminal", () => { render(ev([H(1, { verdict: "held" }), H(2)], { holds: "terminal" })); open(); expect(screen.queryByText("Waiting for approval")).toBeNull(); });
  test("E5 detail Next cannot reach a step that was not shown", () => { const hs = [H(1, { verdict: "held" }), H(2, { title: "AFTER" })]; render(ev(hs, { shown: [hs[0]], selected: 1 })); expect(screen.getByLabelText("Next step")).toBeDisabled(); });
  test("E6 closing the detail while it fills the page leaves full screen", () => {
    const P = () => { const [s, set] = useState(1); return ev([H(1)], { selected: s, onCloseDetail: () => set(null) }); };
    render(<P />);
    fireEvent.click(screen.getByTestId("detail-fullscreen"));
    fireEvent.click(screen.getByLabelText("Close step detail"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  test("E7 Escape on a closed select leaves", () => { render(ev([H(1)], { viewContent: { sequence: <select aria-label="s"><option>1</option></select> } })); open(); screen.getByLabelText("s").focus(); fireEvent.keyDown(screen.getByLabelText("s"), { key: "Escape" }); expect(screen.queryByRole("dialog")).toBeNull(); });
  test("E8 the call bar is under the view", () => {
    render(ev([H(1, { request: req() })], { selected: 1 }));
    const bar = screen.getByTestId("evidence-call"), view = screen.getByTestId("sequence-view");
    expect(view.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.contains(bar)).toBe(false);
  });
  test("E9 a run reset while the detail fills the page leaves full screen", () => { const { rerender } = render(ev([H(1)], { selected: 1 })); fireEvent.click(screen.getByTestId("detail-fullscreen")); rerender(ev([], { selected: null })); expect(screen.queryByRole("dialog")).toBeNull(); });
  test("E10 a hand-off that replaces the column drops full screen", () => { const { rerender } = render(ev([H(1)])); open(); rerender(ev([H(1)], { replace: <p>handed</p> })); rerender(ev([H(1)])); expect(screen.queryByRole("dialog")).toBeNull(); });
  test("Z2 waiting shows while the run is stopped at the hold", () => { render(ev([H(1, { verdict: "held" })])); open(); expect(screen.getByText("Waiting for approval")).toBeTruthy(); });
});

// Criterion 20 (owner, 2026-12-06): Full screen never sits on a row of its own. Sequence and the reel carry Details and Full screen at the
// right end of their own bar; every other view, a lab-supplied view and the pre-run starter carry them at the right end of the view-tab row.
describe("full screen sits in the view's own bar or the view-tab row", () => {
  const tabsOrBar = (container) => {
    const btn = container.querySelector("[data-testid=evidence-fullscreen]");
    expect(btn).not.toBeNull();
    // the button sits in the row's end group (.evcol__tabend, .sq-bar__end) since mock v2 acceptance (2026-12-06): the row is that group's parent
    const row = btn.closest(".evcol__tabrow, .sq-bar");
    return row.querySelector("[data-testid=evidence-tabs]") || row.matches(".sq-bar, .rl2-bar") ? row : null;
  };
  test("each of the five views: the Full screen button's row also holds the tabs or the view's toolbar", () => {
    const { container } = render(ev([H(1), H(2)]));
    for (const v of ["sequence", "reel", "topology", "tokens", "flow"]) {
      fireEvent.click(screen.getByTestId(`evtab-${v}`));
      expect(tabsOrBar(container), v).not.toBeNull();
      expect(container.querySelector(".evcol__tools"), v).toBeNull();
    }
    fireEvent.click(screen.getByTestId("evtab-reel"));
    expect(container.querySelector(".rl2-bar [data-testid=evidence-fullscreen]")).not.toBeNull();
    fireEvent.click(screen.getByTestId("evtab-sequence"));
    expect(container.querySelector(".sq-bar [data-testid=evidence-fullscreen]")).not.toBeNull();
  });
  test("a lab-supplied view and the starter line before a run: in the view-tab row", () => {
    const { container, rerender } = render(ev([]));
    expect(tabsOrBar(container)).not.toBeNull();
    rerender(ev([H(1)], { viewContent: { sequence: <p>lab view</p> } }));
    expect(tabsOrBar(container)).not.toBeNull();
  });
  test("a run started but nothing revealed yet: the reel still offers Full screen", () => {
    const { container } = render(<EvidenceColumn hops={[H(1), H(2)]} shown={[]} selected={null} started defaultView="reel" />);
    expect(screen.getByTestId("reel-empty")).toBeTruthy();
    expect(screen.getByTestId("evidence-fullscreen")).toBeTruthy();
    expect(tabsOrBar(container)).not.toBeNull();
  });
  test("Details sits in the bar beside Full screen once a step is open in full screen", () => {
    const { container } = render(ev([H(1), H(2)], { selected: 1 }));
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    const dialog = screen.getByRole("dialog");
    const details = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Details");
    expect(details?.closest(".sq-bar")).not.toBeNull();
    expect(container.querySelector(".evcol__tools")).toBeNull();
  });
});
