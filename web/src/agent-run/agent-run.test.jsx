import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import AgentColumn from "./AgentColumn";
import EvidenceColumn from "./EvidenceColumn";
import TokensView from "./TokensView";
import { useRevealedHops } from "./useRevealedHops";
import CopyButton from "./CopyButton";
import { nowOf } from "./nowLine";
import { tryNext } from "./tryNext";
import { governanceOf } from "./governance";
import { isParked } from "./smartScroll";
import { runToJson, saveRun, REVOKE_MS } from "./runFile";
import { UC1_RUN, UC1_DENY_RUN } from "../evidence/fixtures";

// React Flow (Topology) measures the DOM; jsdom has no layout, so give it the few browser APIs it reads.
class RO { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = globalThis.ResizeObserver || RO;
globalThis.DOMMatrixReadOnly = globalThis.DOMMatrixReadOnly || class { constructor() { this.m22 = 1; } };
Object.defineProperties(HTMLElement.prototype, { offsetWidth: { configurable: true, get() { return 200; } }, offsetHeight: { configurable: true, get() { return 80; } } });

// the lab passes its own pinned JsonPane; the tests use a stand-in that only proves the claims reach it
const JsonView = ({ value, label, hot }) => <div data-testid={`json-${label.split(":")[0].toLowerCase()}`} data-hot={(hot || []).join(",")}>{JSON.stringify(value)}</div>;
const agent = { initials: "AI", name: "Test agent", actingFor: "Alex · Acme" };
afterEach(cleanup);

describe("AgentColumn", () => {
  test("starter first, then the turns; the header says who and the status in words", () => {
    const { rerender } = render(<AgentColumn agent={agent} starter={{ title: "Test agent at Acme", blurb: "Type something." }} status="idle" />);
    expect(screen.getByTestId("starters")).toHaveTextContent("Test agent at Acme");
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Ready");
    rerender(<AgentColumn agent={agent} status="waiting" turns={[{ id: 1, you: "hello", who: "Agent", text: "hi there", outcome: "PERMIT" }]} />);
    expect(screen.queryByTestId("starters")).toBeNull();
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("hi there");
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Waiting for you");
    for (const [s, w] of [["handoff", "Ready to hand off"], ["refused", "Refused"], ["held", "Waiting for approval"], ["done", "Done"], ["running", "Running"]]) {
      rerender(<AgentColumn agent={agent} status={s} />);
      expect(screen.getByTestId("agent-status")).toHaveTextContent(w);
    }
  });

  test("the dancing Ping mark shows while the agent works, and goes when it answers", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[{ id: 1, you: "go", working: true }]} />);
    expect(within(screen.getByTestId("turns")).getByRole("status")).toHaveAttribute("aria-label", "Working on it…");
    rerender(<AgentColumn agent={agent} turns={[{ id: 1, you: "go", text: "done", who: "Agent" }]} />);
    expect(screen.queryByTestId("ping-spinner")).toBeNull();
  });

  test("slots: renderTurn replaces the turn, foot replaces the chips", () => {
    render(<AgentColumn agent={agent} turns={[{ id: 7, said: "x" }]} renderTurn={(t) => <li key={t.id} data-testid="my-turn">{t.said}!</li>} foot={<p data-testid="my-foot">prompts</p>} chips={{ label: "Chips", items: [{ id: 1, text: "c", onPick() {} }] }} />);
    expect(screen.getByTestId("my-turn")).toHaveTextContent("x!");
    expect(screen.getByTestId("my-foot")).toBeInTheDocument();
    expect(screen.queryByTestId("wtt")).toBeNull();
  });

  test("chips run their pick; a pressed chip says so", () => {
    const pick = vi.fn();
    render(<AgentColumn agent={agent} chips={{ label: "What to type", items: [{ id: "a", text: "One", onPick: pick, pressed: true }] }} />);
    fireEvent.click(screen.getByRole("button", { name: "One" }));
    expect(pick).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "One" })).toHaveAttribute("aria-pressed", "true");
  });

  describe("chat composer", () => {
    const type = (v) => fireEvent.change(screen.getByTestId("composer-input"), { target: { value: v } });
    const key = (k, extra = {}) => fireEvent.keyDown(screen.getByTestId("composer-input"), { key: k, ...extra });

    test("Enter sends the text once and clears the box; empty or running sends nothing", () => {
      const send = vi.fn();
      const { rerender } = render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit: send }} />);
      expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
      fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
      expect(send).not.toHaveBeenCalled();
      type("  pay Sam  ");
      fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith("  pay Sam  ");
      expect(screen.getByTestId("composer-input")).toHaveValue("");
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit: send, running: true }} />);
      type("again");
      fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
      expect(send).toHaveBeenCalledTimes(1);
    });

    test("maxLength reaches the input", () => {
      render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, maxLength: 400 }} />);
      expect(screen.getByTestId("composer-input")).toHaveAttribute("maxlength", "400");
    });

    test("Up and Down walk the prompts used before; Down past the newest restores the draft", () => {
      const turns = [{ id: 1, you: "first" }, { id: 2, you: "second" }, { id: 3, you: "second" }, { id: 4, you: "third" }];
      render(<AgentColumn agent={agent} turns={turns} composer={{ kind: "chat", onSubmit() {} }} />);
      type("half typed");
      key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("third");
      key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("second"); // the repeat in a row is one entry
      key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("first");
      key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("first"); // the oldest stays
      key("ArrowDown"); expect(screen.getByTestId("composer-input")).toHaveValue("second");
      key("ArrowDown"); expect(screen.getByTestId("composer-input")).toHaveValue("third");
      key("ArrowDown"); expect(screen.getByTestId("composer-input")).toHaveValue("half typed");
      key("ArrowDown"); expect(screen.getByTestId("composer-input")).toHaveValue("half typed"); // nothing newer
    });

    test("history comes from composer.history when the lab keeps it; turns with said work too; modifiers and an empty history do nothing", () => {
      const { rerender } = render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {} }} />);
      key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("");
      rerender(<AgentColumn agent={agent} turns={[{ id: 1, said: "from said" }]} composer={{ kind: "chat", onSubmit() {} }} />);
      key("ArrowUp", { shiftKey: true }); expect(screen.getByTestId("composer-input")).toHaveValue("");
      key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("from said");
      rerender(<AgentColumn agent={agent} turns={[{ id: 1, said: "ignored" }]} composer={{ kind: "chat", onSubmit() {}, history: ["kept by the lab"] }} />);
      key("ArrowUp"); key("ArrowUp"); expect(screen.getByTestId("composer-input")).toHaveValue("kept by the lab");
    });

    test("typing after recalling a prompt leaves the walk (Down no longer moves)", () => {
      render(<AgentColumn agent={agent} turns={[{ id: 1, you: "one" }, { id: 2, you: "two" }]} composer={{ kind: "chat", onSubmit() {} }} />);
      key("ArrowUp"); type("two edited");
      key("ArrowDown"); expect(screen.getByTestId("composer-input")).toHaveValue("two edited");
    });

    test("controlled composer: history and the drop-down go through onChange", () => {
      const change = vi.fn();
      render(<AgentColumn agent={agent} turns={[{ id: 1, you: "old" }]} composer={{ kind: "chat", value: "now", onChange: change, onSubmit() {} }} />);
      key("ArrowUp"); expect(change).toHaveBeenCalledWith("old");
    });

    test("the drop-down lists the prompts for the selected use case and fills the box without sending", () => {
      const send = vi.fn();
      render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit: send, suggestions: { label: "Prompts for UC12", items: [{ id: "a", text: "Show my balance" }, { id: "b", text: "What do I have?" }] } }} />);
      const sel = screen.getByTestId("prompt-suggestions");
      expect(within(sel).getAllByRole("option").map((o) => o.textContent)).toEqual(["Prompts for UC12", "Show my balance", "What do I have?"]);
      fireEvent.change(sel, { target: { value: "b" } });
      expect(screen.getByTestId("composer-input")).toHaveValue("What do I have?");
      expect(send).not.toHaveBeenCalled();
    });

    test("no drop-down when the use case has no prompts", () => {
      render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, suggestions: { label: "x", items: [] } }} />);
      expect(screen.queryByTestId("prompt-suggestions")).toBeNull();
    });
  });

  test("run composer: one Run button; off while running or held, with the reason, and still focusable", () => {
    const run = vi.fn();
    const { rerender } = render(<AgentColumn agent={agent} composer={{ kind: "run", label: "Run use case", onSubmit: run }} />);
    fireEvent.click(screen.getByRole("button", { name: "Run use case" }));
    expect(run).toHaveBeenCalledTimes(1);
    rerender(<AgentColumn agent={agent} composer={{ kind: "run", onSubmit: run, running: true }} />);
    const btn = screen.getByTestId("composer-run");
    expect(btn).toHaveAttribute("aria-disabled", "true");
    expect(document.getElementById(btn.getAttribute("aria-describedby"))).toHaveTextContent("A run is in progress.");
    fireEvent.click(btn);
    expect(run).toHaveBeenCalledTimes(1);
    btn.focus(); expect(document.activeElement).toBe(btn);
    rerender(<AgentColumn agent={agent} composer={{ kind: "run", onSubmit: run, disabled: true, disabledReason: "Approve or decline first." }} />);
    expect(document.getElementById(screen.getByTestId("composer-run").getAttribute("aria-describedby"))).toHaveTextContent("Approve or decline first.");
    rerender(<AgentColumn agent={agent} composer={{ kind: "run", onSubmit: run }} />);
    expect(screen.getByTestId("composer-run")).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("composer-run")).not.toHaveAttribute("aria-describedby");
  });

  test("Send says why it is unavailable (aria-describedby), stays focusable, and the reason goes away when it works", () => {
    const { rerender } = render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {} }} />);
    const send = () => screen.getByTestId("composer-send");
    expect(document.getElementById(send().getAttribute("aria-describedby"))).toHaveTextContent("Type a message to send.");
    send().focus(); expect(document.activeElement).toBe(send());
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "hi" } });
    expect(send()).not.toHaveAttribute("aria-disabled");
    expect(send()).not.toHaveAttribute("aria-describedby");
    rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, running: true }} />);
    expect(document.getElementById(send().getAttribute("aria-describedby"))).toHaveTextContent("The agent is working. Wait for its answer.");
  });
});

