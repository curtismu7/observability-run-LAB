// Criterion 24 (final UI standard, owner 2026-12-06): the agent column is docked by default, and can be resized, floated or
// opened in its own window, with a visible way back. Written before the code (Tier 2). Layout itself (no sideways scroll at
// 1600/1280/900/768/375, 200% text, the slot's dashed look) is checked in a real browser, not in jsdom.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import AgentColumn from "./AgentColumn";
import AgentRunLayout, { useAgentFold } from "./AgentRunLayout";
import Beat from "./Beat";
import EvidenceColumn from "./EvidenceColumn";

const agent = { initials: "A", name: "Refund agent" };
const H = (n, o = {}) => ({ n, from: "agent", to: "gateway", kind: "gateway-check", title: `T${n}`, narrative: "x", fact: "f", ...o });
const ev = (hops = [], o = {}) => <EvidenceColumn hops={hops} shown={hops} selected={null} onSelect={() => {}} onCloseDetail={() => {}} started={hops.length > 0} {...o} />;
const card = () => <div className="beat" data-testid="b" tabIndex={-1}><button type="button" className="primary">Approve</button></div>;
const settle = () => act(() => new Promise((r) => setTimeout(r, 60)));
const ptr = (el, type, init = {}) => act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })); });

let workW = 1600;
const widthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
// A wide page (900px and up) unless a test says otherwise: a harness may stub matchMedia as never matching.
const realMatchMedia = window.matchMedia;
const wideMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
beforeEach(() => {
  window.matchMedia = wideMedia;
  localStorage.clear();
  workW = 1600;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return this.classList?.contains("work") ? workW : 0; } });
  document.title = "Refund lab";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (widthDesc) Object.defineProperty(HTMLElement.prototype, "clientWidth", widthDesc); else delete HTMLElement.prototype.clientWidth;
  if (realMatchMedia) window.matchMedia = realMatchMedia; else delete window.matchMedia;
  document.documentElement.removeAttribute("data-theme");
  document.head.querySelectorAll("[data-test-sheet]").forEach((n) => n.remove());
  document.querySelectorAll("[data-fake-window]").forEach((n) => n.remove());
});

// The agent's window: a real document with a window of its own (an iframe's), behind an object we control (close, pagehide).
function fakeWindow() {
  const frame = document.createElement("iframe");
  frame.setAttribute("data-fake-window", "");
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const on = {};
  const win = {
    document: doc, closed: false, focus: vi.fn(),
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    removeEventListener: (t, f) => { on[t] = (on[t] || []).filter((g) => g !== f); },
    close() { if (win.closed) return; win.closed = true; (on.pagehide || []).forEach((f) => f(new Event("pagehide"))); },
  };
  return win;
}
const work = () => screen.getByTestId("agent-run");
const agentW = () => work().style.getPropertyValue("--agent-w");
const sep = () => screen.getByRole("separator", { name: /agent column width/i });

function Lab({ turns: start = [], beat, status, onSubmit = () => {}, labId, noEvidence = false, extra = {} }) {
  const [turns, setTurns] = useState(start);
  return (
    <AgentRunLayout labId={labId} onStartOver={() => setTurns([])}
      agent={<AgentColumn agent={agent} status={status} beat={beat} turns={turns} starter={{ title: "Hi", blurb: "Ask me" }}
        composer={{ kind: "chat", onSubmit: (t) => { onSubmit(t); setTurns((x) => [...x, { id: x.length + 1, you: t, text: `Done: ${t}` }]); } }} {...extra} />}
      evidence={noEvidence ? null : ev(status === "held" ? [H(1, { verdict: "held" })] : [])} />
  );
}

