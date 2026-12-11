import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { createPortal } from "react-dom";
import AgentColumn from "./AgentColumn";
import EvidenceColumn from "./EvidenceColumn";
import TokensView from "./TokensView";
import { useRevealedHops } from "./useRevealedHops";
import TopologyView, { graphWithRunHops, fitConsoleRoutes } from "./TopologyView";
import CopyButton from "./CopyButton";
import { STARTUP_GREETING } from "./startupGreeting";
import { nowOf } from "./nowLine";
import { tryNext } from "./tryNext";
import { governanceOf } from "./governance";
import { isParked } from "./smartScroll";
import { runToJson, saveRun, REVOKE_MS } from "./runFile";
import { TOKENS, UC1_RUN, UC1_DENY_RUN } from "../evidence/fixtures";
// The agent's name comes from the LAB's fixtures (the shared component is lab-agnostic): the consent hop's request body names the acting agent.
const AGENT_NAME = (() => { try { const c = UC1_RUN.find((h) => h.kind === "consent"); return c?.request?.body?.actor || "the agent"; } catch { return "the agent"; } })();
const AGENT_TOKEN_LABEL = `${AGENT_NAME} gets its own token`;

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
    expect(screen.getByTestId("starters")).toHaveTextContent(STARTUP_GREETING);
    expect(screen.getByTestId("starters")).not.toHaveTextContent("Test agent at Acme");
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

  test("the standard greeting keeps the explanation and returns when the chat clears", () => {
    const blurb = "Choose an example; the decisions are simulated.";
    const { rerender } = render(<AgentColumn agent={agent} starter={{ title: "Old task-specific heading", blurb }} turns={[]} />);
    expect(screen.getByRole("heading", { name: STARTUP_GREETING, exact: true })).toBeInTheDocument();
    expect(screen.getByTestId("starters")).toHaveTextContent(blurb);
    rerender(<AgentColumn agent={agent} starter={{ title: "Old task-specific heading", blurb }} turns={[{ id: 1, you: "hello", text: "answer" }]} />);
    expect(screen.queryByText(STARTUP_GREETING)).toBeNull();
    expect(screen.getByTestId("turns")).toHaveTextContent("hello");
    rerender(<AgentColumn agent={agent} starter={{ title: "Old task-specific heading", blurb }} turns={[]} />);
    expect(screen.getByTestId("starters")).toHaveTextContent(STARTUP_GREETING);
  });

  test("omitted and title-less object starters greet without inventing a transcript turn", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[]} />);
    expect(screen.getByTestId("starters")).toHaveTextContent(STARTUP_GREETING);
    expect(screen.getByTestId("conversation")).toHaveTextContent(STARTUP_GREETING);
    expect(screen.queryByTestId("turns")).toBeNull();
    rerender(<AgentColumn agent={agent} starter={{ blurb: "Retain this task-specific explanation." }} turns={[]} />);
    expect(screen.getByRole("heading", { name: STARTUP_GREETING, exact: true })).toBeVisible();
    expect(screen.getByTestId("starters")).toHaveTextContent("Retain this task-specific explanation.");
  });

  test("a custom React starter keeps its own exact greeting and prompt actions", () => {
    render(<AgentColumn agent={agent} starter={<section data-testid="lab-starter"><h2>{STARTUP_GREETING}</h2><button>Existing prompt</button></section>} turns={[]} />);
    expect(screen.getByTestId("lab-starter")).toBeVisible();
    expect(screen.getByRole("button", { name: "Existing prompt" })).toBeInTheDocument();
  });

  test("custom starter arrays and portals stay custom React nodes", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const pick = vi.fn();
    const { rerender } = render(<AgentColumn agent={agent} starter={[<h2 key="greeting">{STARTUP_GREETING}</h2>, <button key="prompt" onClick={pick}>Array prompt</button>]} turns={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Array prompt" }));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("starters")).toBeNull();
    rerender(<AgentColumn agent={agent} starter={createPortal(<button onClick={pick}>Direct portal prompt</button>, host)} turns={[]} />);
    fireEvent.click(within(host).getByRole("button", { name: "Direct portal prompt" }));
    expect(pick).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("starters")).toBeNull();
    rerender(<AgentColumn agent={agent} starter={<>{createPortal(<><h2>{STARTUP_GREETING}</h2><button onClick={pick}>Portal prompt</button></>, host)}</>} turns={[]} />);
    fireEvent.click(within(host).getByRole("button", { name: "Portal prompt" }));
    expect(pick).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId("starters")).toBeNull();
    rerender(<AgentColumn agent={agent} starter={new Set([<h2 key="greeting">{STARTUP_GREETING}</h2>, <button key="prompt" onClick={pick}>Iterable prompt</button>])} turns={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Iterable prompt" }));
    expect(pick).toHaveBeenCalledTimes(4);
    expect(screen.queryByTestId("starters")).toBeNull();
    host.remove();
  });

  test("an explicit opt-out keeps a fixed fixture's title", () => {
    render(<AgentColumn agent={agent} starter={{ title: "Different agent", blurb: "Keep this.", greeting: false }} />);
    expect(screen.getByTestId("starters")).toHaveTextContent("Different agent");
    expect(screen.queryByText(STARTUP_GREETING)).toBeNull();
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

    test("composer actions sit beside Send, work from the keyboard and wait while the composer is busy", () => {
      const clear = vi.fn();
      const actions = <button type="button" onClick={clear}>Clear demo</button>;
      const { rerender } = render(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, actions }} />);
      const button = screen.getByRole("button", { name: "Clear demo" });
      const form = screen.getByTestId("composer-send").closest("form");
      expect(button.closest("form")).toBe(form);
      expect(Array.from(form.querySelectorAll("button")).at(-1)).toBe(button);
      expect(cssText).toMatch(/\.composer\s*\{[^}]*flex-wrap:\s*wrap/s); // a narrow column needs another row, not a clipped action
      expect(button).not.toHaveAttribute("aria-disabled", "true");
      button.focus();
      fireEvent.submit(button);
      fireEvent.click(button);
      expect(clear).toHaveBeenCalledTimes(1); // native keyboard activation is covered again in Chromium
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, running: true, actions }} />);
      const working = screen.getByRole("button", { name: "Clear demo" });
      expect(working).toHaveAttribute("aria-disabled", "true");
      expect(working).not.toBeDisabled(); // focus remains available to read the shared reason
      working.focus(); fireEvent.click(working);
      expect(clear).toHaveBeenCalledTimes(1);
      expect(working).toHaveAttribute("aria-describedby");
      const busyIds = working.getAttribute("aria-describedby");
      expect(document.getElementById(busyIds)).toHaveTextContent("The agent is working. Wait for its answer.");
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, actions: <button type="button" aria-describedby="why-clear" onClick={clear}>Clear demo</button> }} />);
      expect(screen.getByRole("button", { name: "Clear demo" })).toHaveAttribute("aria-describedby", "why-clear");
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, running: true, actions: <button type="button" aria-describedby="why-clear" onClick={clear}>Clear demo</button> }} />);
      const described = screen.getByRole("button", { name: "Clear demo" });
      const describedIds = described.getAttribute("aria-describedby").split(" ");
      expect(describedIds[0]).toBe("why-clear");
      expect(describedIds).toHaveLength(2);
      expect(document.getElementById(describedIds[1])).toHaveTextContent("The agent is working. Wait for its answer.");
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, actions: <button type="button" aria-describedby="why-clear" onClick={clear}>Clear demo</button> }} />);
      expect(screen.getByRole("button", { name: "Clear demo" })).toHaveAttribute("aria-describedby", "why-clear");
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, actions }} turns={[{ id: 1, you: "holding", working: true }]} />);
      fireEvent.click(screen.getByRole("button", { name: "Clear demo" }));
      expect(clear).toHaveBeenCalledTimes(1);
      rerender(<AgentColumn agent={agent} beat={<div>Approval required</div>} composer={{ kind: "chat", onSubmit() {}, actions }} />);
      expect(screen.getByRole("button", { name: "Clear demo" })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText("Respond to the approval request first.", { selector: ".sr-only" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Clear demo" }));
      expect(clear).toHaveBeenCalledTimes(1);
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {}, actions: <button type="button" disabled onClick={clear}>Clear demo</button> }} />);
      expect(screen.getByRole("button", { name: "Clear demo" })).toBeDisabled();
      rerender(<AgentColumn agent={agent} composer={{ kind: "chat", onSubmit() {} }} />);
      expect(screen.queryByRole("button", { name: "Clear demo" })).not.toBeInTheDocument();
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

  test("five views as chips, Sequence first (criterion 26); the chips switch the view and the step detail stays", () => {
    render(<EvidenceColumn {...props} />);
    const tabs = within(screen.getByTestId("evidence-tabs")).getAllByRole("button").map((b) => b.textContent);
    expect(tabs).toEqual(["Sequence", "Movie reel", "Topology", "Tokens", "Flow"]);
    expect(screen.getByTestId("evtab-sequence")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("sequence-view")).toBeInTheDocument();
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("tokens-view")).toBeInTheDocument();
    expect(screen.getByTestId("step-detail")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("evtab-topology"));
    expect(screen.getByTestId("topology-canvas")).toBeInTheDocument();
  });

  test("Movie reel as a view is the reel alone; sequence too (never both, owner 2026-11-29); the non-diagram views keep the strip", () => {
    const reels = () => document.querySelectorAll('[data-testid="movie-reel"]');
    render(<EvidenceColumn {...props} defaultView="reel" />);
    expect(reels().length).toBe(1); // reel as the view: the player
    expect(document.querySelector(".reel-vertical")).toBeNull(); // no strip under it
    fireEvent.click(screen.getByTestId("evtab-sequence"));
    expect(reels().length).toBe(0); // the reel is unmounted: never sequence + reel at once
    expect(document.querySelector(".reel-vertical")).toBeNull();
    fireEvent.click(screen.getByTestId("evtab-topology"));
    expect(document.querySelector(".reel-vertical")).not.toBeNull(); // topology keeps the strip
    expect(reels().length).toBe(1); // and the strip's frames with it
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

  test("views limits the chips; Tokens is offered without a JsonPane (criterion 26: it has its own decoder)", () => {
    const { rerender } = render(<EvidenceColumn {...props} views={["sequence", "topology"]} />);
    expect(screen.queryByTestId("evtab-reel")).toBeNull();
    rerender(<EvidenceColumn {...props} JsonView={undefined} />);
    expect(screen.getByTestId("evtab-tokens")).toBeInTheDocument();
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
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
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
  test("the exchange's claim diff through the lab's JsonPane with the changed claims marked (criterion 26 keeps it)", () => {
    render(<TokensView shown={UC1_RUN} selected={4} onSelect={vi.fn()} JsonView={JsonView} />);
    expect(screen.getByTestId("tokens-changed")).toHaveTextContent("aud, scope, client_id, act, azp");
    expect(screen.getByTestId("json-before").dataset.hot).toBe("aud,scope,client_id,act,azp");
    expect(screen.getByTestId("json-after")).toHaveTextContent(AGENT_NAME);
  });
  test("tokens the lab redacted are listed as masked, never decoded; a leaked string that is not a JWT makes no card", () => {
    render(<TokensView shown={UC1_DENY_RUN} selected={5} onSelect={() => {}} JsonView={JsonView} />);
    const cards = within(screen.getByLabelText("Tokens in this run, in order")).getAllByRole("button");
    expect(cards.length).toBeGreaterThan(0);
    cards.forEach((card) => expect(card).toHaveTextContent("Masked by the lab: not decoded on this page"));
    expect(document.body.textContent).not.toContain(TOKENS.exchanged);
    expect(screen.getByTestId("tokens-changed")).toBeInTheDocument();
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
    act(() => { result.current.stepBack(); });
    expect(result.current.held).toBe(false); // the visible cursor moved; the approval did not
    expect(result.current.unresolvedHeld).toBe(true);
    rerender({ hops: UC1_RUN, runKey: "a", intervalMs: 100 });
    expect(result.current.held).toBe(false);
    expect(result.current.unresolvedHeld).toBe(false);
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
    expect(n.text).toBe(`Step 3 of 8: ${AGENT_TOKEN_LABEL}`);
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
    expect(screen.getByTestId("now-line")).toHaveTextContent(`Now Step 3 of 8: ${AGENT_TOKEN_LABEL}`);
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

describe("Topology calls", () => {
  test("TopologyView wires each real hop and the lab JsonPane into the expanded box", async () => {
    const calls = [
      { ...UC1_RUN[0], n: 1, from: "browser", to: "agent", title: "Outgoing check", request: { body: { grant: "limited" } } },
      { ...UC1_RUN[0], n: 2, from: "agent", to: "browser", title: "Incoming reply", response: { body: { allowed: true } } },
    ];
    render(<EvidenceColumn hops={calls} shown={calls} view="topology" views={["topology"]} JsonView={JsonView} />);
    fireEvent.click(screen.getByTestId("tp-node-agent").querySelector("button"));
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
    expect(screen.getByTestId("dk-passport-received")).toHaveTextContent("Received · 1");
    fireEvent.click((await screen.findByTestId("dk-passport-received")).querySelector("button"));
    expect(await screen.findByTestId("json-request")).toHaveTextContent("limited");
  });

  test("an explicit graph keeps the run hop evidence attached to its edges", async () => {
    const calls = [
      { ...UC1_RUN[0], n: 1, from: "browser", to: "agent", title: "Outgoing check", request: { body: { grant: "limited" } } },
      { ...UC1_RUN[0], n: 2, from: "agent", to: "browser", title: "Incoming reply", response: { body: { allowed: true } } },
    ];
    const graph = {
      nodes: calls.flatMap((hop) => [{ id: hop.from, label: hop.from }, { id: hop.to, label: hop.to }]).filter((node, index, all) => all.findIndex((other) => other.id === node.id) === index),
      edges: calls.map((hop) => ({ source: hop.from, target: hop.to, label: `${hop.n}. ${hop.title}` })),
    };
    render(<EvidenceColumn hops={calls} shown={calls} view="topology" views={["topology"]} graph={graph} JsonView={JsonView} />);
    fireEvent.click(screen.getByTestId("tp-node-agent").querySelector("button"));
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
    expect(screen.getByTestId("dk-passport-received")).toHaveTextContent("Received · 1");
    fireEvent.click(screen.getByTestId("dk-passport-received").querySelector("button"));
    expect(await screen.findByTestId("json-request")).toHaveTextContent("limited");
  });
  test("an unmatched supplied edge keeps its existing hop evidence", () => {
    const supplied = { n: 99, from: "x", to: "y", title: "Existing evidenced edge" };
    const graph = graphWithRunHops({ nodes: [{ id: "x" }, { id: "y" }], edges: [{ id: "legacy", source: "x", target: "y", hop: supplied }] }, []);
    expect(graph.edges[0].hop).toBe(supplied);
  });
  test("unrepresented run hops keep every supplied edge and add only their missing evidence", () => {
    const calls = [1, 2, 3, 4].map((n) => ({ n, from: "app", to: "as1", title: `Recorded ${n}`, verdict: n === 4 ? "deny" : "ok" }));
    const graph = graphWithRunHops({ nodes: [{ id: "app", label: "Supplied app", sub: ["Its own role"] }, { id: "as1", label: "Supplied issuer" }], edges: [{ source: "app", target: "as1", label: "Static caption" }] }, calls);
    expect(graph.nodes).toEqual([{ id: "app", label: "Supplied app", sub: ["Its own role"] }, { id: "as1", label: "Supplied issuer" }]);
    expect(graph.edges[0].hop).toBe(calls[0]);
    expect(graph.edges.map((edge) => edge.hop)).toEqual(calls);
    expect(graph.edges.slice(1).every((edge) => edge.evidenceOnly)).toBe(true);
    expect(graph.edges.every((edge) => edge.source === "app" && edge.target === "as1")).toBe(true);
    expect(graph.edges.some((edge) => edge.label === "Static caption")).toBe(true);
    const idle = graphWithRunHops({ nodes: [{ id: "app", label: "Supplied app" }], edges: [{ source: "app", target: "app", label: "Static caption" }] }, []);
    expect(idle.edges[0].label).toBe("Static caption");
  });
  test("semantic app and issuer actors retain every repeated call and final refusal", () => {
    const calls = [1, 2, 3, 4].map((n) => ({ n, from: "bff", to: "idp", title: `Act ${n}`, verdict: n === 4 ? "deny" : "ok" }));
    const graph = graphWithRunHops({ nodes: [{ id: "app", label: "ID-JAG Runner (this app)", group: "app" }, { id: "as1", label: "PingFederate · IdP", group: "as1" }], edges: [{ source: "app", target: "as1" }] }, calls);
    expect(graph.nodes.map((node) => node.id)).toEqual(["app", "as1", "bff", "idp"]);
    expect(graph.nodes[0]).toEqual({ id: "app", label: "ID-JAG Runner (this app)", group: "app" });
    expect(graph.edges.map((edge) => edge.hop?.n)).toEqual(["default-0", 1, 2, 3, 4]);
    expect(graph.edges.at(-1).hop.verdict).toBe("deny");
  });
  test("an unmatched actor is added for evidence instead of hiding its route", () => {
    const hop = { n: 1, from: "app", to: "recorded-issuer", title: "Recorded route" };
    const graph = graphWithRunHops({ nodes: [{ id: "app", label: "Supplied app" }], edges: [] }, [hop]);
    expect(graph.edges[0].hop).toBe(hop);
    expect(graph.nodes.map((node) => node.id)).toEqual(["app", "recorded-issuer"]);
    expect(graph.nodes[0].label).toBe("Supplied app");
  });
  test("repeated reordered routes consume each request/response once, in run order when ids are absent", () => {
    const calls = [1, 2, 3].map((n) => ({ n, from: "a", to: "b", title: n === 2 ? "Response" : "Request" }));
    const graph = graphWithRunHops({ nodes: [{ id: "a" }, { id: "b" }], edges: [
      { id: "h2", source: "a", target: "b" },
      { source: "a", target: "b" },
      { source: "a", target: "b" },
    ] }, calls);
    expect(graph.edges.map((edge) => edge.hop?.n)).toEqual([2, 1, 3]);
    expect(new Set(graph.edges.map((edge) => edge.hop)).size).toBe(3);
    const reversed = graphWithRunHops({ nodes: [{ id: "a" }, { id: "b" }], edges: [
      { source: "a", target: "b", label: "Anonymous" },
      { id: "h1", source: "a", target: "b", label: "Named" },
    ] }, [calls[0]]);
    expect(reversed.edges[0].pending).toBe(true);
    expect(reversed.edges[1].hop).toBe(calls[0]);
  });
  test("an ordinary Evidence graph never turns a supplied-only edge into a call", async () => {
    const onSelect = vi.fn();
    const supplied = { nodes: [{ id: "browser", label: "browser" }, { id: "b" }, { id: "c" }], edges: [
      { id: "static", source: "a", target: "b", label: "Protocol geometry" },
    ] };
    render(<TopologyView graph={supplied} hops={UC1_RUN.slice(0, 1)} shown={UC1_RUN.slice(0, 1)} onSelect={onSelect} JsonView={JsonView} />);
    expect(screen.queryByTestId("dk-label-static")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "browser: show details" }));
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
    expect(onSelect).not.toHaveBeenCalledWith(expect.stringMatching(/^default-/));
  });
  test("ordinary Evidence gates joined and appended supplied hops and passports by shown", async () => {
    const onSelect = vi.fn();
    const calls = [
      { ...UC1_RUN[0], n: 1, from: "browser", to: "agent", title: "First recorded route" },
      { ...UC1_RUN[0], n: 2, from: "browser", to: "agent", title: "Second recorded route" },
      { ...UC1_RUN[0], n: 3, from: "agent", to: "browser", title: "Additional recorded reply" },
    ];
    const supplied = { nodes: [{ id: "browser", label: "browser" }, { id: "agent", label: "agent" }, { id: "other", label: "other" }], edges: [
      { id: "first", source: "browser", target: "agent", label: "First protocol route" },
      { id: "second", source: "browser", target: "agent", label: "Second protocol route" },
      { id: "placeholder", source: "browser", target: "other", label: "Future protocol route" },
    ] };
    const view = (shown) => <TopologyView graph={supplied} hops={calls} shown={shown} onSelect={onSelect} JsonView={JsonView} />;
    const rendered = render(view([]));
    expect(rendered.container.querySelectorAll(".react-flow__edge")).toHaveLength(0);
    fireEvent.click(await screen.findByRole("button", { name: "browser: show details" }));
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 0");
    expect(screen.getByTestId("dk-passport-received")).toHaveTextContent("Received · 0");
    fireEvent.click(screen.getByRole("button", { name: "browser: show details" }));
    rendered.rerender(view(calls.slice(0, 1)));
    expect(await screen.findByTestId("dk-label-first")).toHaveTextContent("First protocol route");
    expect(screen.queryByTestId("dk-label-second")).toBeNull();
    expect(screen.queryByTestId("dk-label-h3")).toBeNull();
    expect(screen.queryByTestId("dk-label-placeholder")).toBeNull();
    fireEvent.click(screen.getByTestId("dk-label-first"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "browser: show details" }));
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 1");
    expect(screen.getByTestId("dk-passport-received")).toHaveTextContent("Received · 0");
    expect(screen.queryByText("Future protocol route")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "browser: show details" }));
    rendered.rerender(view(calls));
    expect(await screen.findByTestId("dk-label-second")).toHaveTextContent("Second protocol route");
    expect(screen.getByTestId("dk-label-h3")).toHaveTextContent("3. Additional recorded reply");
    expect(screen.queryByTestId("dk-label-placeholder")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "other: show details" }));
    expect(screen.getByTestId("dk-passport-sent")).toHaveTextContent("Sent · 0");
    expect(screen.getByTestId("dk-passport-received")).toHaveTextContent("Received · 0");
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
    // The button's own timer, not a count of every pending one: a stray timer from an earlier test made the count flaky in CI.
    const set = vi.spyOn(globalThis, "setTimeout"), clear = vi.spyOn(globalThis, "clearTimeout");
    const { unmount } = render(<CopyButton text="x" />);
    await act(async () => { fireEvent.click(screen.getByTestId("copy-btn")); });
    const own = set.mock.calls.findIndex(([, delay]) => delay === 1500);
    expect(own).toBeGreaterThanOrEqual(0); // the Copied -> Copy timer is pending
    unmount();
    expect(clear).toHaveBeenCalledWith(set.mock.results[own].value); // and it is cleared with the button
    set.mockRestore(); clear.mockRestore();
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
  test("a new step in the working turn's step list (no new turn, no scrollKey from the lab) scrolls it into view (review of #872)", () => {
    const hop = (n) => ({ n, from: "agent", to: "gateway", title: `Step ${n}`, verdict: "ok" });
    const base = [{ id: 1, you: "q1", text: "a1" }, { id: 2, you: "q2", working: true, steps: [hop(1)] }];
    const { rerender } = render(<AgentColumn agent={agent} turns={base} />);
    const el = metrics();
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 150; } });
    el.scrollTop = 0;
    rerender(<AgentColumn agent={agent} turns={[base[0], { ...base[1], steps: [hop(1), hop(2)] }]} />);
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

// ---- the lab-adoption amendments (owner 2026-11-28: UI-STANDARD amendments 1-3, plus what customer-agent-LAB needs) ---------------------------------
import { readFileSync } from "node:fs";
import { join } from "node:path";
// the vendored copy lives at <vite root>/src/agent-run/ in every lab (vitest runs with the vite root as cwd); vite's ?raw gives "" for css under vitest
const cssText = readFileSync(join(process.cwd(), "src/agent-run/agent-run.css"), "utf8");

describe("amendment: re-showing a finished run does not replay it (animate: false)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("MODE", "development"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const held = UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h));
  test("animate:false shows every hop at once, nothing playing, done", () => {
    const { result } = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "old", animate: false, intervalMs: 100 }));
    expect(result.current.revealed).toBe(UC1_RUN.length);
    expect(result.current.playing).toBe(false);
    expect(result.current.done).toBe(true);
  });
  test("the default still animates, and a run that arrives later with animate:true plays after an old one was shown at once", () => {
    const { result, rerender } = renderHook((p) => useRevealedHops(p), { initialProps: { hops: UC1_RUN, runKey: "old", animate: false, intervalMs: 100 } });
    expect(result.current.done).toBe(true);
    rerender({ hops: UC1_DENY_RUN, runKey: "fresh", animate: true, intervalMs: 100 });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(true);
  });
  test("animate:false still stops at a hold the run has (pause mode)", () => {
    const { result } = renderHook(() => useRevealedHops({ hops: held, runKey: "old", animate: false }));
    expect(result.current.revealed).toBe(6);
    expect(result.current.held).toBe(true);
  });
});