describe("EvidenceColumn", () => {
  const props = { hops: UC1_RUN, shown: UC1_RUN, selected: 4, onSelect() {}, started: true, JsonView };

  test("four views as chips, Sequence first; the chips switch the view and the step detail stays", () => {
    render(<EvidenceColumn {...props} />);
    const tabs = within(screen.getByTestId("evidence-tabs")).getAllByRole("button").map((b) => b.textContent);
    expect(tabs).toEqual(["Sequence", "Movie reel", "Topology", "Tokens"]);
    expect(screen.getByTestId("evtab-sequence")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("sequence-view")).toBeInTheDocument();
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("tokens-view")).toBeInTheDocument();
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("evtab-topology"));
    expect(screen.getByTestId("topology-canvas")).toBeInTheDocument();
  });

  test("Movie reel as a view is the reel (no second strip under it); other views have the one-row strip", () => {
    render(<EvidenceColumn {...props} defaultView="reel" />);
    expect(document.querySelectorAll(".rl").length).toBe(1);
    fireEvent.click(screen.getByTestId("evtab-sequence"));
    expect(document.querySelectorAll(".rl").length).toBe(1);
    expect(document.querySelector(".reel-vertical")).not.toBeNull();
  });

  test("controlled view: the lab owns it (Quick Config); null shows the no-view message", () => {
    const onView = vi.fn();
    const { rerender } = render(<EvidenceColumn {...props} view="reel" onView={onView} />);
    expect(screen.getByTestId("evtab-reel")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(onView).toHaveBeenCalledWith("tokens");
    expect(screen.getByTestId("evtab-reel")).toHaveAttribute("aria-pressed", "true"); // nothing moved until the lab says so
    rerender(<EvidenceColumn {...props} view={null} onView={onView} />);
    expect(screen.getByTestId("no-view")).toBeInTheDocument();
  });

  test("views limits the chips; Tokens is not offered without a JsonPane", () => {
    const { rerender } = render(<EvidenceColumn {...props} views={["sequence", "topology"]} />);
    expect(screen.queryByTestId("evtab-reel")).toBeNull();
    rerender(<EvidenceColumn {...props} JsonView={undefined} />);
    expect(screen.queryByTestId("evtab-tokens")).toBeNull();
  });

  test("slots: the lab's own view, lead, header extra, count, children and replace", () => {
    const { rerender } = render(<EvidenceColumn {...props} viewContent={{ topology: <p data-testid="my-topology">mine</p> }} view="topology" lead={<p data-testid="lead">go deeper</p>}
      headerExtra={<button type="button">Full page</button>} count="UC1 · 8 hops" hint="Click a step"><p data-testid="kept">the lab's panel</p></EvidenceColumn>);
    expect(screen.getByTestId("my-topology")).toBeInTheDocument();
    expect(screen.getByTestId("lead")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Full page" })).toBeInTheDocument();
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("UC1 · 8 hops");
    expect(screen.getByTestId("kept")).toBeInTheDocument();
    rerender(<EvidenceColumn {...props} replace={<p data-testid="summary">hand-off summary</p>}><p data-testid="kept">the lab's panel</p></EvidenceColumn>);
    expect(screen.getByTestId("summary")).toBeInTheDocument();
    expect(screen.queryByTestId("evidence-tabs")).toBeNull();
    expect(screen.getByTestId("kept")).toBeInTheDocument();
  });

  test("a hint shows while no hop is selected; the dancing mark shows while the run arrives; the banner says the outcome in words", () => {
    render(<EvidenceColumn {...props} selected={null} hint="Click a step for its detail" working decision={{ outcome: "DENY", text: "Nothing reached the tool." }} />);
    expect(screen.getByText("Click a step for its detail")).toBeInTheDocument();
    expect(within(screen.getByTestId("evidence-column")).getByTestId("ping-spinner")).toHaveAttribute("aria-label", "Drawing the run…");
    expect(screen.getByTestId("decision")).toHaveTextContent("REFUSED");
  });

  test("nothing run yet: lanes are drawn from the whole run, no empty-state text, the count says so", () => {
    render(<EvidenceColumn hops={UC1_RUN} shown={[]} selected={null} onSelect={() => {}} started={false} JsonView={JsonView} />);
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("nothing run yet");
    expect(screen.queryByTestId("sequence-empty")).toBeNull();
  });
});

describe("TokensView", () => {
  test("empty until a token is issued", () => {
    render(<TokensView shown={[]} selected={null} onSelect={() => {}} JsonView={JsonView} />);
    expect(screen.getByTestId("tokens-empty")).toBeInTheDocument();
  });
  test("the chain in order, and the exchange's claim diff through the lab's JsonPane with the changed claims marked", () => {
    const pick = vi.fn();
    render(<TokensView shown={UC1_RUN} selected={4} onSelect={pick} JsonView={JsonView} />);
    expect([...screen.getByLabelText("Tokens issued in this run, in order").querySelectorAll(".tk-chip__t b")].map((n) => n.textContent)).toEqual(["User token", "Agent token", "Delegated token"]);
    expect(screen.getByTestId("tokens-changed")).toHaveTextContent("aud, scope, client_id, act, azp");
    expect(screen.getByTestId("json-before").dataset.hot).toBe("aud,scope,client_id,act,azp");
    expect(screen.getByTestId("json-after")).toHaveTextContent("concierge-agent");
    fireEvent.click(within(screen.getByLabelText("Tokens issued in this run, in order")).getAllByRole("button")[0]);
    expect(pick).toHaveBeenCalledWith(1);
  });
  test("a refused run shows only the tokens that were issued", () => {
    render(<TokensView shown={UC1_DENY_RUN} selected={5} onSelect={() => {}} JsonView={JsonView} />);
    expect(within(screen.getByLabelText("Tokens issued in this run, in order")).getAllByRole("button")).toHaveLength(3);
  });
});

describe("useRevealedHops", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("MODE", "development"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const held = UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h));

  test("a new run plays from the first hop, one at a time, and stops at the end", () => {
    const { result } = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "a", intervalMs: 100 }));
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(300); });
    expect(result.current.revealed).toBe(4);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current.revealed).toBe(UC1_RUN.length);
    expect(result.current.playing).toBe(false);
    expect(result.current.done).toBe(true);
  });
  test("a new run key starts over; an empty run shows nothing", () => {
    const { result, rerender } = renderHook((p) => useRevealedHops(p), { initialProps: { hops: UC1_RUN, runKey: "a", intervalMs: 100 } });
    act(() => { vi.advanceTimersByTime(2000); });
    rerender({ hops: UC1_DENY_RUN, runKey: "b", intervalMs: 100 });
    expect(result.current.revealed).toBe(1);
    rerender({ hops: [], runKey: "c", intervalMs: 100 });
    expect(result.current.shown).toEqual([]);
    expect(result.current.done).toBe(false);
  });
  test("a held hop pauses the reveal; answering it (same run, new hops) carries on from there", () => {
    const { result, rerender } = renderHook((p) => useRevealedHops(p), { initialProps: { hops: held, runKey: "a", intervalMs: 100 } });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.revealed).toBe(6);
    expect(result.current.held).toBe(true);
    expect(result.current.playing).toBe(false);
    expect(result.current.done).toBe(false);
    rerender({ hops: UC1_RUN, runKey: "a", intervalMs: 100 });
    expect(result.current.held).toBe(false);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.revealed).toBe(UC1_RUN.length);
    expect(result.current.done).toBe(true);
  });
  test("Play / Replay: toggling at the end replays from the first hop; a hold ignores it", () => {
    const { result } = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "a", intervalMs: 100 }));
    act(() => { vi.advanceTimersByTime(2000); });
    act(() => { result.current.toggle(); });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(true);
    const h = renderHook(() => useRevealedHops({ hops: held, runKey: "a", intervalMs: 100 }));
    act(() => { vi.advanceTimersByTime(3000); });
    act(() => { h.result.current.toggle(); });
    expect(h.result.current.revealed).toBe(6);
  });
  test("test mode and reduced motion show everything at once (up to a hold)", () => {
    vi.stubEnv("MODE", "test");
    const a = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "a" }));
    expect(a.result.current.revealed).toBe(UC1_RUN.length);
    const b = renderHook(() => useRevealedHops({ hops: held, runKey: "a" }));
    expect(b.result.current.revealed).toBe(6);
    expect(b.result.current.held).toBe(true);
  });
});