describe("opens docked", () => {
  test("development StrictMode keeps the agent host attached and removes it on real unmount", () => {
    const view = render(<StrictMode><Lab /></StrictMode>);
    const host = document.querySelector(".agentcol-host");
    expect(host?.parentNode).toHaveClass("agentcol-home");
    expect(screen.getByTestId("agent-column")).toBeVisible();
    expect(document.querySelectorAll(".agentcol-host")).toHaveLength(1);
    view.unmount();
    expect(document.querySelector(".agentcol-host")).toBeNull();
  });

  test("every visit opens docked at one third of the usable width, with float, own window, fold and a resize bar", () => {
    render(<Lab />);
    expect(agentW()).toBe("529px");
    expect(work()).toHaveAttribute("data-agent-sized");
    expect(sep()).toHaveAttribute("aria-valuenow", "529");
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    expect(screen.getByRole("button", { name: "Float the agent over the page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open the agent in its own window" })).toBeInTheDocument();
    expect(screen.getByLabelText("Fold the agent")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-away")).toBeNull();
    expect(sep()).toHaveAttribute("aria-valuemin", "320");
    expect(sep()).toHaveAttribute("aria-valuemax", "760");
    expect(sep()).toHaveAttribute("aria-valuenow");
    expect(sep().getAttribute("aria-valuetext")).toMatch(/pixels wide/);
  });
  test("an agent-only docked page grows naturally and hides the column resizer", () => {
    render(<Lab noEvidence />);
    expect(work()).not.toHaveClass("agent-run--two-column");
    expect(work()).not.toHaveAttribute("data-agent-sized");
    expect(agentW()).toBe("");
    expect(screen.getByTestId("agent-split")).toHaveAttribute("hidden");
  });

  test("floating is never restored on load, but its last place is kept for the next float", () => {
    localStorage.setItem("agent-run.float:/lab/", JSON.stringify({ x: 300, y: 200, w: 400, h: 500 }));
    render(<Lab labId="/lab/" />);
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    const col = screen.getByTestId("agent-column");
    expect(col).toHaveClass("agentcol--floating");
    expect(col.style.left).toBe("300px");
    expect(col.style.width).toBe("400px");
  });
});

describe("resize", () => {
  test("keys: arrows, Shift for bigger steps, Home and End for the limits, Enter for the default", () => {
    render(<Lab />);
    const s = sep();
    act(() => s.focus());
    fireEvent.keyDown(s, { key: "Home" });
    expect(agentW()).toBe("320px");
    fireEvent.keyDown(s, { key: "ArrowRight" });
    expect(agentW()).toBe("344px");
    fireEvent.keyDown(s, { key: "ArrowRight", shiftKey: true });
    expect(agentW()).toBe("440px");
    fireEvent.keyDown(s, { key: "ArrowLeft" });
    expect(agentW()).toBe("416px");
    expect(s).toHaveAttribute("aria-valuenow", "416");
    fireEvent.keyDown(s, { key: "End" });
    expect(agentW()).toBe("760px");
    fireEvent.keyDown(s, { key: "Enter" });
    expect(agentW()).toBe("529px");
    expect(work()).toHaveAttribute("data-agent-sized");
  });
  test("after Enter or a double click resets the width, the separator reports the column's real width (mock v2 acceptance, 2026-12-06)", () => {
    // the column is as wide as the page draws it: its --agent-w when one is set, else the shared default (529 at this size)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function box() {
      if (this.dataset?.testid !== "agent-column") return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
      const w = parseInt(this.closest(".work")?.style.getPropertyValue("--agent-w"), 10) || 529;
      return { left: 0, top: 0, right: w, bottom: 700, width: w, height: 700, x: 0, y: 0 };
    });
    render(<Lab />);
    const s = sep();
    fireEvent.keyDown(s, { key: "End" });
    expect(s).toHaveAttribute("aria-valuenow", "760");
    fireEvent.keyDown(s, { key: "Enter" });
    expect(s).toHaveAttribute("aria-valuenow", "529");
    expect(s.getAttribute("aria-valuetext")).toBe("529 pixels wide");
    fireEvent.keyDown(s, { key: "Home" });
    expect(s).toHaveAttribute("aria-valuenow", "320");
    fireEvent.doubleClick(s);
    expect(s).toHaveAttribute("aria-valuenow", "529");
    expect(s.getAttribute("aria-valuetext")).toBe("529 pixels wide");
  });

  test("a padded work area still uses its content width for the ratio", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => ({
      paddingLeft: el.style.padding ? "64px" : "0px",
      paddingRight: el.style.padding ? "64px" : "0px",
    }));
    render(<Lab />);
    work().style.padding = "0 64px";
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(agentW()).toBe("487px"); // (1600 - 128 padding) / 3 - one third of the 12px gap
  });
  test("a double click restores the default width", () => {
    render(<Lab />);
    fireEvent.keyDown(sep(), { key: "Home" });
    fireEvent.doubleClick(sep());
    expect(agentW()).toBe("529px");
  });
  test("the default follows the content width, not viewport width, and preserves manual widths", () => {
    workW = 900;
    render(<Lab labId="/ratio/" />);
    expect(agentW()).toBe("320px");
    workW = 1468;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(agentW()).toBe("485px");
    fireEvent.keyDown(sep(), { key: "ArrowLeft" });
    expect(agentW()).toBe("461px");
    workW = 1268;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(agentW()).toBe("461px"); // the visitor's width wins over the new ratio
    fireEvent.keyDown(sep(), { key: "Enter" });
    expect(agentW()).toBe("419px");
  });
  test("drag sets the width, and it is remembered per lab", () => {
    const { unmount } = render(<Lab labId="/a/" />);
    fireEvent.keyDown(sep(), { key: "Home" });
    ptr(sep(), "pointerdown", { clientX: 500 });
    ptr(window, "pointermove", { clientX: 560 });
    ptr(window, "pointerup", { clientX: 560 });
    expect(agentW()).toBe("380px");
    unmount();
    render(<Lab labId="/a/" />);
    expect(agentW()).toBe("380px");
    cleanup();
    render(<Lab labId="/b/" />);
    expect(agentW()).toBe("529px");
  });
  test("re-clamped on every resize: a saved 760px at a 900px window leaves the evidence 380px, and comes back on a wider page", () => {
    localStorage.setItem("agent-run.width:/lab/", "760");
    workW = 900;
    render(<Lab labId="/lab/" />);
    expect(agentW()).toBe("520px");
    expect(sep()).toHaveAttribute("aria-valuemax", "520");
    workW = 1600;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(agentW()).toBe("760px");
    expect(localStorage.getItem("agent-run.width:/lab/")).toBe("760");
  });
});