describe("amendment: a terminal hold is the end of the run (holds: 'terminal')", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("MODE", "development"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const held = UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h));
  test("the reveal runs through the held hop, held stays false, done comes at the end", () => {
    const { result } = renderHook(() => useRevealedHops({ hops: held, runKey: "a", holds: "terminal", intervalMs: 100 }));
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current.revealed).toBe(held.length);
    expect(result.current.held).toBe(false);
    expect(result.current.done).toBe(true);
  });
  test("instant mode and animate:false also pass the hold", () => {
    const a = renderHook(() => useRevealedHops({ hops: held, runKey: "a", holds: "terminal", animate: false }));
    expect(a.result.current.revealed).toBe(held.length);
    expect(a.result.current.held).toBe(false);
  });
  test("EvidenceColumn holds='terminal': Replay and Save are available when the last shown hop is held", () => {
    const hops = [{ ...UC1_RUN[0] }, { ...UC1_RUN[1], verdict: "held" }];
    const common = { hops, shown: hops, started: true, JsonView, onReplay() {}, selected: null, onSelect() {} };
    const { rerender } = render(<EvidenceColumn {...common} />);
    expect(screen.getByTestId("replay-run")).toHaveAttribute("aria-disabled", "true");
    rerender(<EvidenceColumn {...common} holds="terminal" />);
    expect(screen.getByTestId("replay-run")).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("save-run")).not.toHaveAttribute("aria-disabled");
  });
});