// ---- the seven "every agent has" features (owner 2026-11-28) ----------------------------------------------------------------------------------------

describe("1. the Now line", () => {
  const live = (over) => ({ shown: UC1_RUN.slice(0, 3), total: 8, playing: true, held: false, done: false, last: UC1_RUN[2], ...over });
  test("nothing run, nothing said", () => { expect(nowOf({ shown: [], total: 0, last: null })).toBeNull(); expect(nowOf(null)).toBeNull(); });
  test("working: the step and the engine's own words; a running step is not announced to a screen reader", () => {
    const n = nowOf(live());
    expect(n).toMatchObject({ state: "working", word: "Now", announce: "" });
    expect(n.text).toBe("Step 3 of 8: concierge-agent gets its own token");
  });
  test("held, paused, done and stopped each say so, and the terminal ones are announced", () => {
    expect(nowOf(live({ playing: false, held: true }))).toMatchObject({ state: "held", word: "Waiting" });
    expect(nowOf(live({ playing: false, held: true })).announce).toMatch(/^Waiting: /);
    expect(nowOf(live({ playing: false }))).toMatchObject({ state: "paused", announce: "" });
    const done = nowOf(live({ playing: false, done: true, shown: UC1_RUN, last: UC1_RUN[7] }));
    expect(done).toMatchObject({ state: "done", text: "8 steps ran" });
    expect(done.announce).toBe("Done: 8 steps ran");
    const stopped = nowOf(live({ playing: false, done: true, shown: UC1_DENY_RUN, total: UC1_DENY_RUN.length, last: UC1_DENY_RUN[6] }));
    expect(stopped).toMatchObject({ state: "stopped", word: "Stopped" });
    expect(stopped.text).toMatch(/^at step 5: /);
  });
  test("hops that were not in this path are counted apart, and a long or hostile label is clipped and made visible", () => {
    const skipped = [...UC1_RUN.slice(0, 2), { ...UC1_RUN[2], verdict: "skip" }];
    expect(nowOf(live({ playing: false, done: true, shown: skipped, total: 3, last: skipped[2] })).text).toBe("2 steps ran, 1 not in this path");
    const long = { ...UC1_RUN[0], label: "x".repeat(400) };
    expect(nowOf(live({ shown: [long], last: long, total: 1 })).text.length).toBeLessThan(170);
  });
  test("the column shows the line; only held, done and stopped reach the status region", () => {
    const { rerender } = render(<AgentColumn agent={agent} now={nowOf(live())} />);
    expect(screen.getByTestId("now-line")).toHaveTextContent("Now Step 3 of 8: concierge-agent gets its own token");
    expect(screen.getByTestId("now-announce")).toBeEmptyDOMElement();
    rerender(<AgentColumn agent={agent} now={nowOf(live({ playing: false, done: true, shown: UC1_RUN, last: UC1_RUN[7] }))} />);
    expect(screen.getByTestId("now-announce")).toHaveTextContent("Done: 8 steps ran");
    rerender(<AgentColumn agent={agent} now={null} />);
    expect(screen.queryByTestId("now-line")).toBeNull();
  });
});

describe("2. smart scroll", () => {
  test("isParked: nothing to scroll, at the bottom, or the newest turn has started on screen", () => {
    expect(isParked({ scrollTop: 0, clientHeight: 300, scrollHeight: 300, newestTop: 0 })).toBe(true);
    expect(isParked({ scrollTop: 760, clientHeight: 200, scrollHeight: 1000, newestTop: 900 })).toBe(true);
    expect(isParked({ scrollTop: 0, clientHeight: 200, scrollHeight: 1000, newestTop: 900 })).toBe(false);
    expect(isParked({ scrollTop: 600, clientHeight: 200, scrollHeight: 1000, newestTop: 700 })).toBe(true);
    expect(isParked({ scrollTop: 0, clientHeight: 200, scrollHeight: 1000, newestTop: null })).toBe(false);
  });

  // jsdom has no layout: every .turn is 300px tall, the scroller shows 200px.
  let offsetTop;
  beforeEach(() => { offsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"); Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return this.classList?.contains("turn") ? [...this.parentElement.children].indexOf(this) * 300 : 0; } }); });
  afterEach(() => { if (offsetTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", offsetTop); else delete HTMLElement.prototype.offsetTop; });
  const scroller = () => {
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    let top = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => el.querySelectorAll(".turn").length * 300 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v) => { top = v; } });
    return { el, at: (v) => { top = v; fireEvent.scroll(el); } };
  };
  const mk = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: i + 1, you: `q${i + 1}`, text: `a${i + 1}`, ...extra }));

  test("the scroller is a labelled, keyboard-focusable region", () => {
    render(<AgentColumn agent={agent} turns={mk(1)} />);
    expect(screen.getByRole("region", { name: "Conversation, scrollable" })).toHaveAttribute("tabindex", "0");
  });
  test("a parked visitor follows the newest turn; their own new message always scrolls into view", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(2)} scrollKey="a" />);
    const s = scroller();
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(s.el.scrollTop).toBe(2 * 300 - 112);
    expect(screen.queryByTestId("jump-latest")).toBeNull();
    s.at(0); // scrolled up to read q1
    rerender(<AgentColumn agent={agent} turns={mk(4)} scrollKey="c" />);
    expect(s.el.scrollTop).toBe(3 * 300 - 112); // they sent q4: it comes into view, no pill
    expect(screen.queryByTestId("jump-latest")).toBeNull();
  });
  test("a reply that lands while they read an earlier turn does not move them: a pill says so, and Jump goes to the newest", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" />);
    const s = scroller();
    s.at(0);
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(s.el.scrollTop).toBe(0);
    const pill = screen.getByTestId("jump-latest");
    expect(pill).toHaveTextContent("New reply · Jump to latest");
    fireEvent.click(pill);
    expect(s.el.scrollTop).toBe(2 * 300 - 112);
    expect(screen.queryByTestId("jump-latest")).toBeNull();
    expect(document.activeElement.classList.contains("turn")).toBe(true); // the newest turn, so Tab goes on from there
    expect(document.activeElement).toBe(s.el.querySelector(".turn:last-child"));
  });
  test("a turn the lab adds (a note with no words of the visitor's) while they read counts as new", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" />);
    const s = scroller();
    s.at(0);
    rerender(<AgentColumn agent={agent} turns={[...mk(3), { id: 99, status: "note", text: "Back from a2a-lab" }]} scrollKey="a" renderTurn={(t) => <li key={t.id} className="turn">{t.text || t.you}</li>} />);
    expect(screen.getByTestId("jump-latest")).toHaveTextContent("1 new · Jump to latest");
    s.at(4 * 300); // they scroll to the bottom by hand: the pill goes
    expect(screen.queryByTestId("jump-latest")).toBeNull();
  });
  test("Reset (no turns) clears the pill and follows again", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" />);
    scroller().at(0);
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(screen.getByTestId("jump-latest")).toBeInTheDocument();
    rerender(<AgentColumn agent={agent} turns={[]} scrollKey="c" starter={{ title: "t", blurb: "b" }} />);
    expect(screen.queryByTestId("jump-latest")).toBeNull();
  });
});