describe("float", () => {
  test("the float button lifts it; Put back takes focus; the side tab shows where it is; fold only while docked", async () => {
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    await settle();
    expect(screen.getByTestId("agent-column")).toHaveClass("agentcol--floating");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Put the agent back in the page" }));
    expect(screen.getByTestId("agent-place-announce")).toHaveTextContent("The agent is floating");
    const away = screen.getByTestId("agent-away");
    expect(away).toHaveTextContent("Floating");
    expect(away).toHaveTextContent("Put it back");
    expect(screen.queryByLabelText("Fold the agent")).toBeNull();
    expect(screen.queryByRole("button", { name: "Float the agent over the page" })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
  });
  test("the header drag lifts it only after 6px, shows the slot, and dropping on the slot docks it", async () => {
    render(<Lab />);
    const head = screen.getByTestId("agent-head");
    ptr(head, "pointerdown", { clientX: 100, clientY: 100 });
    ptr(window, "pointermove", { clientX: 103, clientY: 102 });
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    ptr(window, "pointermove", { clientX: 140, clientY: 130 });
    expect(screen.getByTestId("agent-column")).toHaveClass("agentcol--floating");
    const slot = screen.getByTestId("agent-slot");
    expect(slot).not.toHaveAttribute("hidden");
    expect(slot).toHaveTextContent("Drop here to put the agent back");
    slot.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 700, width: 400, height: 700 });
    ptr(window, "pointermove", { clientX: 150, clientY: 160 });
    ptr(window, "pointerup", { clientX: 150, clientY: 160 });
    await settle();
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    expect(screen.getByTestId("agent-slot")).toHaveAttribute("hidden");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Float the agent over the page" }));
    expect(screen.getByTestId("agent-place-announce")).toHaveTextContent("The agent is back in the page");
  });
  test("a drag that ends off the slot keeps it floating where it was let go, and remembers that place", () => {
    render(<Lab labId="/lab/" />);
    const head = screen.getByTestId("agent-head");
    ptr(head, "pointerdown", { clientX: 100, clientY: 100 });
    ptr(window, "pointermove", { clientX: 400, clientY: 300 });
    ptr(window, "pointerup", { clientX: 400, clientY: 300 });
    expect(screen.getByTestId("agent-column")).toHaveClass("agentcol--floating");
    expect(JSON.parse(localStorage.getItem("agent-run.float:/lab/"))).toMatchObject({ w: expect.any(Number), h: expect.any(Number) });
  });
  test("a press on a header button never starts a drag", () => {
    render(<Lab />);
    const fold = screen.getByLabelText("Fold the agent");
    ptr(fold, "pointerdown", { clientX: 100, clientY: 100 });
    ptr(window, "pointermove", { clientX: 300, clientY: 300 });
    ptr(window, "pointerup", { clientX: 300, clientY: 300 });
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
  });
  test("each way back docks it: Put back, the side tab, a double click on the header", async () => {
    render(<Lab />);
    const float = () => fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    const docked = () => expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    float(); fireEvent.click(screen.getByRole("button", { name: "Put the agent back in the page" })); docked();
    float(); fireEvent.click(within(screen.getByTestId("agent-away")).getByRole("button")); docked();
    float(); fireEvent.doubleClick(screen.getByTestId("agent-head")); docked();
    await settle();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Float the agent over the page" }));
  });
  test("it sizes from its edges (pointer only)", () => {
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    const col = screen.getByTestId("agent-column");
    const w0 = parseInt(col.style.width, 10);
    const east = col.querySelector('[data-edge="e"]');
    ptr(east, "pointerdown", { clientX: 800, clientY: 300 });
    ptr(window, "pointermove", { clientX: 760, clientY: 300 });
    ptr(window, "pointerup", { clientX: 760, clientY: 300 });
    expect(parseInt(col.style.width, 10)).toBe(Math.max(320, w0 - 40));
  });
  test("a typed draft and the run stay through float and back", () => {
    render(<Lab turns={[{ id: 1, you: "refund $5", text: "Done" }]} />);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "half typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    fireEvent.click(screen.getByRole("button", { name: "Put the agent back in the page" }));
    expect(screen.getByTestId("composer-input")).toHaveValue("half typed");
    expect(screen.getByText("refund $5")).toBeInTheDocument();
  });
});