describe("amendment: not-run hops are not paced", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubEnv("MODE", "development"); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  const ran = (n, verdict = "ok") => ({ ...UC1_RUN[0], n, verdict });
  test("the skip hops after the hop being revealed come with it, so done is not delayed by them", () => {
    const hops = [ran(1), ran(2), ran(3, "skip"), ran(4, "skip"), ran(5, "skip")];
    const { result } = renderHook(() => useRevealedHops({ hops, runKey: "a", intervalMs: 100 }));
    expect(result.current.revealed).toBe(1);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(5);
    expect(result.current.done).toBe(true);
  });
  test("a hold is never batched with the skips after it: it still stops there", () => {
    const hops = [ran(1), ran(2, "held"), ran(3, "skip")];
    const { result } = renderHook(() => useRevealedHops({ hops, runKey: "a", intervalMs: 100 }));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.revealed).toBe(2);
    expect(result.current.held).toBe(true);
  });
  test("skip hops in the middle are still revealed in order, one step with the hop before them", () => {
    const hops = [ran(1), ran(2, "skip"), ran(3)];
    const { result } = renderHook(() => useRevealedHops({ hops, runKey: "a", intervalMs: 100 }));
    expect(result.current.revealed).toBe(2); // hop 1 plus the skip that follows it, on the first render of the run
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(3);
  });
});