describe("3. try next", () => {
  const items = [
    { id: 1, text: "Show my balance", onPick() {} }, { id: 2, text: "Pay Sam 200", onPick() {} },
    { id: 3, text: "Move 50,000 abroad", stops: true, onPick() {} }, { id: 4, text: "Wire with no consent", outcome: "DENY", onPick() {} },
  ];
  test("pure: tried prompts drop out (case and spacing ignored), cases that stop are their own group, nothing is lost", () => {
    const g = tryNext({ items, used: ["  show   MY balance "] });
    expect(g.fresh.map((i) => i.id)).toEqual([2]);
    expect(g.stops.map((i) => i.id)).toEqual([3, 4]);
    expect(g.triedCount).toBe(1);
    expect(tryNext({ items, used: ["show my balance"], showAll: true }).fresh.map((i) => i.id)).toEqual([1, 2]);
    expect(tryNext({ items, used: items.map((i) => i.text) })).toMatchObject({ fresh: [], stops: [], allTried: true, triedCount: 4 });
    expect(tryNext({ items: [], used: [] }).allTried).toBe(false);
  });
  test("first visit: the old label and every chip, the stop cases in their own group", () => {
    render(<AgentColumn agent={agent} chips={{ label: "What to type", items }} />);
    expect(screen.getByTestId("wtt-label")).toHaveTextContent("What to type");
    expect(within(screen.getByTestId("wtt")).getAllByRole("button")).toHaveLength(2);
    expect(screen.getByTestId("wtt-stops-label")).toHaveTextContent("Try a case that stops");
    expect(within(screen.getByTestId("wtt-stops")).getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByTestId("wtt-show-all")).toBeNull();
  });
  test("after a prompt is used the label says Try next and the chip is gone, until Show all brings it back", () => {
    render(<AgentColumn agent={agent} turns={[{ id: 1, you: "Show my balance", text: "x" }]} chips={{ label: "What to type", items }} />);
    expect(screen.getByTestId("wtt-label")).toHaveTextContent("Try next");
    expect(screen.queryByRole("button", { name: "Show my balance" })).toBeNull();
    fireEvent.click(screen.getByTestId("wtt-show-all"));
    expect(screen.getByRole("button", { name: "Show my balance" })).toBeInTheDocument();
    expect(screen.getByTestId("wtt-label")).toHaveTextContent("What to type");
    expect(screen.getByTestId("wtt-show-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("wtt-show-all")).toHaveTextContent("Show all (1 tried)"); // the label does not change with the state: aria-pressed says it
    fireEvent.click(screen.getByTestId("wtt-show-all"));
    expect(screen.queryByRole("button", { name: "Show my balance" })).toBeNull();
  });
  test("everything tried: it says so and Show all still works; the lab's own history counts too", () => {
    render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, history: items.map((i) => i.text) }} chips={{ label: "What to type", items }} />);
    expect(screen.getByTestId("wtt-all-tried")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("wtt-show-all"));
    expect(within(screen.getByTestId("wtt")).getAllByRole("button")).toHaveLength(2);
  });
  test("chips.tryNext = false keeps every chip (runner use cases are run again on purpose); a pick still runs", () => {
    const pick = vi.fn();
    render(<AgentColumn agent={agent} turns={[{ id: 1, you: "Show my balance" }]} chips={{ label: "Use cases", tryNext: false, items: [{ id: 1, text: "Show my balance", onPick: pick }] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Show my balance" }));
    expect(pick).toHaveBeenCalled();
    expect(screen.queryByTestId("wtt-show-all")).toBeNull();
  });
});

describe("4. save run and replay", () => {
  const props = { hops: UC1_RUN, shown: UC1_RUN, selected: 4, onSelect() {}, started: true, JsonView };
  test("runToJson: plain data only (no React nodes, no functions), the hops untouched", () => {
    const text = runToJson({ turns: [{ id: 1, you: "hi", who: "Agent", text: "ok", outcome: "PERMIT", extra: <b>node</b>, onPick() {} }, { said: "from said" }], hops: UC1_RUN });
    const d = JSON.parse(text);
    expect(d.format).toBe("agent-run/1");
    expect(d.turns[0]).toEqual({ you: "hi", who: "Agent", text: "ok", outcome: "PERMIT" });
    expect(d.turns[1].you).toBe("from said");
    expect(d.hops).toEqual(JSON.parse(JSON.stringify(UC1_RUN)));
  });
  test("saveRun downloads a .json file named for the hops and frees the URL later, not before the download can start", () => {
    vi.useFakeTimers();
    const made = []; const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () { made.push(this.download); });
    const create = vi.fn(() => "blob:x"); const revoke = vi.fn();
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    saveRun({ turns: [{ you: "hi" }], hops: UC1_RUN });
    expect(made).toEqual(["agent-run-8-hops.json"]);
    expect(create.mock.calls[0][0].type).toBe("application/json");
    vi.advanceTimersByTime(100);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(REVOKE_MS);
    expect(revoke).toHaveBeenCalledWith("blob:x");
    click.mockRestore(); vi.useRealTimers();
  });
  test("Replay and Save stay in the header once a run has started and say why they are off until it is complete", () => {
    const replay = vi.fn();
    const why = (b) => document.getElementById(b.getAttribute("aria-describedby")).textContent;
    const { rerender } = render(<EvidenceColumn {...props} shown={UC1_RUN.slice(0, 3)} onReplay={replay} />);
    for (const id of ["replay-run", "save-run"]) {
      expect(screen.getByTestId(id)).toHaveAttribute("aria-disabled", "true");
      expect(why(screen.getByTestId(id))).toBe("Available when the run is complete.");
    }
    fireEvent.click(screen.getByTestId("replay-run"));
    expect(replay).not.toHaveBeenCalled();
    rerender(<EvidenceColumn {...props} onReplay={replay} />);
    expect(screen.getByTestId("replay-run")).not.toHaveAttribute("aria-disabled");
    fireEvent.click(screen.getByTestId("replay-run"));
    expect(replay).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("save-run")).toHaveTextContent("Save run (JSON)");
    rerender(<EvidenceColumn {...props} />);
    expect(screen.queryByTestId("replay-run")).toBeNull(); // no replay function given: no button
    rerender(<EvidenceColumn {...props} started={false} shown={[]} />);
    expect(screen.queryByTestId("save-run")).toBeNull();
  });
  test("not complete while the run is still arriving (working) or waiting at a hold, even when every hop is shown", () => {
    const held = UC1_RUN.map((h) => (h.n === 8 ? { ...h, verdict: "held" } : h));
    const { rerender } = render(<EvidenceColumn {...props} onReplay={() => {}} working />);
    expect(screen.getByTestId("save-run")).toHaveAttribute("aria-disabled", "true");
    rerender(<EvidenceColumn {...props} hops={held} shown={held} onReplay={() => {}} />);
    expect(screen.getByTestId("save-run")).toHaveAttribute("aria-disabled", "true");
  });
  test("a click on Save writes the turns and the hops it was given", async () => {
    const text = async (blob) => (blob.text ? blob.text() : new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsText(blob); }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const blobs = []; URL.createObjectURL = (b) => { blobs.push(b); return "blob:x"; }; URL.revokeObjectURL = () => {};
    render(<EvidenceColumn {...props} saveTurns={[{ you: "the prompt", text: "the reply", outcome: "PERMIT" }]} />);
    fireEvent.click(screen.getByTestId("save-run"));
    const d = JSON.parse(await text(blobs[0]));
    expect(d.turns).toEqual([{ you: "the prompt", who: null, text: "the reply", outcome: "PERMIT" }]);
    expect(d.hops).toHaveLength(UC1_RUN.length);
    click.mockRestore();
  });
});

