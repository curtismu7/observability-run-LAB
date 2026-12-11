// Criterion 25 (final UI standard, owner 2026-12-06): the visitor controls the chat: "Show each step" and Start over.
// Written before the code (Tier 2). The switch's neutral (never red) on state is a CSS rule, checked in a real browser.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import AgentColumn from "./AgentColumn";
import AgentRunLayout from "./AgentRunLayout";
import Beat from "./Beat";
import EvidenceColumn from "./EvidenceColumn";
import { STARTUP_GREETING } from "./startupGreeting";
import { AgentPresetContext } from "./AgentSlot";

// A wide page (900px and up): a harness may stub matchMedia as never matching, which would hide Float and the resize bar.
const realMatchMedia = window.matchMedia;
beforeEach(() => {
  window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); if (realMatchMedia) window.matchMedia = realMatchMedia; else delete window.matchMedia; });

const agent = { initials: "A", name: "Refund agent" };
const H = (n, o = {}) => ({ n, from: "agent", to: "gateway", kind: "gateway-check", title: `Ask the policy ${n}`, narrative: "x", fact: "f", ...o });
const ev = (hops = []) => <EvidenceColumn hops={hops} shown={hops} selected={null} onSelect={() => {}} onCloseDetail={() => {}} started={hops.length > 0} />;
const settle = () => act(() => new Promise((r) => setTimeout(r, 60)));
const deferred = () => { let resolve; let reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
const done = { id: 1, you: "refund $5", text: "Refunded $5.", steps: [H(1), H(2)] };

// A lab in miniature: it owns the run, the hold and the clear; the shared column only calls it. `ctl` hands the test its setters.
function Lab({ start = [done], held = false, deny, approve = vi.fn(), onStartOver, labId, heldAt, denyHeld, running = false, extra = {}, noEvidence = false, phase, ctl }) {
  const [turns, setTurns] = useState(start);
  const [hold, setHold] = useState(held);
  const [gen, setGen] = useState(0);
  const [busy, setBusy] = useState(running);
  if (ctl) Object.assign(ctl, { setTurns, setHold });
  const clear = (info) => { onStartOver?.(info); setGen(info.generation); setTurns([]); setHold(false); setBusy(false); };
  const beat = hold ? <Beat title="Approve the refund?" generation={gen} phase={phase} onApprove={approve} onDeny={deny} /> : null;
  return (
    <AgentRunLayout labId={labId} onStartOver={clear} heldAt={heldAt} denyHeld={denyHeld}
      agent={<AgentColumn agent={agent} status={hold ? "held" : busy ? "running" : "done"} beat={beat} turns={turns}
        starter={{ title: "Hi, I move refunds", blurb: "Pick a prompt", greeting: false }} chips={{ label: "Try one", items: [{ id: "a", text: "refund $5", onPick: () => {} }] }}
        composer={{ kind: "chat", running: busy, onSubmit: (t) => setTurns((x) => [...x, { id: x.length + 1, you: t, text: "ok", steps: [H(1)] }]) }} {...extra} />}
      evidence={noEvidence ? null : ev(turns.length ? [H(1)] : [])} />
  );
}
const stepsSwitch = () => screen.getByRole("switch", { name: "Show each step" });
const startOver = () => ({ native: () => window.dispatchEvent(new CustomEvent("lab:top-menu-reset")) });

describe("Show each step", () => {
  test("the switch starts off everywhere, with or without an evidence column (criterion 29.7 replaces 25's on-without-evidence)", () => {
    render(<Lab />);
    expect(stepsSwitch()).not.toBeChecked();
    expect(screen.queryByTestId("turn-steps")).toBeNull();
    cleanup();
    render(<Lab noEvidence />);
    expect(stepsSwitch()).not.toBeChecked();
    expect(screen.queryByTestId("turn-steps")).toBeNull();
    cleanup();
    render(<AgentColumn agent={agent} turns={[done]} composer={{ kind: "chat", onSubmit: () => {} }} />);
    expect(stepsSwitch()).not.toBeChecked();
  });
  test("on: each reply lists its steps", () => {
    render(<Lab />);
    fireEvent.click(stepsSwitch());
    expect(stepsSwitch()).toBeChecked();
    expect(screen.getByTestId("turn-steps")).toBeInTheDocument();
  });
  test("off: the reply keeps its words and result, and says in real text how many steps are hidden", () => {
    render(<Lab />);
    expect(stepsSwitch()).not.toBeChecked();
    expect(screen.queryByTestId("turn-steps")).toBeNull();
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Refunded $5.");
    expect(screen.getByTestId("steps-hidden")).toHaveTextContent("2 steps hidden. The evidence shows each one.");
  });
  test("one hidden step is said in the singular, as the standard words it", () => {
    render(<Lab start={[{ ...done, steps: [H(1)] }]} />);
    expect(screen.getByTestId("steps-hidden").textContent).toBe("1 step hidden");
  });
  test("the evidence does not change, and a held run's approval card is never hidden", () => {
    render(<Lab held deny={() => Promise.resolve()} start={[{ ...done, extra: <div className="approval" data-testid="appr">Approve?</div> }]} />);
    expect(stepsSwitch()).not.toBeChecked();
    expect(screen.getByTestId("beat")).toBeVisible();
    expect(screen.getByTestId("appr")).toBeVisible();
    expect(screen.getByTestId("evidence-column")).toBeInTheDocument();
  });
  test("a lab's own renderTurn is told whether to show steps", () => {
    const renderTurn = vi.fn((t, opts) => <li key={t.id} data-testid="own-turn">{opts?.showSteps ? "steps" : "result only"}</li>);
    render(<Lab extra={{ renderTurn }} />);
    expect(screen.getByTestId("own-turn")).toHaveTextContent("result only");
    fireEvent.click(stepsSwitch());
    expect(screen.getByTestId("own-turn")).toHaveTextContent("steps");
  });
  test("the choice survives a reload, per lab", () => {
    const { unmount } = render(<Lab labId="/a/" />);
    fireEvent.click(stepsSwitch());
    unmount();
    render(<Lab labId="/a/" />);
    expect(stepsSwitch()).toBeChecked();
    cleanup();
    render(<Lab labId="/b/" />);
    expect(stepsSwitch()).not.toBeChecked();
  });
  test("Story turns steps on while it runs and gives the remembered choice back after", () => {
    render(<Lab labId="/a/" />);
    act(() => { window.dispatchEvent(new CustomEvent("story:view", { detail: { on: true } })); });
    expect(stepsSwitch()).toBeChecked();
    expect(screen.getByTestId("turn-steps")).toBeInTheDocument();
    act(() => { window.dispatchEvent(new CustomEvent("story:view", { detail: { on: false } })); });
    expect(stepsSwitch()).not.toBeChecked();
  });
  test("a take (agent-run:take) turns steps on while it runs, the same as Story", () => {
    render(<Lab labId="/a/" />);
    act(() => { window.dispatchEvent(new CustomEvent("agent-run:take", { detail: { on: true } })); });
    expect(stepsSwitch()).toBeChecked();
    act(() => { window.dispatchEvent(new CustomEvent("agent-run:take", { detail: { on: false } })); });
    expect(stepsSwitch()).not.toBeChecked();
  });
});

describe("Opt-in multi-line composer", () => {
  test("the taller draft stays beside Send, supports Shift+Enter, and sends a picked prompt once it has landed", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const pick = vi.fn();
    render(<AgentColumn agent={agent} turns={[]} picker={{ label: "All prompts", fillInput: true, groups: [{ label: "Prompts", items: [{ id: "a", text: "A draft to edit", onPick: pick }] }] }} composer={{ kind: "chat", multiLine: true, onSubmit: send }} />);
    const input = screen.getByTestId("composer-input");
    expect(input.tagName).toBe("TEXTAREA");
    expect(input).toHaveAttribute("rows", "3");
    expect(input.nextElementSibling).toBe(screen.getByTestId("composer-send"));
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "a" } });
    expect(input).toHaveValue("A draft to edit");
    expect(input).toHaveFocus();
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(send).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(700); });
    vi.useRealTimers();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith("A draft to edit");
    expect(pick).not.toHaveBeenCalled();
  });

  test("a pick is typed into the box a few characters at a time, then sent once; editing it calls the send off", () => {
    vi.useFakeTimers();
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} });
    try {
      const send = vi.fn();
      const groups = [{ label: "Prompts", items: [{ id: "a", text: "book me a seat", onPick: vi.fn() }] }];
      render(<AgentColumn agent={agent} turns={[]} picker={{ label: "All prompts", fillInput: true, groups }} composer={{ kind: "chat", onSubmit: send }} />);
      const input = screen.getByTestId("composer-input");
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "a" } });
      expect(input).toHaveValue("");
      act(() => { vi.advanceTimersByTime(25); });
      expect(input).toHaveValue("b");
      fireEvent.submit(input.closest("form"));
      expect(send).not.toHaveBeenCalled(); // half typed
      act(() => { vi.advanceTimersByTime(1000); });
      expect(input).toHaveValue("book me a seat");
      expect(send).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(700); });
      expect(send).toHaveBeenCalledExactlyOnceWith("book me a seat");
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "a" } });
      act(() => { vi.advanceTimersByTime(50); });
      // The first edit completes the requested words; further typing is an ordinary editable draft.
      fireEvent.change(input, { target: { value: "mine" } });
      expect(input).toHaveValue("book me a seat");
      fireEvent.change(input, { target: { value: "b" } });
      // Continued editing stays editable; only deliberate Send may submit the edited draft.
      expect(input).toHaveValue("b");
      fireEvent.submit(input.closest("form"));
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith("b");
      act(() => { vi.advanceTimersByTime(3000); });
      expect(input).toHaveValue("");
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      window.matchMedia = before;
      vi.useRealTimers();
    }
  });

  test("mounted Console preset: an interrupted typewriter fill becomes an ordinary draft sent only by deliberate Enter", () => {
    vi.useFakeTimers();
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    const send = vi.fn();
    const preset = { id: 1, text: "book me a seat", cancel: vi.fn(), done: vi.fn() };
    const { rerender } = render(<AgentPresetContext.Provider value={preset}><AgentRunLayout view="console" agent={<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", multiLine: true, onSubmit: send }} />} evidence={null} /></AgentPresetContext.Provider>);
    const input = screen.getByTestId("composer-input");
    act(() => { vi.advanceTimersByTime(50); });
    expect(input.value).not.toBe("book me a seat");
    fireEvent.change(input, { target: { value: `${input.value}x` } });
    expect(input).toHaveValue("book me a seat");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(send).toHaveBeenCalledExactlyOnceWith("book me a seat");
    rerender(<AgentPresetContext.Provider value={null}><AgentRunLayout view="console" agent={<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", multiLine: true, onSubmit: send }} />} evidence={null} /></AgentPresetContext.Provider>);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(send).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  test("an approval that opens during a preset fill keeps the full draft editable without an automatic Send", () => {
    vi.useFakeTimers();
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    try {
      const send = vi.fn();
      const preset = { id: 1, text: "book me a seat", cancel: vi.fn(), done: vi.fn() };
      const page = (beat = null) => <AgentPresetContext.Provider value={preset}><AgentRunLayout view="console" agent={<AgentColumn agent={agent} turns={[]} beat={beat} composer={{ kind: "chat", onSubmit: send }} />} evidence={null} /></AgentPresetContext.Provider>;
      const { rerender } = render(page());
      const input = screen.getByTestId("composer-input");
      act(() => { vi.advanceTimersByTime(50); });
      expect(input.value.length).toBeGreaterThan(0);
      expect(input.value.length).toBeLessThan(preset.text.length);
      rerender(page(<Beat title="Approve the trip?" onApprove={() => {}} onDeny={() => {}} />));
      expect(input).toHaveValue(preset.text);
      act(() => { vi.advanceTimersByTime(3000); });
      expect(send).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: "my own question" } });
      expect(input).toHaveValue("my own question");
      // An open approval deliberately blocks even a manual Send, and changes nothing.
      fireEvent.submit(input.closest("form"));
      expect(send).not.toHaveBeenCalled();
      rerender(page());
      fireEvent.submit(input.closest("form"));
      expect(send).toHaveBeenCalledExactlyOnceWith("my own question");
    } finally { vi.useRealTimers(); }
  });

  test("history and suggestion edits interrupt a pending pick exactly like typing", () => {
    vi.useFakeTimers();
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} });
    try {
      const send = vi.fn();
      render(<AgentColumn agent={agent} turns={[{ id: 1, you: "earlier" }]} picker={{ label: "All prompts", fillInput: true, groups: [{ label: "Prompts", items: [{ id: "a", text: "book me a seat" }] }] }} composer={{ kind: "chat", onSubmit: send, suggestions: { items: [{ id: "b", text: "a different suggestion" }] } }} />);
      const input = screen.getByTestId("composer-input");
      const choose = () => fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "a" } });
      choose();
      act(() => { vi.advanceTimersByTime(50); });
      fireEvent.keyDown(input, { key: "ArrowUp" });
      act(() => { vi.advanceTimersByTime(3000); });
      expect(input).toHaveValue("earlier");
      expect(send).not.toHaveBeenCalled();
      choose();
      act(() => { vi.advanceTimersByTime(50); });
      fireEvent.change(screen.getByTestId("prompt-suggestions"), { target: { value: "b" } });
      act(() => { vi.advanceTimersByTime(3000); });
      expect(input).toHaveValue("a different suggestion");
      expect(send).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = before;
      vi.useRealTimers();
    }
  });

  test("the ordinary composer remains a one-line input", () => {
    render(<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(screen.getByTestId("composer-input").tagName).toBe("INPUT");
  });
});