describe("own window", () => {
  test("pop-out holds the same column (one tree): the side tab takes focus, the window follows theme and text size and is titled", async () => {
    document.documentElement.setAttribute("data-theme", "dark");
    const sheet = document.createElement("style"); sheet.setAttribute("data-test-sheet", "1"); sheet.textContent = ".agentcol{color:red}"; document.head.appendChild(sheet);
    const fw = fakeWindow();
    const open = vi.spyOn(window, "open").mockImplementation(() => fw);
    const sent = vi.fn();
    render(<Lab onSubmit={sent} />);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "kept" } });
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    expect(open).toHaveBeenCalledOnce();
    const inWin = within(fw.document.body);
    expect(fw.document.body.contains(inWin.getByTestId("agent-column"))).toBe(true); // jest-dom matchers reject nodes adopted from the page's realm
    expect(screen.queryByTestId("agent-column")).toBeNull();
    expect(inWin.getByTestId("composer-input").value).toBe("kept");
    expect(document.activeElement).toBe(within(screen.getByTestId("agent-away")).getByRole("button"));
    expect(screen.getByTestId("agent-away")).toHaveTextContent("In its own window");
    expect(screen.getByTestId("agent-place-announce")).toHaveTextContent("The agent is in its own window");
    expect(fw.document.title).toContain("Refund agent");
    expect(fw.document.title).toContain("Refund lab");
    expect(fw.document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect([...fw.document.head.querySelectorAll("style")].some((s) => s.textContent.includes(".agentcol{color:red}"))).toBe(true);
    // theme and stylesheets that change after the window opened follow it
    act(() => { document.documentElement.setAttribute("data-theme", "light"); document.documentElement.style.fontSize = "125%"; });
    await settle();
    expect(fw.document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(fw.document.documentElement.style.fontSize).toBe("125%");
    const late = document.createElement("style"); late.setAttribute("data-test-sheet", "2"); late.textContent = ".late{}";
    act(() => { document.head.appendChild(late); });
    await settle();
    expect([...fw.document.head.querySelectorAll("style")].some((s) => s.textContent.includes(".late{}"))).toBe(true);
    // a prompt sent in the window reaches the lab (one state)
    fireEvent.submit(inWin.getByTestId("composer-input").closest("form"));
    expect(sent).toHaveBeenCalledWith("kept");
  });
  test("closing the window brings the agent back docked, with the conversation; Put back in the window closes it", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab turns={[{ id: 1, you: "refund $5", text: "Done" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    act(() => fw.close());
    await settle();
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
    expect(screen.getByText("refund $5")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-away")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Float the agent over the page" }));
    const fw2 = fakeWindow();
    window.open.mockImplementation(() => fw2);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    fireEvent.click(within(fw2.document.body).getByRole("button", { name: "Put the agent back in the page" }));
    await settle();
    expect(fw2.closed).toBe(true);
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
  });
  test("the window closed during a hold and a run: the column comes back docked with the approval card and the working turn", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab status="held" beat={card()} turns={[{ id: 1, you: "refund $5", text: "Done" }, { id: 2, you: "refund $9", working: true }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    expect(fw.document.body.contains(within(fw.document.body).getByTestId("b"))).toBe(true);
    act(() => fw.close());
    await settle();
    const col = screen.getByTestId("agent-column");
    expect(within(col).getByTestId("b")).toBeInTheDocument();
    expect(within(col).getByText("refund $9")).toBeInTheDocument();
    expect(within(col).getByTestId("ping-spinner")).toBeInTheDocument();
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Waiting for approval");
  });
  test("in its own window the column follows that window: its resize, and scrolling the newest reply into it", async () => {
    const fw = fakeWindow();
    const view = fw.document.defaultView;
    const add = vi.spyOn(view, "addEventListener");
    view.scrollBy = vi.fn();
    const pageScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    vi.spyOn(window, "open").mockImplementation(() => fw);
    const box = function () {
      return this.classList?.contains("turn") ? { top: 500, bottom: 3000, height: 2500, left: 0, right: 400, width: 400 } : { top: 0, bottom: 0, height: 0, left: 0, right: 0, width: 0 };
    };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(box);
    vi.spyOn(view.HTMLElement.prototype, "getBoundingClientRect").mockImplementation(box); // the window's own realm
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    expect(add.mock.calls.some(([type]) => type === "resize")).toBe(true);
    fireEvent.change(within(fw.document.body).getByTestId("composer-input"), { target: { value: "hi" } });
    fireEvent.submit(within(fw.document.body).getByTestId("composer-input").closest("form"));
    await settle();
    expect(view.scrollBy).toHaveBeenCalled();
    expect(pageScroll).not.toHaveBeenCalled();
  });
  test("a Beat in the window reads that window's focus: a press inside the card is not taken back to the card", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    function Held() {
      const [phase, setPhase] = useState("pending");
      return (
        <AgentRunLayout agent={<AgentColumn agent={agent} status="held" beat={<Beat title="Approve?" phase={phase} onDeny={() => Promise.resolve()} onApprove={() => { setPhase("granted"); return Promise.resolve(); }} />} />} evidence={ev()} />
      );
    }
    render(<Held />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    const deny = within(fw.document.body).getByTestId("beat-deny");
    act(() => { deny.focus(); });
    expect(fw.document.activeElement).toBe(deny);
    fireEvent.click(within(fw.document.body).getByTestId("beat-approve"));
    await settle();
    expect(fw.document.activeElement).toBe(deny);
  });
  test("one window per lab per tab: a second pop-out reuses the window name", async () => {
    const fw = fakeWindow();
    const open = vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab labId="/lab/" />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle(); act(() => fw.close()); await settle();
    window.open.mockImplementation(() => fakeWindow());
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    expect(open.mock.calls[0][1]).toBe(open.mock.calls[1][1]);
    expect(open.mock.calls[0][1]).toMatch(/^agent-/);
  });
  test("pop-ups blocked: the agent stays and a status line that stays says to allow pop-ups, until the next action", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    const note = screen.getByTestId("agent-place-note");
    expect(note).toHaveAttribute("role", "status");
    expect(note).toHaveTextContent(/allow pop-ups/i);
    // A desktop failure notice owns a full row rather than squeezing Agent and Evidence sideways.
    expect(note).toHaveClass("agentcol-note");
    expect(work()).toHaveClass("agent-run--two-column");
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(screen.getByTestId("agent-place-note")).toHaveTextContent(/allow pop-ups/i);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    expect(screen.queryByTestId("agent-place-note")).toBeNull();
  });
  test("pop-ups blocked: the line goes at the next action, such as a Send", async () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    expect(screen.getByTestId("agent-place-note")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "hi" } });
    fireEvent.keyDown(screen.getByTestId("composer-input"), { key: "Enter" });
    fireEvent.click(screen.getByTestId("composer-send"));
    await settle();
    expect(screen.queryByTestId("agent-place-note")).toBeNull();
  });
  test("a drag past the browser's edge opens the window; blocked, the line also points to the pop-out button", () => {
    vi.spyOn(window, "open").mockImplementation(() => null);
    render(<Lab />);
    const head = screen.getByTestId("agent-head");
    ptr(head, "pointerdown", { clientX: 100, clientY: 100 });
    ptr(window, "pointermove", { clientX: 50, clientY: 100 });
    ptr(window, "pointermove", { clientX: 0, clientY: 100 });
    ptr(window, "pointerup", { clientX: 0, clientY: 100 });
    expect(window.open).toHaveBeenCalledOnce();
    expect(screen.getByTestId("agent-place-note")).toHaveTextContent(/pop-out button/i);
  });
  test("closing or reloading the page closes the window with it", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    act(() => { window.dispatchEvent(new Event("pagehide")); });
    expect(fw.closed).toBe(true);
  });
  test("a true modal in the page makes Send, the prompts and Start over in the window aria-disabled with its reason", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab turns={[{ id: 1, you: "refund $5", text: "Done" }]} extra={{ chips: { label: "Try one", items: [{ id: "a", text: "refund $9", onPick: () => {} }] } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    const modal = document.createElement("div");
    modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true"); modal.setAttribute("aria-label", "Real or mock");
    act(() => { document.body.appendChild(modal); });
    await settle();
    const w = within(fw.document.body);
    fireEvent.change(w.getByTestId("composer-input"), { target: { value: "x" } });
    const send = w.getByTestId("composer-send");
    expect(send.getAttribute("aria-disabled")).toBe("true");
    expect(fw.document.getElementById(send.getAttribute("aria-describedby")).textContent).toContain("Real or mock");
    expect(w.queryByTestId("start-over")).toBeNull();
    w.getAllByRole("button", { name: /refund \$9/ }).forEach((b) => expect(b.getAttribute("aria-disabled")).toBe("true"));
    act(() => modal.remove());
    await settle();
    expect(w.getByTestId("composer-send").hasAttribute("aria-disabled")).toBe(false);
    modal.remove();
  });
});