describe("5. the copy button", () => {
  afterEach(() => { vi.useRealTimers(); });
  test("copies the words, says Copied, then goes back", async () => {
    vi.useFakeTimers();
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    render(<CopyButton text="the reply" label="Copy reply" />);
    await act(async () => { fireEvent.click(screen.getByTestId("copy-btn")); });
    expect(write).toHaveBeenCalledWith("the reply");
    expect(screen.getByTestId("copy-btn")).toHaveTextContent("Copied");
    expect(screen.getByRole("status")).toHaveTextContent("Copied to the clipboard");
    act(() => { vi.advanceTimersByTime(1600); });
    expect(screen.getByTestId("copy-btn")).toHaveTextContent("Copy reply");
  });
  test("no clipboard: it says Not copied (the original failed silently)", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("no")) } });
    render(<CopyButton text="x" />);
    await act(async () => { fireEvent.click(screen.getByTestId("copy-btn")); });
    expect(screen.getByTestId("copy-btn")).toHaveTextContent("Not copied");
  });
  test("it clears its timer when it goes away", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } });
    const { unmount } = render(<CopyButton text="x" />);
    await act(async () => { fireEvent.click(screen.getByTestId("copy-btn")); });
    expect(vi.getTimerCount()).toBe(1); // the Copied -> Copy timer is pending
    unmount();
    expect(vi.getTimerCount()).toBe(0); // and it is cleared with the button
  });
  test("the button on a reply copies that reply's words and nothing else", async () => {
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    render(<AgentColumn agent={agent} turns={[{ id: 1, you: "q1", text: "first reply", who: "Agent" }, { id: 2, you: "q2", text: "second reply", who: "Agent", governance: { text: "gov text" } }]} />);
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Copy reply" })[1]); });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("second reply");
  });
  test("every reply in the default turn has one, a working turn does not", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", text: "the answer", who: "Agent", outcome: "PERMIT" }]} />);
    expect(screen.getByRole("button", { name: "Copy reply" })).toBeInTheDocument();
    rerender(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", working: true }]} />);
    expect(screen.queryByTestId("copy-btn")).toBeNull();
  });
});

describe("6. the governance line", () => {
  test("a mock run says it was a simulated check, with the tools it covered, and never says Ping", () => {
    const g = governanceOf(UC1_RUN);
    expect(g).toMatchObject({ outcome: "PERMIT", source: "mock", tools: ["get_account_balance"] });
    expect(g.text).toBe("Simulated check (mock gateway and policy): PERMIT · tools covered: get_account_balance");
    expect(g.text).not.toMatch(/Ping/);
  });
  test("a refusal is DENY, a hold is HOLD, a skipped check does not count", () => {
    expect(governanceOf(UC1_DENY_RUN).outcome).toBe("DENY");
    expect(governanceOf(UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h))).outcome).toBe("HOLD");
    expect(governanceOf(UC1_RUN.map((h) => (["gateway-check", "authorize-decision"].includes(h.kind) ? { ...h, verdict: "skip" } : h)))).toBeNull();
  });
  test("only real checks say Ping; a hop that does not say which it is gets the neutral wording; no check hop, no line", () => {
    const real = UC1_RUN.map((h) => ({ ...h, mock: false }));
    expect(governanceOf(real).text).toMatch(/^Ping checked this run: PERMIT/);
    const unknown = UC1_RUN.map(({ mock, ...h }) => h);
    expect(governanceOf(unknown)).toMatchObject({ source: "unknown" });
    expect(governanceOf(unknown).text).toMatch(/^Checked this run: PERMIT/);
    const mixed = UC1_RUN.map((h) => ({ ...h, mock: h.n < 6 ? false : true }));
    expect(governanceOf(mixed).source).toBe("mock");
    expect(governanceOf(UC1_RUN.filter((h) => !["gateway-check", "authorize-decision"].includes(h.kind)))).toBeNull();
    expect(governanceOf([])).toBeNull();
  });
  test("tools are listed once each and capped at six", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ n: i + 1, kind: "tool-dispatched", verdict: "ok", mock: true, request: { body: { params: { name: `tool_${i % 8}` } } } }));
    const g = governanceOf([{ n: 0, kind: "gateway-check", verdict: "ok", mock: true }, ...many]);
    expect(g.tools).toHaveLength(6);
    expect(new Set(g.tools).size).toBe(6);
  });
  test("the default turn shows it under the reply", () => {
    render(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", text: "a", outcome: "PERMIT", governance: governanceOf(UC1_RUN) }]} />);
    expect(screen.getByTestId("turn-governance")).toHaveTextContent("Governance Simulated check (mock gateway and policy): PERMIT");
  });
});

describe("useRevealedHops replay", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("MODE", "development"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  test("replay plays the same run again from the first hop and stops at the end", () => {
    const { result } = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "a", intervalMs: 100 }));
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.done).toBe(true);
    act(() => { result.current.replay(); });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.done).toBe(true);
    expect(result.current.playing).toBe(false);
  });
  test("replay of a run that still has a hold stops at the hold again; an empty run does nothing", () => {
    const held = UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h));
    const { result } = renderHook(() => useRevealedHops({ hops: held, runKey: "a", intervalMs: 100 }));
    act(() => { vi.advanceTimersByTime(3000); });
    act(() => { result.current.replay(); });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.revealed).toBe(6);
    expect(result.current.held).toBe(true);
    const empty = renderHook(() => useRevealedHops({ hops: [], runKey: "b" }));
    act(() => { empty.result.current.replay(); });
    expect(empty.result.current.revealed).toBe(0);
  });
  test("in test mode replay shows everything at once", () => {
    vi.stubEnv("MODE", "test");
    const { result } = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "a" }));
    act(() => { result.current.replay(); });
    expect(result.current.revealed).toBe(UC1_RUN.length);
  });
});

// ---- found by the independent review (2026-11-28): each of these failed before the fix, or no test caught the mutation ---------------------------------