describe("amendment: the decision banner never claims ALLOWED for an outcome it does not know", () => {
  const props = { hops: UC1_RUN, shown: UC1_RUN, selected: null, onSelect() {}, started: true, JsonView };
  test("PERMIT, DENY and HOLD keep their words", () => {
    const { rerender } = render(<EvidenceColumn {...props} decision={{ outcome: "PERMIT", text: "t" }} />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    rerender(<EvidenceColumn {...props} decision={{ outcome: "DENY", text: "t" }} />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    rerender(<EvidenceColumn {...props} decision={{ outcome: "HOLD", text: "t" }} />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("WAITING FOR APPROVAL");
  });
  test("an unknown outcome shows its own word on a neutral card, never ALLOWED; no decision shows no banner", () => {
    const { rerender } = render(<EvidenceColumn {...props} decision={{ outcome: "STEP_UP", text: "Needs a second factor." }} />);
    const d = screen.getByTestId("verdict-banner");
    expect(d).toHaveTextContent("STEP_UP");
    expect(d).not.toHaveTextContent("ALLOWED");
    expect(d).toHaveClass("verdict");
    expect(d).toHaveAttribute("data-verdict", "none");
    rerender(<EvidenceColumn {...props} decision={{ text: "x" }} />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("RESULT");
    rerender(<EvidenceColumn {...props} decision={null} />);
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
  });
});

describe("amendment 1: the evidence column is never blank before the first run", () => {
  const empty = { hops: [], shown: [], selected: null, onSelect() {}, started: false, JsonView };
  test("a starter card with the cast, and a line under each view saying what draws there", () => {
    render(<EvidenceColumn {...empty} />);
    const card = screen.getByTestId("evidence-starter");
    expect(card).toHaveTextContent("What you will see after the first run");
    for (const id of ["browser", "idp", "agent", "gateway", "authorize", "mcp"]) expect(within(card).getByTestId(`starter-actor-${id}`)).toBeInTheDocument();
    expect(screen.getByTestId("sequence-starter")).toHaveTextContent("The sequence diagram draws here");
    for (const [v, t] of [["reel", "The movie reel fills here"], ["topology", "The delegation chain draws here"], ["tokens", "The tokens of a run appear here"]]) {
      fireEvent.click(screen.getByTestId(`evtab-${v}`));
      expect(screen.getByTestId(`${v}-starter`)).toHaveTextContent(t);
    }
    expect(screen.getAllByRole("button", { name: /Sequence|Movie reel|Topology|Tokens/ })).toHaveLength(4); // the chips stay clickable
  });
  test("the cast can be set by the lab (ids or {id, label}); a unknown id still draws a tile", () => {
    render(<EvidenceColumn {...empty} starterCast={["agent", { id: "idp", label: "PingOne" }, "odd-actor"]} />);
    expect(screen.getByTestId("starter-actor-idp")).toHaveTextContent("PingOne");
    expect(screen.getByTestId("starter-actor-odd-actor")).toBeInTheDocument();
    expect(screen.queryByTestId("starter-actor-mcp")).toBeNull();
  });
  test("a view the lab supplies keeps its own content; the card goes when the run starts", () => {
    const { rerender } = render(<EvidenceColumn {...empty} viewContent={{ sequence: <p data-testid="lab-seq">lab view</p> }} />);
    expect(screen.getByTestId("lab-seq")).toBeInTheDocument();
    expect(screen.queryByTestId("sequence-starter")).toBeNull();
    expect(screen.getByTestId("evidence-starter")).toBeInTheDocument();
    rerender(<EvidenceColumn hops={UC1_RUN} shown={UC1_RUN.slice(0, 1)} started selected={null} onSelect={() => {}} JsonView={JsonView} />);
    expect(screen.queryByTestId("evidence-starter")).toBeNull();
    expect(screen.queryByTestId("sequence-starter")).toBeNull();
  });
  test("a lab's replace slot (a hand-off summary) shows no starter card", () => {
    render(<EvidenceColumn {...empty} replace={<p data-testid="summary">hand-off</p>} />);
    expect(screen.getByTestId("summary")).toBeInTheDocument();
    expect(screen.queryByTestId("evidence-starter")).toBeNull();
  });
});

describe("amendment 2: What to type is a drop-down (the prompt picker)", () => {
  // A picked prompt types itself unless reduced motion is asked for; these tests read an instant fill (chatControls tests the typing).
  beforeEach(() => { vi.stubGlobal("matchMedia", (query) => ({ matches: /reduced-motion/.test(query), media: query, addEventListener() {}, removeEventListener() {} })); });
  afterEach(() => vi.unstubAllGlobals());
  const mk = (over = {}) => {
    const run = vi.fn(), away = vi.fn();
    const picker = { heading: "What to type · Banking", label: "Pick a prompt to run", groups: [
      { label: "Runs here", items: [{ id: "UC1", text: "Check my balance", title: "Runs UC1", testId: "wtt-UC1", onPick: run }] },
      { label: "Opens its own app", items: [{ id: "UC9", text: "Open a joint account", testId: "wtt-UC9", onPick: away }] },
    ], ...over };
    return { run, away, picker };
  };
  test("a heading, one select, one optgroup per group, an option per prompt with its test id and tooltip", () => {
    const { picker } = mk();
    render(<AgentColumn agent={agent} picker={picker} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(screen.getByTestId("wtt-heading")).toHaveTextContent("What to type · Banking");
    const sel = screen.getByTestId("wtt-select");
    expect(sel.tagName).toBe("SELECT");
    expect(sel).toHaveAccessibleName("Pick a prompt to run");
    expect([...sel.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Runs here", "Opens its own app"]);
    expect(screen.getByTestId("wtt-UC1")).toHaveTextContent("Check my balance");
    expect(screen.getByTestId("wtt-UC1")).toHaveAttribute("title", "Runs UC1");
    expect(sel.value).toBe("");
  });
  test("choosing a prompt sends it (its onPick), the select goes back to its heading, focus goes to the composer", () => {
    const { picker, run, away } = mk();
    render(<AgentColumn agent={agent} picker={picker} composer={{ kind: "chat", onSubmit() {} }} />);
    const sel = screen.getByTestId("wtt-select");
    fireEvent.change(sel, { target: { value: "UC1" } });
    expect(run).toHaveBeenCalledTimes(1);
    expect(away).not.toHaveBeenCalled();
    expect(sel.value).toBe("");
    expect(screen.getByTestId("composer-input")).toHaveFocus();
    fireEvent.change(sel, { target: { value: "UC1" } }); // the same prompt again works
    expect(run).toHaveBeenCalledTimes(2);
  });
  test("locked while the agent works: the select is disabled (nothing to operate), and a change that still arrives does nothing", () => {
    const { picker, run } = mk();
    render(<AgentColumn agent={agent} picker={picker} turns={[{ id: 1, you: "x", working: true }]} composer={{ kind: "chat", onSubmit() {} }} />);
    const sel = screen.getByTestId("wtt-select");
    expect(sel).toBeDisabled();
    expect(sel).toHaveAttribute("title", "The agent is working. Wait for its answer.");
    fireEvent.change(sel, { target: { value: "UC1" } });
    expect(run).not.toHaveBeenCalled();
    expect(sel.value).toBe("");
  });
  test("arrow-key browsing on the closed select sends nothing (WCAG 3.2.2): Enter sends the prompt reached, Escape cancels, blur forgets it", () => {
    const { picker, run } = mk();
    render(<AgentColumn agent={agent} picker={picker} composer={{ kind: "chat", onSubmit() {} }} />);
    const sel = screen.getByTestId("wtt-select");
    fireEvent.keyDown(sel, { key: "ArrowDown" });
    fireEvent.change(sel, { target: { value: "UC1" } });          // the browser changed the value because of the arrow key
    expect(run).not.toHaveBeenCalled();
    expect(sel.value).toBe("UC1");
    expect(screen.getByTestId("wtt-hint")).toHaveTextContent('Press Enter to run "Check my balance", Escape to cancel.');
    expect(sel).toHaveAttribute("aria-describedby", screen.getByTestId("wtt-hint").id);
    fireEvent.keyDown(sel, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(sel.value).toBe("");
    expect(screen.getByTestId("wtt-hint")).toHaveTextContent("");
    // Escape cancels
    fireEvent.keyDown(sel, { key: "ArrowDown" }); fireEvent.change(sel, { target: { value: "UC9" } });
    fireEvent.keyDown(sel, { key: "Escape" });
    expect(sel.value).toBe("");
    expect(screen.getByTestId("wtt-hint")).toHaveTextContent("");
    // leaving the select forgets the prompt reached
    fireEvent.keyDown(sel, { key: "ArrowDown" }); fireEvent.change(sel, { target: { value: "UC1" } });
    fireEvent.blur(sel);
    expect(sel.value).toBe("");
    fireEvent.keyDown(sel, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
  });
  test("a choice made with the mouse, touch or Enter in the open list (no arrow key just before) sends at once", () => {
    const { picker, run } = mk();
    render(<AgentColumn agent={agent} picker={picker} composer={{ kind: "chat", onSubmit() {} }} />);
    const sel = screen.getByTestId("wtt-select");
    fireEvent.keyDown(sel, { key: "Enter" });
    fireEvent.change(sel, { target: { value: "UC1" } });
    expect(run).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    fireEvent.keyDown(sel, { key: "ArrowDown" });
    vi.advanceTimersByTime(1000);                                   // an arrow key long ago does not make a later click a browse
    fireEvent.change(sel, { target: { value: "UC1" } });
    vi.useRealTimers();
    expect(run).toHaveBeenCalledTimes(2);
  });
  test.each([false, true])("fillInput shows the prompt in the composer, then sends it once (controlled: %s)", (controlled) => {
    vi.useFakeTimers();
    const { picker, run } = mk({ fillInput: true });
    const send = vi.fn();
    function Chat() {
      const [value, setValue] = useState("");
      return <AgentColumn agent={agent} picker={picker} composer={{ kind: "chat", onSubmit: (v) => send(v ?? value), ...(controlled ? { value, onChange: setValue } : {}) }} />;
    }
    render(<Chat />);
    const input = screen.getByTestId("composer-input");
    const sel = screen.getByTestId("wtt-select");
    fireEvent.change(sel, { target: { value: "UC1" } });
    expect(input).toHaveValue("Check my balance");
    expect(input).toHaveFocus();
    expect(send).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(700); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("Check my balance");
    expect(run).not.toHaveBeenCalled();
    // an edit before it goes calls the send off
    fireEvent.change(sel, { target: { value: "UC9" } });
    fireEvent.change(input, { target: { value: "Open a joint account today" } });
    act(() => { vi.advanceTimersByTime(700); });
    expect(send).toHaveBeenCalledTimes(1);
    // keyboard browsing still waits for Enter
    fireEvent.keyDown(sel, { key: "ArrowDown" });
    fireEvent.change(sel, { target: { value: "UC1" } });
    expect(screen.getByTestId("wtt-hint")).toHaveTextContent('Press Enter to run "Check my balance", Escape to cancel.');
    act(() => { vi.advanceTimersByTime(700); });
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(sel, { key: "Enter" });
    act(() => { vi.advanceTimersByTime(700); });
    expect(send).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
  test.each([false, true])("fillOnly keeps the picked draft editable after the auto-send interval until Send (controlled: %s)", (controlled) => {
    vi.useFakeTimers();
    const { picker, run } = mk({ fillInput: true, fillOnly: true });
    const send = vi.fn();
    function Lab() {
      const [value, setValue] = useState("");
      return <AgentColumn agent={agent} picker={picker} composer={{ kind: "chat", onSubmit: send, ...(controlled ? { value, onChange: setValue, onSubmit: () => send(value) } : {}) }} />;
    }
    render(<Lab />);
    const input = screen.getByTestId("composer-input");
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "UC1" } });
    expect(input).toHaveValue("Check my balance");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Check my balance on Tuesday" } });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(send).not.toHaveBeenCalled();
    fireEvent.submit(input.closest("form"));
    expect(send).toHaveBeenCalledWith("Check my balance on Tuesday");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  test("a prompt already used reads 'tried'", () => {
    const { picker } = mk();
    render(<AgentColumn agent={agent} picker={picker} turns={[{ id: 1, you: "check  my BALANCE", text: "x" }]} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(screen.getByTestId("wtt-UC1")).toHaveTextContent("Check my balance · tried");
    expect(screen.getByTestId("wtt-UC9")).not.toHaveTextContent("tried");
  });
  test("no groups, empty groups or an item without an id render nothing and do not crash; an item with no onPick is inert", () => {
    const { rerender } = render(<AgentColumn agent={agent} picker={{ heading: "h", groups: [] }} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(screen.queryByTestId("wtt-select")).toBeNull();
    rerender(<AgentColumn agent={agent} picker={{ groups: [{ label: "g", items: [] }, { label: "h", items: [{ text: "no id" }] }] }} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(screen.queryByTestId("wtt-select")).toBeNull();
    rerender(<AgentColumn agent={agent} picker={{ groups: [{ label: "g", items: [{ id: "a", text: "A" }] }] }} composer={{ kind: "chat", onSubmit() {} }} />);
    fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "a" } });
    expect(screen.getByTestId("wtt-select").value).toBe("");
  });
  test("prompt text is rendered as text, never markup", () => {
    render(<AgentColumn agent={agent} picker={{ groups: [{ label: "<b>g</b>", items: [{ id: "a", text: "<img src=x onerror=alert(1)>" }] }] }} composer={{ kind: "chat", onSubmit() {} }} />);
    expect(document.querySelector('img[src="x"]')).toBeNull();  // the injected element, not any img: the avatar is the Ping mark image
    expect(screen.getByTestId("wtt-select")).toHaveTextContent("<img src=x onerror=alert(1)>");
  });
  test("the picker, the foot and the composer sit in one dock", () => {
    const { picker } = mk();
    render(<AgentColumn agent={agent} picker={picker} foot={<p data-testid="note">no pack</p>} composer={{ kind: "chat", onSubmit() {} }} />);
    const dock = document.querySelector(".agentcol__dock");
    expect(dock).not.toBeNull();
    for (const id of ["note", "what-to-type", "composer-input"]) expect(dock.contains(screen.getByTestId(id))).toBe(true);
  });
});

describe("amendment 3: the tall column (the CSS is pinned)", () => {
  const rule = (sel) => { const m = cssText.match(new RegExp(`(?:^|\\n)\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`)); return m ? m[1] : null; };
  const wide = cssText.slice(cssText.indexOf("@media (min-width: 900px)"), cssText.indexOf("@media (min-width: 900px)") + 900);
  test("at 900px and up one column is sticky, only its transcript scrolls, and the dock stays within it", () => {
    expect(wide).toMatch(/\.agentcol \{[^}]*position: sticky/);
    expect(wide).toMatch(/\.agentcol \{[^}]*max-height: calc\(100dvh - 2 \* var\(--s-4\)\)/);
    expect(wide).not.toMatch(/height: max\(840px/);
    expect(wide).toMatch(/\.agentcol__scroll \{[^}]*overflow-y: auto/);
    expect(wide).toMatch(/\.agentcol__dock:not\(\[data-flow="console"\] \*\) \{[^}]*z-index: 2/);
    expect(wide).not.toMatch(/\.agentcol__dock:not\(\[data-flow="console"\] \*\) \{[^}]*position: sticky/);
  });
  test("no .agentcol__dock rule, in any media block or selector form, sets a max-height or an overflow (it hides Jump to latest)", () => {
    const rules = [...cssText.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(([, selectors]) => selectors.split(",").some((selector) => /\.agentcol__dock(?![\w-])/.test(selector) && !/\.agentcol__dock\s*>/.test(selector)));
    expect(rules.length).toBeGreaterThan(0);
    for (const [, selectors, declarations] of rules) {
      expect(declarations, selectors).not.toMatch(/(?:^|[\s;])max-height\s*:/);
      expect(declarations, selectors).not.toMatch(/(?:^|[\s;])overflow(?:-x|-y)?\s*:/);
    }
  });
  test("the desktop dock sizes to its content, with no height cap and no viewport-sized basis", () => {
    const desktopDock = [...wide.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(([, selectors]) => selectors.split(",").some((selector) => selector.trim() === '.agentcol__dock:not([data-flow="console"] *)'))
      .map(([, , declarations]) => declarations).join("\n");
    expect(desktopDock).toMatch(/flex: 0 1 auto/);
    expect(desktopDock).not.toMatch(/max-height/);
    expect(desktopDock).not.toMatch(/flex: 0 1 (?!auto)/);
    expect(desktopDock).toMatch(/(?:^|\s)flex-basis: auto(?:;|$)/);
    expect(desktopDock).not.toMatch(/(?:^|\s)overflow(?:-x|-y)?\s*:/);
  });
  test("an over-tall dock scrolls within itself and cannot collapse the transcript", () => {
    const body = rule(".agentcol__body");
    const scroll = rule(".agentcol__scroll");
    const dock = rule(".agentcol__dock");
    expect(body).toMatch(/flex: 1 0 160px/);
    expect(body).toMatch(/min-height: 160px/);
    expect(scroll).toMatch(/flex: 1 1 auto/);
    expect(scroll).toMatch(/min-height: 160px/);
    expect(dock).toMatch(/flex: 0 1 auto/);
    expect(dock).toMatch(/min-height: 0/);
    expect(dock).not.toMatch(/max-height/);
    expect(dock).not.toMatch(/(?:^|\s)overflow(?:-x|-y)?\s*:/);
    expect(rule(".agentcol__jump")).toMatch(/bottom: 100%/);
    for (const part of [".agentcol__beat", ".agentcol__panel"]) {
      const base = rule(part) || "";  // the panel has no base rule; an absent rule must not bypass the cap check
      expect(base).not.toMatch(/max-height/);
      expect(base).not.toMatch(/(?:^|\s)overflow(?:-x|-y)?\s*:/);
      const capped = [...wide.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .filter(([, selectors]) => selectors.split(",").some((selector) => selector.trim() === part))
        .map(([, , declarations]) => declarations).join("\n");
      expect(capped).toMatch(/max-height: calc\(100dvh - 16rem\)/);
      expect(capped).toMatch(/min-height: 0/);
      expect(capped).toMatch(/overflow-y: auto/);
    }
    const mediaStart = cssText.indexOf("@media (min-width: 900px)");
    const mediaEnd = cssText.indexOf("\n}", mediaStart);
    const capped = cssText.slice(mediaStart, mediaEnd);
    expect(capped).toContain(".agentcol__beat, .agentcol__panel { flex: 0 1 auto; min-height: 0; max-height: calc(100dvh - 16rem); overflow-y: auto; }");
  });
  test("the composer itself is no longer the sticky piece (it could cover the chips); below 900px nothing is sticky or fixed-height", () => {
    expect(rule(".agentcol__compose")).not.toMatch(/sticky/);
    const before = cssText.slice(0, cssText.indexOf("@media (min-width: 900px)"));
    expect(before).not.toMatch(/height: max\(840px/);
    expect(before).not.toMatch(/position: sticky/);
  });
  test("small fixes: step detail cap scoped to the evidence column, dark Topology tokens, the pill shadow token", () => {
    expect(cssText).toMatch(/\.evcol \.sdp \{ max-height: none; overflow: visible;/);
    expect(cssText).not.toMatch(/(^|\n)\.sdp \{/);
    expect(cssText).toMatch(/\.tp-canvas \.react-flow \{[^}]*--xy-background-color-default: var\(--surface\)/);
    expect(cssText).toMatch(/\.agentcol__jump \{[^}]*box-shadow: 0 2px 8px var\(--shadow-ink\)/);
  });
  test("the header says 'agent' when the lab has no name yet", () => {
    render(<AgentColumn agent={{}} />);
    expect(screen.getByTestId("agent-column").querySelector(".agentcol__who b")).toHaveTextContent("agent");
  });
});

describe("amendment 3, follow-up: the newest turn is kept above the pinned dock when the column is taller than the window", () => {
  let scrollBy, rect, inner;
  beforeEach(() => {
    scrollBy = vi.fn(); window.scrollBy = scrollBy;
    inner = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
    rect = Element.prototype.getBoundingClientRect;
  });
  afterEach(() => {
    Object.defineProperty(window, "innerHeight", inner);
    Element.prototype.getBoundingClientRect = rect;
    delete window.scrollBy;
  });
  // the newest turn at (top..bottom) in the window, the dock pinned at dockTop
  const layout = ({ top, bottom, dockTop }) => {
    Element.prototype.getBoundingClientRect = function () {
      const on = (t, b) => ({ top: t, bottom: b, height: b - t, left: 0, right: 100, width: 100, x: 0, y: t });
      if (this.classList?.contains("turn")) return on(top, bottom);
      if (this.classList?.contains("agentcol__dock")) return on(dockTop, dockTop + 120);
      return on(0, 0);
    };
  };
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, you: `q${i + 1}`, text: `a${i + 1}` }));
  const send = () => { const { rerender } = render(<AgentColumn agent={agent} turns={mk(1)} scrollKey="a" composer={{ kind: "chat", onSubmit() {} }} />); rerender(<AgentColumn agent={agent} turns={mk(2)} scrollKey="b" composer={{ kind: "chat", onSubmit() {} }} />); };
  test("an embedded compact Console keeps the document still", () => {
    layout({ top: 500, bottom: 640, dockTop: 580 });
    const { rerender } = render(<div data-flow="console"><AgentColumn agent={agent} turns={mk(1)} scrollKey="a" composer={{ kind: "chat", onSubmit() {} }} /></div>);
    rerender(<div data-flow="console"><AgentColumn agent={agent} turns={mk(2)} scrollKey="b" composer={{ kind: "chat", onSubmit() {} }} /></div>);
    expect(scrollBy).not.toHaveBeenCalled();
  });
  test("the tall non-Console column still follows its newest reply into view", () => {
    layout({ top: 500, bottom: 640, dockTop: 580 });
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(1)} scrollKey="a" composer={{ kind: "chat", onSubmit() {} }} />);
    rerender(<AgentColumn agent={agent} turns={mk(2)} scrollKey="b" composer={{ kind: "chat", onSubmit() {} }} />);
    expect(scrollBy).toHaveBeenCalled();
  });

  test("a reply that ends below the dock's top edge scrolls the page by just what is hidden", () => {
    layout({ top: 500, bottom: 640, dockTop: 580 });
    send();
    expect(scrollBy).toHaveBeenCalledWith({ top: 640 + 8 - 580, behavior: "auto" });
  });
  test("the page never scrolls the top of the turn out of the window", () => {
    layout({ top: 100, bottom: 900, dockTop: 580 });
    send();
    expect(scrollBy).toHaveBeenCalledWith({ top: 40, behavior: "auto" }); // top 100 - 60, not the 328 that would hide it
  });
  test("nothing moves when the turn is already above the dock", () => {
    layout({ top: 200, bottom: 400, dockTop: 580 });
    send();
    expect(scrollBy).not.toHaveBeenCalled();
  });
  test("a window shorter than the dock's position is the floor (the column is not pinned yet)", () => {
    layout({ top: 500, bottom: 700, dockTop: 2000 });
    send();
    expect(scrollBy).toHaveBeenCalledWith({ top: 700 + 8 - 700, behavior: "auto" });
  });
  test("no layout (jsdom, a hidden column) means no page scroll", () => {
    send();
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

describe("review fixes: the newest reply stays above the dock when the column's own layout changes; the Jump pill sits on the dock; skip; a hold says it ends the run", () => {
  let roCb, RO0, top0, h0;
  beforeEach(() => {
    top0 = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"); h0 = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return this.classList?.contains("turn") ? [...this.parentElement.children].indexOf(this) * 300 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 150; } });
    RO0 = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(cb) { roCb = cb; } observe() {} unobserve() {} disconnect() {} };
    window.scrollBy = vi.fn();
  });
  afterEach(() => {
    globalThis.ResizeObserver = RO0; delete window.scrollBy;
    if (top0) Object.defineProperty(HTMLElement.prototype, "offsetTop", top0); else delete HTMLElement.prototype.offsetTop;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", h0);
  });
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, you: `q${i + 1}`, text: `a${i + 1}` }));
  test("when the scroller or the dock changes size (the Now line appears) and the visitor is at the newest end, the newest reply is brought into view again", () => {
    render(<AgentColumn agent={agent} turns={mk(2)} scrollKey="a" composer={{ kind: "chat", onSubmit() {} }} />);
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    let t = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 600 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => t, set: (v) => { t = v; } });
    act(() => { roCb(); });
    expect(t).toBeGreaterThan(0);
  });
  test("it does not drag a visitor who scrolled away back down, and it does nothing on the starter", () => {
    const { rerender } = render(<AgentColumn agent={agent} starter={{ title: "x", blurb: "y" }} composer={{ kind: "chat", onSubmit() {} }} />);
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    let t = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 600 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => t, set: (v) => { t = v; } });
    act(() => { roCb(); });
    expect(t).toBe(0);                                              // no turns: the starter is not scrolled
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" composer={{ kind: "chat", onSubmit() {} }} />);
    t = 0; fireEvent.scroll(el);                                     // the visitor reads an earlier reply
    act(() => { roCb(); });
    expect(t).toBe(0);
  });
  test("the Jump to latest pill and its announcement are in the dock (so it is always just above the pinned composer)", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={mk(3)} scrollKey="a" composer={{ kind: "chat", onSubmit() {} }} />);
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 900 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => 0, set() {} });
    fireEvent.scroll(el);
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="b" composer={{ kind: "chat", onSubmit() {} }} />);
    rerender(<AgentColumn agent={agent} turns={mk(3)} scrollKey="c" composer={{ kind: "chat", onSubmit() {} }} />);
    const dock = document.querySelector(".agentcol__dock");
    expect(dock.contains(screen.getByTestId("jump-latest"))).toBe(true);
    expect(dock.contains(screen.getByTestId("jump-announce"))).toBe(true);
    expect(cssText).toMatch(/\.agentcol__jump \{[^}]*bottom: 100%/);
  });
  test("pressed is a bar as well as a tint (never colour alone); focus is scrolled clear of the pinned dock", () => {
    expect(cssText).toMatch(/\.evcol button\[aria-pressed="true"\], \.agentcol button\[aria-pressed="true"\] \{ box-shadow: inset 0 -3px 0 var\(--accent-line\)/);
    expect(cssText).toMatch(/\.agentcol__scroll :is\(button, input, select, a, \[tabindex\]\) \{ scroll-margin-bottom: 240px/);
  });
  test("EvidenceColumn: 'Show all steps' appears while the run is drawn and calls skip; the no-view text can be the lab's own", () => {
    const skip = vi.fn();
    const props = { hops: UC1_RUN, shown: UC1_RUN.slice(0, 3), selected: null, onSelect() {}, started: true, JsonView };
    const { rerender } = render(<EvidenceColumn {...props} working onSkip={skip} />);
    fireEvent.click(screen.getByTestId("skip-reveal"));
    expect(skip).toHaveBeenCalled();
    rerender(<EvidenceColumn {...props} onSkip={skip} />);
    expect(screen.queryByTestId("skip-reveal")).toBeNull();
    rerender(<EvidenceColumn {...props} view={null} noViewText="Turn one on in Quick Config." />);
    expect(screen.getByTestId("no-view")).toHaveTextContent("Turn one on in Quick Config.");
  });
  test("useRevealedHops.skip shows the rest of the run at once, up to a hold (pause) or through it (terminal)", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "development");
    const held = UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h));
    const a = renderHook(() => useRevealedHops({ hops: UC1_RUN, runKey: "a", intervalMs: 100 }));
    expect(a.result.current.revealed).toBe(1);
    act(() => { a.result.current.skip(); });
    expect(a.result.current.revealed).toBe(UC1_RUN.length);
    expect(a.result.current.playing).toBe(false);
    expect(a.result.current.done).toBe(true);
    const b = renderHook(() => useRevealedHops({ hops: held, runKey: "a", intervalMs: 100 }));
    act(() => { b.result.current.skip(); });
    expect(b.result.current.revealed).toBe(6);
    expect(b.result.current.held).toBe(true);
    const c = renderHook(() => useRevealedHops({ hops: held, runKey: "a", intervalMs: 100, holds: "terminal" }));
    act(() => { c.result.current.skip(); });
    expect(c.result.current.revealed).toBe(held.length);
    expect(c.result.current.done).toBe(true);
    vi.useRealTimers(); vi.unstubAllEnvs();
  });
  test("the instant paths also honour a terminal hold (Replay, and an answered hold in instant mode)", () => {
    vi.stubEnv("MODE", "test");
    const held = UC1_RUN.map((h) => (h.n === 6 ? { ...h, verdict: "held" } : h));
    const { result } = renderHook(() => useRevealedHops({ hops: held, runKey: "a", holds: "terminal" }));
    expect(result.current.revealed).toBe(held.length);
    act(() => { result.current.replay(); });
    expect(result.current.revealed).toBe(held.length);
    expect(result.current.held).toBe(false);
    const p = renderHook((x) => useRevealedHops(x), { initialProps: { hops: held, runKey: "a" } });
    expect(p.result.current.revealed).toBe(6);                       // pause mode stops at the hold
    p.rerender({ hops: UC1_RUN, runKey: "a" });                      // answered: carries on to the end
    expect(p.result.current.revealed).toBe(UC1_RUN.length);
    vi.unstubAllEnvs();
  });
  test("the Now line says a run that ends on a hold ends there (not 'Done')", () => {
    const hops = [{ n: 1, label: "Sign in", verdict: "ok" }, { n: 2, label: "Step-up needed", verdict: "held" }, { n: 3, label: "Tool", verdict: "skip" }];
    const n = nowOf({ shown: hops, total: 3, playing: false, held: false, done: true, last: hops[2] });
    expect(n.state).toBe("stopped");
    expect(n.text).toBe("at step 2: Step-up needed (a hold: the run ends here)");
    expect(n.word).toBe("Stopped");
    const ok = nowOf({ shown: [hops[0]], total: 1, playing: false, held: false, done: true, last: hops[0] });
    expect(ok.state).toBe("done");
  });
});

describe("review fix: a turn with an approval card shows whole when it fits (the card does not take priority over the lines under it)", () => {
  let top, height;
  beforeEach(() => {
    top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"); height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get() { return this.classList?.contains("turn") ? [...this.parentElement.children].indexOf(this) * 400 : 0; } });
  });
  afterEach(() => {
    if (top) Object.defineProperty(HTMLElement.prototype, "offsetTop", top); else delete HTMLElement.prototype.offsetTop;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
  });
  const metrics = (room) => {
    const el = screen.getByRole("region", { name: "Conversation, scrollable" });
    let t = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 2000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => room });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => t, set: (v) => { t = v; } });
    return el;
  };
  const card = <div className="approval" data-testid="card">approve?</div>;
  const turns = (n) => Array.from({ length: n }, (_, i) => (i === n - 1 ? { id: i + 1, you: "q", text: "a", extra: card } : { id: i + 1, you: "q", text: "a" }));
  const sized = (turn, approval, reply) => Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return this.classList?.contains("approval") ? approval : this.classList?.contains("turn__agent") ? reply : turn; } });
  test("the whole turn fits: its bottom (not the card's bottom) is at the scroller's bottom", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={turns(1)} scrollKey="a" />);
    const el = metrics(500); sized(300, 120, 200);
    rerender(<AgentColumn agent={agent} turns={turns(2)} scrollKey="b" />);
    expect(el.scrollTop).toBe(400 + 300 + 8 - 500);
  });
  test("the turn is too tall but the card fits: the card is whole", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={turns(1)} scrollKey="a" />);
    const el = metrics(250); sized(500, 120, 200);
    rerender(<AgentColumn agent={agent} turns={turns(2)} scrollKey="b" />);
    expect(el.scrollTop).toBe(Math.max(0, 0 + 120 + 8 - 250)); // the card's bottom at the scroller's bottom (the approval element sits at offsetTop 0 in jsdom)
  });
});