describe("a person's decision is never hidden", () => {
  test("held while floating: the card shows, the side tab says Held in its name, and Answer docks it and focuses the card", async () => {
    render(<Lab status="held" beat={card()} />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    expect(screen.getByTestId("b")).toBeVisible();
    const tab = within(screen.getByTestId("agent-away")).getByRole("button");
    expect(tab).toHaveAccessibleName(/Put the agent back\. Held/);
    expect(tab).toHaveTextContent("Held");
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    expect(document.activeElement).toBe(screen.getByTestId("b"));
  });
  test("held in its own window: the card is there and Answer focuses it in the window", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab status="held" beat={card()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    expect(within(screen.getByTestId("agent-away")).getByRole("button")).toHaveAccessibleName(/Held/);
    fireEvent.click(screen.getByTestId("evidence-fullscreen"));
    fireEvent.click(screen.getByText("Answer"));
    await settle();
    expect(fw.document.activeElement).toBe(within(fw.document.body).getByTestId("b"));
    expect(fw.focus).toHaveBeenCalled();
  });
});

describe("Story and takes", () => {
  const story = (on) => act(() => { window.dispatchEvent(new CustomEvent("story:view", { detail: { on } })); });
  test("Story docks a floating agent, uses the default width, makes float and pop-out unavailable, and gives the width back after", () => {
    localStorage.setItem("agent-run.width:/lab/", "600");
    render(<Lab labId="/lab/" />);
    expect(agentW()).toBe("600px");
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    story(true);
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    expect(agentW()).toBe("529px"); // default ratio, not the remembered 600px
    expect(screen.getByRole("button", { name: "Float the agent over the page" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Open the agent in its own window" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    story(false);
    expect(agentW()).toBe("600px");
    expect(localStorage.getItem("agent-run.width:/lab/")).toBe("600");
  });
  test("Story closes the agent's window and docks it", async () => {
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    story(true);
    await settle();
    expect(fw.closed).toBe(true);
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
  });
  test("a take (agent-run:take) docks a floating agent, closes its window and uses the default width while it runs", async () => {
    const take = (on) => act(() => { window.dispatchEvent(new CustomEvent("agent-run:take", { detail: { on } })); });
    localStorage.setItem("agent-run.width:/lab/", "600");
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab labId="/lab/" />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    take(true);
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    expect(agentW()).toBe("529px"); // a take uses the default ratio too
    expect(screen.getByRole("button", { name: "Open the agent in its own window" })).toHaveAttribute("aria-disabled", "true");
    take(false);
    expect(agentW()).toBe("600px");
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    take(true);
    await settle();
    expect(fw.closed).toBe(true);
  });
});

describe("narrow screens (under 900px)", () => {
  const media = (wide) => {
    const ls = new Set();
    const mq = { matches: wide, media: "(min-width: 900px)", addEventListener: (_, f) => ls.add(f), removeEventListener: (_, f) => ls.delete(f) };
    window.matchMedia = () => mq;
    return (next) => act(() => { mq.matches = next; ls.forEach((f) => f({ matches: next })); });
  };
  test("docked only: no float, no pop-out, no resize bar", () => {
    media(false);
    render(<Lab />);
    expect(screen.queryByRole("button", { name: "Float the agent over the page" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open the agent in its own window" })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(agentW()).toBe("");
    expect(work()).not.toHaveClass("agent-run--two-column");
    expect(work()).not.toHaveAttribute("data-agent-sized");
    ptr(screen.getByTestId("agent-head"), "pointerdown", { clientX: 10, clientY: 10 });
    ptr(window, "pointermove", { clientX: 200, clientY: 200 });
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
  });
  test("a floating agent docks when the page narrows; a window stays open", async () => {
    const narrow = media(true);
    const fw = fakeWindow();
    vi.spyOn(window, "open").mockImplementation(() => fw);
    render(<Lab />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    narrow(false);
    expect(screen.getByTestId("agent-column")).not.toHaveClass("agentcol--floating");
    narrow(true);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    narrow(false);
    await settle();
    expect(fw.closed).toBe(false);
    expect(fw.document.body.contains(within(fw.document.body).getByTestId("agent-column"))).toBe(true);
  });
});

describe("long names", () => {
  test("the side tab puts the status chip first, so a long name cannot push it out of sight", () => {
    render(<AgentRunLayout agent={<AgentColumn agent={{ name: "A".repeat(60) }} status="running" />} evidence={ev()} />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    const button = within(screen.getByTestId("agent-away")).getByRole("button");
    const kids = [...button.children].filter((n) => n.textContent.trim());
    expect(kids[0]).toHaveTextContent("Running");
    expect(button).toHaveTextContent("A".repeat(60));
  });
});

describe("placement does not re-render the evidence", () => {
  test("a float drag re-renders the agent column, never the evidence column's fold consumers", () => {
    let renders = 0;
    function Probe() { useAgentFold(); renders += 1; return <div data-testid="probe" />; }
    render(<AgentRunLayout agent={<AgentColumn agent={agent} />} evidence={<Probe />} />);
    const before = renders;
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    const head = screen.getByTestId("agent-head");
    ptr(head, "pointerdown", { clientX: 100, clientY: 20 });
    for (let i = 1; i <= 5; i += 1) ptr(window, "pointermove", { clientX: 100 + i * 20, clientY: 40 });
    ptr(window, "pointerup", { clientX: 200, clientY: 40 });
    expect(renders).toBe(before);
  });
});

describe("opt-in safety", () => {
  test("an AgentColumn used without the layout still renders, with no float or window controls", () => {
    render(<AgentColumn agent={agent} />);
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Float the agent over the page" })).toBeNull();
  });
});