describe("review fixes: the agent is busy while a turn works (double send, chips mid-run)", () => {
  const send = () => screen.getByTestId("composer-send");
  test("a working turn blocks Send even when the lab did not pass running, so two sends in one breath start one run", () => {
    const onSubmit = vi.fn();
    const { rerender } = render(<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", onSubmit }} />);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "first" } });
    fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    rerender(<AgentColumn agent={agent} turns={[{ id: 1, you: "first", working: true }]} composer={{ kind: "chat", onSubmit }} />); // the lab marked the turn working in the same event
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "second" } });
    fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(send()).toHaveAttribute("aria-disabled", "true");
    expect(document.getElementById(send().getAttribute("aria-describedby"))).toHaveTextContent("The agent is working. Wait for its answer.");
    expect(send()).toHaveTextContent("Running…");
  });
  test("a Run button is off while a turn works too", () => {
    const run = vi.fn();
    render(<AgentColumn agent={agent} turns={[{ id: 1, you: "Run: x", working: true }]} composer={{ kind: "run", onSubmit: run }} />);
    fireEvent.click(screen.getByTestId("composer-run"));
    expect(run).not.toHaveBeenCalled();
  });
  test("chat chips are locked while the agent works (a pick would orphan the working turn); runner use-case chips are not", () => {
    const pick = vi.fn();
    const chips = { label: "What to type", items: [{ id: 1, text: "Show my balance", onPick: pick }] };
    const { rerender } = render(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", working: true }]} chips={chips} composer={{ kind: "chat", onSubmit() {} }} />);
    const chip = screen.getByRole("button", { name: "Show my balance" });
    expect(chip).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(chip);
    expect(pick).not.toHaveBeenCalled();
    rerender(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", text: "a" }]} chips={chips} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(screen.getByRole("button", { name: "Show my balance" })).not.toHaveAttribute("aria-disabled");
    rerender(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", working: true }]} chips={{ ...chips, tryNext: false }} composer={{ kind: "run", onSubmit() {} }} />);
    fireEvent.click(screen.getByRole("button", { name: "Show my balance" }));
    expect(pick).toHaveBeenCalledTimes(1);
  });
  test("a chip pick hands keyboard focus to the composer (the chip may vanish)", () => {
    render(<AgentColumn agent={agent} turns={[]} chips={{ label: "What to type", items: [{ id: 1, text: "Show my balance", onPick() {} }] }} composer={{ kind: "chat", onSubmit() {} }} />);
    const chip = screen.getByRole("button", { name: "Show my balance" });
    chip.focus();
    fireEvent.click(chip);
    expect(document.activeElement).toBe(screen.getByTestId("composer-input"));
  });
  test("chips say pressed or not pressed when they are toggles, and say nothing when they are plain actions", () => {
    const { rerender } = render(<AgentColumn agent={agent} chips={{ label: "Use cases", tryNext: false, items: [{ id: 1, text: "A", pressed: true, onPick() {} }, { id: 2, text: "B", pressed: false, onPick() {} }] }} />);
    expect(screen.getByRole("button", { name: "A" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "B" })).toHaveAttribute("aria-pressed", "false");
    rerender(<AgentColumn agent={agent} chips={{ label: "What to type", items: [{ id: 1, text: "A", onPick() {} }] }} />);
    expect(screen.getByRole("button", { name: "A" })).not.toHaveAttribute("aria-pressed");
  });
  test("Reset (the history is empty again): the tried prompts come back and Show all is off", () => {
    const items = [{ id: 1, text: "Show my balance", onPick() {} }, { id: 2, text: "Pay Sam", onPick() {} }];
    const { rerender } = render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, history: ["Show my balance"] }} chips={{ label: "What to type", items }} />);
    fireEvent.click(screen.getByTestId("wtt-show-all"));
    expect(screen.getByTestId("wtt-show-all")).toHaveAttribute("aria-pressed", "true");
    rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, history: [] }} chips={{ label: "What to type", items }} />);
    expect(screen.getByTestId("wtt-label")).toHaveTextContent("What to type");
    expect(screen.queryByTestId("wtt-show-all")).toBeNull();
    expect(within(screen.getByTestId("wtt")).getAllByRole("button")).toHaveLength(2);
  });
});

describe("review fixes: the Now line region and the pill are announced", () => {
  test("the status region is mounted before there is anything to say, so the first announcement is spoken", () => {
    const { rerender } = render(<AgentColumn agent={agent} now={null} />);
    const region = screen.getByTestId("now-announce");
    expect(region).toHaveAttribute("role", "status");
    expect(region).toBeEmptyDOMElement();
    rerender(<AgentColumn agent={agent} now={nowOf({ shown: UC1_RUN, total: 8, playing: false, held: false, done: true, last: UC1_RUN[7] })} />);
    expect(screen.getByTestId("now-announce")).toBe(region); // the same node, its text changed
    expect(region).toHaveTextContent("Done: 8 steps ran");
  });
  test("an error on a step stops the run just as a refusal does", () => {
    const err = UC1_RUN.map((h) => (h.n === 5 ? { ...h, verdict: "error" } : h));
    expect(nowOf({ shown: err, total: 8, playing: false, held: false, done: true, last: err[7] })).toMatchObject({ state: "stopped" });
  });
});

describe("review fixes: smart scroll (counts, resize, the mutations no test caught)", () => {
  let offsetTop;
  beforeEach(() => { offsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"); Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return this.classList?.contains("turn") ? [...this.parentElement.children].indexOf(this) * 300 : 0; } }); });
  afterEach(() => { if (offsetTop) Object.defineProperty(HTMLElement.prototype, "offsetTop", offsetTop); else delete HTMLElement.prototype.offsetTop; });
  const scroller = () => {
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    let top = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => el.querySelectorAll(".turn").length * 300 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v) => { top = v; } });
    return { el, at: (v) => { top = v; fireEvent.scroll(el); } };
  };
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, you: `q${i + 1}`, text: `a${i + 1}` }));
  const note = (id) => ({ id, status: "note", text: `note ${id}` });
  const row = (t) => <li key={t.id} className="turn">{t.text || t.you}</li>;

  test("isParked: the 48px threshold is exact, and with no newest turn to look at an away visitor is not parked", () => {
    expect(isParked({ scrollTop: 752, clientHeight: 200, scrollHeight: 1000, newestTop: 5000 })).toBe(true);  // 48 from the bottom
    expect(isParked({ scrollTop: 751, clientHeight: 200, scrollHeight: 1000, newestTop: 5000 })).toBe(false); // 49
    expect(isParked({ scrollTop: 0, clientHeight: 200, scrollHeight: 1000, newestTop: null })).toBe(false);
  });
  test("a parked visitor follows a reply that lands in the turn they are reading (the turn count did not change)", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" />);
    const s = scroller();
    s.at(2 * 300 - 112); // parked on the newest turn
    s.el.scrollTop = 0; // (as if something moved it) the follow rule, not the scroll position, decides
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(s.el.scrollTop).toBe(2 * 300 - 112);
    expect(screen.queryByTestId("jump-latest")).toBeNull();
  });
  test("a turn sent and then answered while the visitor reads an earlier turn: no yank, a New reply pill", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(2)} scrollKey="a" />);
    const s = scroller();
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />); // their own message: followed
    s.at(0);                                                             // then they scroll up to read q1
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="c" />); // the reply lands
    expect(screen.getByTestId("jump-latest")).toHaveTextContent("New reply · Jump to latest");
    expect(s.el.scrollTop).toBe(0);
    expect(screen.getByTestId("jump-announce")).toHaveTextContent("New reply. Jump to latest is available.");
  });
  test("the pill counts turns, not events: two lab turns in one render say 2 new, and another effect does not add to it", () => {
    const render3 = (turns, key) => <AgentColumn agent={agent} turns={turns} scrollKey={key} renderTurn={row} />;
    const { rerender } = render(render3(mk(3), "a"));
    const s = scroller();
    s.at(0);
    rerender(render3([...mk(3), note(90), note(91)], "a"));
    expect(screen.getByTestId("jump-latest")).toHaveTextContent("2 new · Jump to latest");
    rerender(render3([...mk(3), note(90), note(91)], "b")); // a re-render with a changed key, nothing new
    expect(screen.getByTestId("jump-latest")).toHaveTextContent("2 new · Jump to latest");
    rerender(render3([...mk(3), note(90), note(91), note(92)], "b"));
    expect(screen.getByTestId("jump-latest")).toHaveTextContent("3 new · Jump to latest");
  });
  test("a resize that leaves the visitor parked clears a stale pill", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" />);
    const s = scroller();
    s.at(0);
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(screen.getByTestId("jump-latest")).toBeInTheDocument();
    Object.defineProperty(s.el, "clientHeight", { configurable: true, get: () => 2000 }); // the window got tall: everything fits
    fireEvent(window, new Event("resize"));
    expect(screen.queryByTestId("jump-latest")).toBeNull();
  });
});