describe("Start over", () => {
  test("there is no separate Start over button (owner 2026-12-08): the Top Menu Reset is the entry point", () => {
    render(<Lab start={[]} />);
    expect(screen.queryByTestId("start-over")).toBeNull();
    // The bridge event reaches whichever chat is wired onStartOver: the announce says Started over.
  });
  test("a lab that passes no onStartOver sees no Start over control, and the bridge event clears nothing", () => {
    render(<AgentColumn agent={agent} turns={[done]} composer={{ kind: "chat", onSubmit: () => {} }} />);
    expect(screen.queryByTestId("start-over")).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent("lab:top-menu-reset")); });
    expect(screen.getByText("refund $5")).toBeInTheDocument();
  });
  test("one click, no confirm: clears to the greeting with the Try one chips, announces, and leaves the cursor in the type box", async () => {
    const f = vi.fn();
    render(<Lab onStartOver={f} />);
    act(() => { startOver().native(); });
    await settle();
    expect(f).toHaveBeenCalledOnce();
    expect(f.mock.calls[0][0].generation).toBe(1);
    expect(screen.queryByText("refund $5", { selector: ".turn__said" })).toBeNull();
    expect(screen.getByTestId("starters")).toHaveTextContent("Hi, I move refunds");
    expect(screen.getByTestId("wtt")).toBeInTheDocument();
    expect(screen.getByTestId("start-over-announce")).toHaveTextContent("Started over");
    cleanup();
    render(<Lab onStartOver={f} extra={{ starter: { title: "Other fixture", blurb: "Pick a prompt" } }} />);
    act(() => { startOver().native(); });
    await settle();
    expect(screen.getByTestId("starters")).toHaveTextContent(STARTUP_GREETING);
    expect(screen.queryByText("refund $5", { selector: ".turn__said" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("composer-input"));
    expect(screen.queryByTestId("start-over")).toBeNull();
  });
  test("a rejected lab reset preserves a controlled draft, local chat and the success announcement", async () => {
    let draft = "Keep this draft";
    const reset = vi.fn().mockRejectedValue(new Error("reset failed"));
    render(<AgentColumn agent={agent} turns={[done]} onStartOver={reset}
      composer={{ kind: "chat", value: draft, onChange: (value) => { draft = value; }, onSubmit: () => {} }} />);
    act(() => { startOver().native(); });
    await settle();
    expect(reset).toHaveBeenCalledOnce();
    expect(screen.getByTestId("composer-input")).toHaveValue("Keep this draft");
    expect(screen.getByText("refund $5", { selector: ".turn__said" })).toBeInTheDocument();
    expect(screen.getByTestId("start-over-announce")).toBeEmptyDOMElement();
  });

  test("each Start over bumps the generation", async () => {
    const f = vi.fn();
    render(<Lab onStartOver={f} />);
    act(() => { startOver().native(); });
    fireEvent.submit(screen.getByTestId("composer-input").closest("form"), {});
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "again" } });
    fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
    act(() => { startOver().native(); });
    await settle();
    expect(f.mock.calls.map((c) => c[0].generation)).toEqual([1, 2]);
  });
  test("during a run it stops it (the lab clears) and keeps the settings: steps choice, width, place", async () => {
    render(<Lab running labId="/a/" />);
    fireEvent.click(stepsSwitch());
    fireEvent.keyDown(screen.getByRole("separator"), { key: "Home" });
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    expect(screen.queryByTestId("start-over")).toBeNull();
    act(() => { startOver().native(); });
    await settle();
    expect(screen.getByTestId("agent-status")).not.toHaveTextContent("Running");
    expect(stepsSwitch()).toBeChecked();
    expect(screen.getByTestId("agent-column")).toHaveClass("agentcol--floating");
    expect(localStorage.getItem("agent-run.width:/a/")).toBe("320");
  });
  test("Start over and the steps switch stay usable while a beat is open", () => {
    render(<Lab held deny={() => Promise.resolve()} />);
    expect(screen.queryByTestId("start-over")).toBeNull();
    expect(stepsSwitch()).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
  });
  test("during a hold it calls the lab's deny once, never approve, and clears only after the deny answers", async () => {
    const d = deferred();
    const deny = vi.fn(() => d.p);
    const approve = vi.fn();
    const f = vi.fn();
    render(<Lab held deny={deny} approve={approve} onStartOver={f} />);
    act(() => { startOver().native(); });
    act(() => { startOver().native(); });
    await settle();
    expect(deny).toHaveBeenCalledOnce();
    expect(f).not.toHaveBeenCalled();
    expect(screen.getByTestId("beat")).toBeInTheDocument();
    await act(async () => { d.resolve(true); await d.p; });
    await settle();
    expect(f).toHaveBeenCalledOnce();
    expect(approve).not.toHaveBeenCalled();
    expect(screen.queryByTestId("beat")).toBeNull();
  });
  test("a failed deny clears nothing: the card stays pending with Try again, a status line says so; a second Start over clears and the line stays until the next run", async () => {
    const deny = vi.fn(() => Promise.reject(new Error("PingID did not answer.")));
    const f = vi.fn();
    render(<Lab held deny={deny} onStartOver={f} heldAt="PingID" />);
    act(() => { startOver().native(); });
    await settle();
    expect(f).not.toHaveBeenCalled();
    expect(screen.getByTestId("beat")).toHaveAttribute("data-phase", "pending");
    expect(screen.getByTestId("beat-error")).toHaveTextContent("Try again");
    const line = screen.getByTestId("start-over-note");
    expect(line).toHaveAttribute("role", "status");
    expect(line).toHaveTextContent("The held call could not be denied at PingID: deny it there");
    act(() => { startOver().native(); });
    await settle();
    expect(deny).toHaveBeenCalledOnce();
    expect(f).toHaveBeenCalledOnce();
    expect(screen.getByTestId("start-over-note")).toHaveTextContent("could not be denied at PingID");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "next" } });
    fireEvent.submit(screen.getByTestId("composer-input").closest("form"));
    await settle();
    expect(screen.queryByTestId("start-over-note")).toBeNull();
  });
  test("a hold with no deny to call (no Beat onDeny, no denyHeld) clears nothing and says so; a second press clears", async () => {
    const f = vi.fn();
    render(<Lab onStartOver={f} heldAt="Privilege" extra={{ status: "held" }} start={[{ ...done, extra: <div className="approval">Approve?</div> }]} />);
    act(() => { startOver().native(); });
    await settle();
    expect(f).not.toHaveBeenCalled();
    expect(screen.getByTestId("start-over-note")).toHaveTextContent("The held call could not be denied at Privilege: deny it there");
    act(() => { startOver().native(); });
    await settle();
    expect(f).toHaveBeenCalledOnce();
  });
  test("an answered approval card in an old turn is not a hold: no deny, it clears at once", async () => {
    const denyHeld = vi.fn(() => Promise.reject(new Error("nothing held")));
    const f = vi.fn();
    render(<Lab denyHeld={denyHeld} onStartOver={f} start={[{ ...done, extra: <div className="approval">Approved</div> }]} />);
    act(() => { startOver().native(); });
    await settle();
    expect(denyHeld).not.toHaveBeenCalled();
    expect(f).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("start-over-note")).toBeNull();
  });
  test("a Beat that is no longer pending (granted) is not denied", async () => {
    const deny = vi.fn(() => Promise.resolve());
    const f = vi.fn();
    render(<Lab held phase="granted" deny={deny} onStartOver={f} extra={{ status: "done" }} />);
    act(() => { startOver().native(); });
    await settle();
    expect(deny).not.toHaveBeenCalled();
    expect(f).toHaveBeenCalledOnce();
  });
  test("an answer already in flight on the card is not read as a failed deny; nothing clears until it settles", async () => {
    const a = deferred();
    const approve = vi.fn(() => a.p);
    const deny = vi.fn(() => Promise.resolve());
    const f = vi.fn();
    render(<Lab held approve={approve} deny={deny} onStartOver={f} heldAt="PingID" />);
    fireEvent.click(screen.getByTestId("beat-approve"));
    act(() => { startOver().native(); });
    await settle();
    act(() => { startOver().native(); });
    await settle();
    expect(deny).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
    expect(screen.queryByText(/could not be denied/)).toBeNull();
    expect(screen.getByTestId("start-over-note")).toHaveTextContent(/still on its way/);
    await act(async () => { a.resolve(true); await a.p; });
    await settle();
    act(() => { startOver().native(); });
    await settle();
    expect(deny).toHaveBeenCalledOnce();
    expect(f).toHaveBeenCalledOnce();
  });
  test("a failed deny is tied to that hold: once it ends, the next hold is denied first again, and a new turn clears the line", async () => {
    const ctl = {};
    let fail = true;
    const deny = vi.fn(() => (fail ? Promise.reject(new Error("no answer")) : Promise.resolve()));
    const f = vi.fn();
    render(<Lab held deny={deny} onStartOver={f} heldAt="PingID" ctl={ctl} />);
    act(() => { startOver().native(); });
    await settle();
    expect(screen.getByTestId("start-over-note")).toBeInTheDocument();
    // the visitor denies at PingID by hand: the lab ends the hold, and the chat goes on
    act(() => { ctl.setHold(false); });
    act(() => { ctl.setTurns((x) => [...x, { id: 9, you: "again", text: "ok", steps: [H(1)] }]); });
    await settle();
    expect(screen.queryByTestId("start-over-note")).toBeNull();
    // a second, unrelated hold arrives: Start over denies it first, and the deny fails again: nothing is cleared
    act(() => { ctl.setHold(true); });
    await settle();
    act(() => { startOver().native(); });
    await settle();
    expect(deny).toHaveBeenCalledTimes(2);
    expect(f).not.toHaveBeenCalled();
  });
  test("a deny that resolves false counts as failed", async () => {
    const f = vi.fn();
    render(<Lab held deny={() => Promise.resolve(false)} onStartOver={f} />);
    act(() => { startOver().native(); });
    await settle();
    expect(f).not.toHaveBeenCalled();
    expect(screen.getByTestId("start-over-note")).toBeInTheDocument();
  });
  test("a hold shown as a turn's approval card (no Beat) is denied through the lab's denyHeld", async () => {
    const denyHeld = vi.fn(() => Promise.resolve());
    const f = vi.fn();
    render(<Lab denyHeld={denyHeld} onStartOver={f} extra={{ status: "held" }} start={[{ ...done, extra: <div className="approval">Approve?</div> }]} />);
    act(() => { startOver().native(); });
    await settle();
    expect(denyHeld).toHaveBeenCalledOnce();
    expect(f).toHaveBeenCalledOnce();
  });
  test("during Story it tells the lab, so the lab ends the Story", async () => {
    const f = vi.fn();
    render(<Lab onStartOver={f} />);
    act(() => { window.dispatchEvent(new CustomEvent("story:view", { detail: { on: true } })); });
    act(() => { startOver().native(); });
    await settle();
    expect(f.mock.calls[0][0].story).toBe(true);
  });
  test("it works from a floating agent", async () => {
    const f = vi.fn();
    render(<Lab onStartOver={f} />);
    fireEvent.click(screen.getByRole("button", { name: "Float the agent over the page" }));
    act(() => { startOver().native(); });
    await settle();
    expect(f).toHaveBeenCalledOnce();
  });
  test("it works from the agent's own window", async () => {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const fw = { document: doc, closed: false, focus() {}, addEventListener() {}, removeEventListener() {}, close() { this.closed = true; } };
    vi.spyOn(window, "open").mockImplementation(() => fw);
    const f = vi.fn();
    render(<Lab onStartOver={f} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the agent in its own window" }));
    await settle();
    act(() => { doc.dispatchEvent(new CustomEvent("lab:top-menu-reset", { bubbles: true })); });
    act(() => { window.dispatchEvent(new CustomEvent("lab:top-menu-reset")); });
    await settle();
    expect(f).toHaveBeenCalledOnce();
    expect(doc.activeElement).toBe(within(doc.body).getByTestId("composer-input"));
  });
});