describe("Topology actor names follow the run", () => {
  test("a real run's identity provider box is not called mock", () => {
    const real = [{ ...UC1_RUN[0], n: 1, from: "agent", to: "idp", title: "Token", source: "real" }];
    render(<EvidenceColumn hops={real} shown={real} view="topology" views={["topology"]} JsonView={JsonView} />);
    expect(screen.getByTestId("tp-node-idp").textContent).toMatch(/Identity provider/);
    expect(screen.getByTestId("tp-node-idp").textContent).not.toMatch(/mock/i);
  });
});

describe("Topology names follow the next run too", () => {
  const run = (source) => [{ ...UC1_RUN[0], n: 1, from: "agent", to: "idp", title: "Token", source }];
  test.each([["real", "mock", /Mock IdP/], ["mock", "real", /Identity provider/]])("%s then %s with the same actors", (first, second, after) => {
    const view = (hops) => <EvidenceColumn hops={hops} shown={hops} view="topology" views={["topology"]} JsonView={JsonView} />;
    const { rerender } = render(view(run(first)));
    rerender(view(run(second)));
    expect(screen.getByTestId("tp-node-idp").textContent).toMatch(after);
  });
});

describe("the Console route fit keeps a small diagram large (the Reset control's pixel insets are not ratios)", () => {
  // jsdom has no layout: a fake canvas with one short route, two actors and the Reset control at its top right.
  const fakeCanvas = (width, height) => {
    const rect = (left, top, w, h) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h, x: left, y: top });
    const root = document.createElement("div");
    Object.defineProperties(root, { clientWidth: { value: width }, clientHeight: { value: height } });
    root.getBoundingClientRect = () => rect(0, 0, width, height);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("class", "react-flow__edge-path");
    path.getBBox = () => ({ x: 150, y: 20, width: 90, height: 20 });
    const control = document.createElement("div"); control.className = "tp-reset-panel";
    control.getBoundingClientRect = () => rect(width - 120, 12, 100, 36);
    const node = (left) => { const n = document.createElement("div"); n.className = "react-flow__node"; n.getBoundingClientRect = () => rect(left, 40, 150, 60); return n; };
    root.append(path, control, node(0), node(240));
    return root;
  };
  test("a 1500 x 179 canvas with its Reset control fits a two-actor diagram at a readable zoom, never the 0.2 floor", async () => {
    vi.useRealTimers(); // Direct RAF in the fit loop must not inherit a preceding suite's fake timers.
    // Avoid waiting for a first browser paint: continuous jsdom suites may run wholly offscreen.
    vi.stubGlobal("requestAnimationFrame", (callback) => setTimeout(() => callback(performance.now()), 0));
    const written = [];
    const flow = { getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: async (viewport) => { written.push(viewport); } };
    const fitted = await fitConsoleRoutes(flow, fakeCanvas(1500, 179), { expectedPaths: 1, minZoom: 0.2 });
    expect(fitted).toBe(true);
    expect(written.at(-1).zoom).toBeGreaterThan(0.5);
    vi.unstubAllGlobals();
  });
});