describe("review fixes: the hook (a stale done, a run of the same length)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("MODE", "development"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  test("a new run of the same length, started while the first is still playing, plays through (the interval restarts)", () => {
    const { result, rerender } = renderHook((p) => useRevealedHops(p), { initialProps: { hops: UC1_RUN, runKey: "a", intervalMs: 100 } });
    act(() => { vi.advanceTimersByTime(300); });
    expect(result.current.playing).toBe(true);
    rerender({ hops: UC1_RUN, runKey: "b", intervalMs: 100 });
    expect(result.current.revealed).toBe(1);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.revealed).toBe(UC1_RUN.length);
    expect(result.current.done).toBe(true);
    expect(result.current.playing).toBe(false);
  });
  test("done is false on the render a new run starts, even in instant mode where the run before had finished", () => {
    vi.stubEnv("MODE", "test");
    const seen = [];
    const { result, rerender } = renderHook((p) => { const l = useRevealedHops(p); seen.push([p.runKey, l.done]); return l; }, { initialProps: { hops: UC1_RUN, runKey: "a" } });
    expect(result.current.done).toBe(true);
    seen.length = 0;
    rerender({ hops: UC1_DENY_RUN, runKey: "b" });
    expect(seen[0]).toEqual(["b", false]);          // the start render: not done yet
    expect(result.current.done).toBe(true);          // then settled
    expect(result.current.revealed).toBe(UC1_DENY_RUN.length);
  });
});

describe("review fixes: governance says only what is proven", () => {
  test("obligation (needs approval) is a HOLD, an unrecognised verdict claims nothing, PERMIT needs every check to say ok", () => {
    expect(governanceOf(UC1_RUN.map((h) => (h.kind === "authorize-decision" ? { ...h, verdict: "obligation" } : h))).outcome).toBe("HOLD");
    expect(governanceOf(UC1_RUN.map((h) => (h.kind === "authorize-decision" ? { ...h, verdict: "weird" } : h)))).toBeNull();
    expect(governanceOf(UC1_RUN.map(({ verdict, ...h }) => h)).outcome).toBe("PERMIT"); // no verdict = ok
  });
  test("a check that could not complete is ERROR (not a refusal); a tool that failed after the check passed does not change what the check decided", () => {
    expect(governanceOf(UC1_RUN.map((h) => (h.kind === "gateway-check" ? { ...h, verdict: "error" } : h))).outcome).toBe("ERROR");
    expect(governanceOf(UC1_RUN.map((h) => (h.kind === "tool-dispatched" ? { ...h, verdict: "error" } : h))).outcome).toBe("PERMIT");
  });
  test("every kind in the check list counts as a check", () => {
    for (const kind of ["gateway-check", "authorize-decision", "policy-check", "privilege-gateway-leg", "hitl-receipt", "step-up", "tool-held", "tool-refused"]) {
      expect(governanceOf([{ n: 1, kind, verdict: "ok", mock: true }]), kind).not.toBeNull();
    }
    expect(governanceOf([{ n: 1, kind: "sign-in", verdict: "ok", mock: true }])).toBeNull();
  });
  test("tool names are made visible and capped (an engine may fill them from input)", () => {
    const hostile = { n: 2, kind: "tool-dispatched", verdict: "ok", mock: true, request: { body: { params: { name: `evil\u0007‮tool${"x".repeat(200)}` } } } };
    const g = governanceOf([{ n: 1, kind: "gateway-check", verdict: "ok", mock: true }, hostile]);
    expect(g.tools[0].length).toBeLessThanOrEqual(60);
    expect(g.tools[0]).not.toMatch(/[\u0007‮]/);
  });
});

describe("review fixes: Try next mutations", () => {
  test("HOLD and REFUSED outcomes, in any case, are cases that stop; an explicit stops:false wins", () => {
    const g = tryNext({ items: [{ id: 1, text: "a", outcome: "hold" }, { id: 2, text: "b", outcome: "Refused" }, { id: 3, text: "c", outcome: "DENY", stops: false }, { id: 4, text: "d", outcome: "PERMIT" }] });
    expect(g.stops.map((i) => i.id)).toEqual([1, 2]);
    expect(g.fresh.map((i) => i.id)).toEqual([3, 4]);
  });
});


// ---- round 2 of the independent review ------------------------------------------------------------------------------------------------------------------

describe("round 2: the newest turn comes into view whole when it fits, from its top when it does not", () => {
  let top, height;
  beforeEach(() => {
    top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"); height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return this.classList?.contains("turn") ? [...this.parentElement.children].indexOf(this) * 300 : 0; } });
  });
  afterEach(() => {
    if (top) Object.defineProperty(HTMLElement.prototype, "offsetTop", top); else delete HTMLElement.prototype.offsetTop;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
  });
  const metrics = () => {
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    let t = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => el.querySelectorAll(".turn").length * 300 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => t, set: (v) => { t = v; } });
    return el;
  };
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, you: `q${i + 1}`, text: `a${i + 1}` }));
  test("a turn that fits shows its bottom too (the copy row, governance line, approval buttons)", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(1)} scrollKey="a" />);
    const el = metrics();
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 150; } });
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(el.scrollTop).toBe(600 + 150 + 8 - 200); // bottom of the newest turn at the bottom edge
  });
  test("a turn taller than the scroller is read from its top", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(1)} scrollKey="a" />);
    const el = metrics();
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 500; } });
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    expect(el.scrollTop).toBe(600 - 8);
  });
  test("a reply, an approval card or a governance line appearing in the newest turn (no new turn, no scrollKey from the lab) scrolls it into view", () => {
    const base = [{ id: 1, you: "q1", text: "a1" }, { id: 2, you: "q2", working: true }];
    const { rerender } = render(<AgentColumn agent={agent} turns={base} />);
    const el = metrics();
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 150; } });
    el.scrollTop = 0;
    rerender(<AgentColumn agent={agent} turns={[base[0], { id: 2, you: "q2", text: "the reply", extra: <p>card</p> }]} />);
    expect(el.scrollTop).toBe(300 + 150 + 8 - 200);
  });
  test("the turn list is a polite live region that announces additions, so a reply is spoken", () => {
    render(<AgentColumn agent={agent} turns={mk(1)} />);
    expect(screen.getByTestId("turns")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByTestId("turns")).toHaveAttribute("aria-relevant", "additions");
  });
  test("the pill announcement changes with each reply that lands while the visitor is away", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" />);
    const el = metrics();
    el.scrollTop = 0; fireEvent.scroll(el);
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" />);
    const first = screen.getByTestId("jump-announce").textContent;
    expect(first).toBe("New reply. Jump to latest is available.");
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="c" />);
    expect(screen.getByTestId("jump-announce").textContent).toBe("New reply (2). Jump to latest is available.");
  });
});

describe("round 2: the hook shows nothing of the run before on the render a new run starts", () => {
  test("shown, last, revealed and playing are empty on that render, and settle on the next", () => {
    vi.stubEnv("MODE", "test");
    const seen = [];
    const { result, rerender } = renderHook((p) => { const l = useRevealedHops(p); seen.push({ key: p.runKey, shown: l.shown.length, last: l.last && l.last.n, revealed: l.revealed, done: l.done }); return l; }, { initialProps: { hops: UC1_RUN, runKey: "a" } });
    seen.length = 0;
    rerender({ hops: UC1_RUN, runKey: "b" });   // a run of the same length: the case where the stale count looked complete
    expect(seen[0]).toEqual({ key: "b", shown: 0, last: null, revealed: 0, done: false });
    expect(result.current.shown).toHaveLength(UC1_RUN.length);
    expect(result.current.done).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe("round 2: Replay is acknowledged to a screen reader even when nothing visibly changes", () => {
  const props = { hops: UC1_RUN, shown: UC1_RUN, selected: 4, onSelect() {}, started: true, JsonView };
  test("pressing Replay says so for a moment", () => {
    vi.useFakeTimers();
    render(<EvidenceColumn {...props} onReplay={() => {}} />);
    const region = screen.getByTestId("replay-announce");
    expect(region).toHaveAttribute("role", "status");
    expect(region).toBeEmptyDOMElement();
    fireEvent.click(screen.getByTestId("replay-run"));
    expect(region).toHaveTextContent("Replaying the run.");
    act(() => { vi.advanceTimersByTime(1600); });
    expect(region).toBeEmptyDOMElement();
    vi.useRealTimers();
  });
  test("Save does nothing while the run is not complete, even when it is clicked", () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<EvidenceColumn {...props} shown={UC1_RUN.slice(0, 3)} />);
    fireEvent.click(screen.getByTestId("save-run"));
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });
});

describe("round 2: wording and ids", () => {
  test("a Run button that is off for a reason the lab did not give says only that it is not available", () => {
    render(<AgentColumn agent={agent} composer={{ kind: "run", onSubmit() {}, disabled: true }} />);
    const b = screen.getByTestId("composer-run");
    expect(document.getElementById(b.getAttribute("aria-describedby"))).toHaveTextContent("Not available right now.");
  });
  test("two agent columns on one page: each has its own input id, and a chip pick focuses its own column's input", () => {
    render(<><AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, inputId: "a-input" }} chips={{ label: "A", items: [{ id: 1, text: "chip A", onPick() {} }] }} />
      <AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, inputId: "b-input" }} chips={{ label: "B", items: [{ id: 1, text: "chip B", onPick() {} }] }} /></>);
    expect(document.getElementById("a-input")).not.toBeNull();
    expect(document.getElementById("b-input")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "chip B" }));
    expect(document.activeElement.id).toBe("b-input");
    fireEvent.click(screen.getByRole("button", { name: "chip A" }));
    expect(document.activeElement.id).toBe("a-input");
  });
});

describe("round 2: the Now line texts, exactly", () => {
  const live = (over) => ({ shown: UC1_RUN.slice(0, 6), total: 8, playing: false, held: false, done: false, last: UC1_RUN[5], ...over });
  test("held, paused, stopped and the not-in-this-path suffix", () => {
    expect(nowOf(live({ held: true })).text).toBe("Authorize decides on the call (step 6 of 8)");
    expect(nowOf(live()).text).toBe("at step 6 of 8: Authorize decides on the call");
    expect(nowOf(live({ playing: true })).text).toBe("Step 6 of 8: Authorize decides on the call");
    const skip = { ...UC1_RUN[6], verdict: "skip", label: "The MCP tool runs" };
    expect(nowOf(live({ playing: true, last: skip, shown: [...UC1_RUN.slice(0, 6), skip] })).text).toBe("Step 7 of 8: The MCP tool runs (not in this path)");
    const denied = UC1_DENY_RUN;
    expect(nowOf({ shown: denied, total: denied.length, playing: false, held: false, done: true, last: denied[6] }).text).toBe("at step 5: The gateway checks the delegated token");
  });
});

describe("round 2: governance with mixed outcomes and every tool kind", () => {
  const base = [{ n: 1, kind: "gateway-check", verdict: "ok", mock: true }];
  test("precedence: DENY over HOLD over ERROR over PERMIT, whatever the order the hops arrive in", () => {
    const hold = { n: 2, kind: "authorize-decision", verdict: "held", mock: true };
    const err = { n: 3, kind: "policy-check", verdict: "error", mock: true };
    const deny = { n: 4, kind: "tool-refused", verdict: "deny", mock: true };
    expect(governanceOf([...base, hold, err]).outcome).toBe("HOLD");
    expect(governanceOf([...base, err, hold]).outcome).toBe("HOLD");
    expect(governanceOf([...base, err]).outcome).toBe("ERROR");
    expect(governanceOf([...base, hold, err, deny]).outcome).toBe("DENY");
    expect(governanceOf([deny, ...base, hold]).outcome).toBe("DENY");
  });
  test("every tool kind is listed, from the request or from the result", () => {
    for (const kind of ["tool-dispatched", "tool-held", "tool-refused", "tool-call", "api-call"]) {
      expect(governanceOf([...base, { n: 2, kind, verdict: "ok", mock: true, request: { body: { params: { name: `via_${kind}` } } } }]).tools, kind).toContain(`via_${kind}`);
    }
    expect(governanceOf([...base, { n: 2, kind: "tool-dispatched", verdict: "ok", mock: true, response: { body: { result: { tool: "from_result" } } } }]).tools).toEqual(["from_result"]);
  });
});

describe("round 2: Replay locks the composer (the lab passes running while a replay plays)", () => {
  test("Send and the chat chips are off while composer.running is true", () => {
    const pick = vi.fn(); const send = vi.fn();
    render(<AgentColumn agent={agent} turns={[{ id: 1, you: "q", text: "a" }]} composer={{ kind: "chat", onSubmit: send, running: true }} chips={{ label: "x", items: [{ id: 1, text: "A chip", onPick: pick }] }} />);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "more" } });
    fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
    fireEvent.click(screen.getByRole("button", { name: "A chip" }));
    expect(send).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
  });
});


describe("round 2b: which part of the newest turn comes into view when the whole turn does not fit", () => {
  let top, height;
  beforeEach(() => {
    top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"); height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return this.classList?.contains("turn") ? [...this.parentElement.children].indexOf(this) * 300 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 500; } }); // every element is "tall"; individual nodes are set below
  });
  afterEach(() => {
    if (top) Object.defineProperty(HTMLElement.prototype, "offsetTop", top); else delete HTMLElement.prototype.offsetTop;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
  });
  const el = () => {
    const e = screen.getByRole("region", { name: "Conversation, scrollable" });
    let t = 0;
    Object.defineProperty(e, "scrollHeight", { configurable: true, get: () => 3000 });
    Object.defineProperty(e, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(e, "scrollTop", { configurable: true, get: () => t, set: (v) => { t = v; } });
    return e;
  };
  const set = (node, props) => Object.entries(props).forEach(([k, v]) => Object.defineProperty(node, k, { configurable: true, get: () => v }));
  const turns = (extra) => [{ id: 1, you: "q1", text: "a1" }, { id: 2, you: "q2", text: "a2", extra }];

  test("the turn does not fit but its reply does: the whole reply is shown (the visitor knows what they asked)", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={turns()} scrollKey="a" />);
    const e = el();
    const reply = screen.getAllByText("a2")[0].closest(".turn__agent");
    set(reply, { offsetTop: 340, offsetHeight: 150 });
    rerender(<AgentColumn agent={agent} turns={turns()} scrollKey="b" />);
    expect(e.scrollTop).toBe(340 + 150 + 8 - 200);
  });
  test("an approval card is brought fully into view first, even when the reply around it does not fit", () => {
    const card = <div className="approval">Approve?</div>;
    const { rerender } = render(<AgentColumn agent={agent} turns={turns(card)} scrollKey="a" />);
    const e = el();
    set(screen.getByText("Approve?"), { offsetTop: 520, offsetHeight: 90 });
    rerender(<AgentColumn agent={agent} turns={turns(card)} scrollKey="b" />);
    expect(e.scrollTop).toBe(520 + 90 + 8 - 200);
  });
  test("a reply too tall for the scroller is read from the top of the turn", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={turns()} scrollKey="a" />);
    const e = el();
    rerender(<AgentColumn agent={agent} turns={turns()} scrollKey="b" />);
    expect(e.scrollTop).toBe(300 - 8);
  });
});
