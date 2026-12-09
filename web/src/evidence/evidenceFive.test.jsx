// Criterion 26 (final UI standard, 2026-12-06): the Movie reel as a player, the Run record, and Sequence's lane colours.
// Runs in a lab that vendors this folder at web/src/evidence/ (vitest + Testing Library + jsdom), from web/.
import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import MovieReel, { SPEEDS } from "./MovieReel";
import RunRecord, { outcomeOf } from "./RunRecord";
import SequenceView from "./SequenceView";
import CallLine from "./CallLine";
import StepDetailPanel from "./StepDetailPanel";
import { setJsonView } from "../components/JsonPane";
import { UC1_RUN } from "./fixtures";

const css = () => fs.readFileSync(path.join(process.cwd(), "src", "evidence", "evidence.css"), "utf8");
const motion = (reduce) => vi.stubGlobal("matchMedia", (q) => ({ matches: reduce && /reduce/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
const H = (n, extra = {}) => ({ n, from: "agent", to: "gateway", title: `Step ${n}`, kind: "gateway-check", verdict: "ok", mock: true, ...extra });

function Reel({ hops, start = null, onPick, holds }) {
  const [sel, setSel] = useState(start);
  return <MovieReel hops={hops} selected={sel} holds={holds} onSelect={(n) => { onPick?.(n); setSel(n); }} />;
}
const stageN = () => Number(screen.getByTestId("reel-stage").querySelector(".rl2-n--big").textContent);

beforeEach(() => { motion(false); try { localStorage.clear(); } catch { /* none */ } });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Movie reel player", () => {
  test("Play walks the revealed steps at the chosen speed and stops at the end; then it offers Replay", () => {
    vi.useFakeTimers();
    render(<Reel hops={[H(1), H(2), H(3)]} start={1} />);
    const steady = SPEEDS.find((s) => s.label === "Steady").ms;
    expect(steady).toBe(2500);
    expect(SPEEDS.map((s) => [s.label, s.ms])).toEqual([["Fast", 1200], ["Steady", 2500], ["Slow", 4500]]);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => { vi.advanceTimersByTime(steady - 10); });
    expect(stageN()).toBe(1);
    act(() => { vi.advanceTimersByTime(20); });
    expect(stageN()).toBe(2);
    act(() => { vi.advanceTimersByTime(steady * 5); });
    expect(stageN()).toBe(3);
    expect(screen.getByRole("button", { name: "Replay" })).toBeTruthy();
  });

  test("the chosen speed is used and remembered", () => {
    vi.useFakeTimers();
    render(<Reel hops={[H(1), H(2)]} start={1} />);
    fireEvent.change(screen.getByLabelText(/Speed/), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => { vi.advanceTimersByTime(1210); });
    expect(stageN()).toBe(2);
    cleanup();
    render(<Reel hops={[H(1), H(2)]} start={1} />);
    expect(screen.getByLabelText(/Speed/)).toHaveValue("1200");
  });

  test("Play and Next stop at a visible held hop the run is waiting at, and never answer it", () => {
    vi.useFakeTimers();
    const pick = vi.fn();
    // the reveal (holds: "pause") stops at the hold, so the held hop is the last one the player is given
    render(<Reel hops={[H(1), H(2, { verdict: "held" })]} start={1} onPick={pick} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => { vi.advanceTimersByTime(20000); });
    expect(stageN()).toBe(2);
    expect(screen.getByRole("button", { name: "Next step" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Replay" })).toBeNull();
    expect(pick).not.toHaveBeenCalledWith(3);
    expect(screen.queryByRole("button", { name: /approve|deny|answer/i })).toBeNull();
  });

  test("hops past a hold (a terminal hold, or a hold already answered): Next, Play and Prev walk every revealed step", () => {
    vi.useFakeTimers();
    // aeroguard's human-in-the-loop run with holds: "terminal": step-up held, then tool-held held
    const hops = [H(1), H(2), H(3, { verdict: "held" }), H(4, { verdict: "held" })];
    render(<Reel hops={hops} start={3} holds="terminal" />);
    const next = screen.getByRole("button", { name: "Next step" });
    expect(next).not.toBeDisabled();
    fireEvent.click(next);
    expect(stageN()).toBe(4);
    expect(screen.getByRole("button", { name: "Next step" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(stageN()).toBe(3);
    fireEvent.click(screen.getByTestId("frame-1"));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    for (let i = 0; i < 6; i += 1) act(() => { vi.advanceTimersByTime(SPEEDS[1].ms); });
    expect(stageN()).toBe(4);
    cleanup();
    render(<Reel hops={[H(1), H(2, { verdict: "held" }), H(3)]} start={2} />);
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(stageN()).toBe(3);
  });

  test("a terminal hold that ends the run offers Replay; a run waiting at its hold does not", () => {
    render(<MovieReel hops={[H(1), H(2, { verdict: "held" })]} selected={2} onSelect={() => {}} holds="terminal" />);
    expect(screen.getByRole("button", { name: "Replay" })).toBeTruthy();
    cleanup();
    render(<MovieReel hops={[H(1), H(2, { verdict: "held" })]} selected={2} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: "Play" })).toHaveAttribute("aria-disabled", "true");
  });

  test("the speed select keeps its accessible name", () => {
    render(<Reel hops={[H(1), H(2)]} start={1} />);
    expect(screen.getByLabelText("Walk-through speed")).toBeTruthy();
  });

  test("Prev and Next stop at the ends", () => {
    render(<Reel hops={[H(1), H(2)]} start={1} />);
    expect(screen.getByRole("button", { name: "Previous step" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(stageN()).toBe(2);
    expect(screen.getByRole("button", { name: "Next step" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(stageN()).toBe(1);
  });

  test("Teach shows only the parts a hop carries", () => {
    render(<Reel hops={[H(1, { spec: { why: "Without it any caller is trusted." } })]} start={1} />);
    expect(screen.getByText("Why it matters")).toBeTruthy();
    expect(screen.queryByText("What the spec says")).toBeNull();
    expect(screen.queryByText("If you skip it")).toBeNull();
  });

  test("the stage names the recorded tool and leaves the query out (criterion 19: the reel stage drops it)", () => {
    const hop = H(1, { tool: "get_balance", request: { method: "POST", url: "https://mcp.example/mcp?session=abc&x=1" }, response: { status: 200 } });
    render(<Reel hops={[hop]} start={1} />);
    const line = screen.getByTestId("reel-call-1");
    expect(line).toHaveTextContent("POST");
    expect(line.querySelector(".rl2-req__p").textContent).toBe("/mcp");
    expect(line).not.toHaveTextContent("?");
    expect(line).toHaveTextContent("200");
    expect(line).toHaveTextContent("get_balance");
    expect(line).not.toHaveTextContent("session=abc");
  });

  test("a real hop's thumbnails name the real actors", () => {
    render(<Reel hops={[H(1, { from: "browser", to: "idp", source: "real", mock: false })]} start={1} />);
    expect(screen.getByTestId("frame-1")).toHaveTextContent(/Identity provider/);
  });

  test("the filmstrip and the strip are focusable labelled regions and picking a step never moves the page", () => {
    const into = vi.spyOn(Element.prototype, "scrollIntoView");
    const winScroll = vi.fn();
    vi.stubGlobal("scrollTo", winScroll);
    vi.stubGlobal("scrollBy", winScroll);
    const { unmount } = render(<Reel hops={[H(1), H(2), H(3)]} start={1} />);
    const film = screen.getByRole("region", { name: /All steps/ });
    expect(film).toHaveAttribute("tabindex", "0");
    fireEvent.click(within(film).getByTestId("frame-3"));
    expect(stageN()).toBe(3);
    unmount();
    render(<MovieReel hops={[H(1), H(2)]} selected={1} onSelect={() => {}} strip />);
    const strip = screen.getByRole("region", { name: /Steps of this run/ });
    expect(strip).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByTestId("frame-2"));
    expect(into).not.toHaveBeenCalled();
    expect(winScroll).not.toHaveBeenCalled();
    into.mockRestore();
  });

  test("reduced motion: no moving dot and Play does not auto-advance (Prev and Next stay)", () => {
    motion(true);
    vi.useFakeTimers();
    render(<Reel hops={[H(1), H(2), H(3)]} start={1} />);
    expect(document.querySelector(".rl2-arrow__dot")).toBeNull();
    const play = screen.getByRole("button", { name: "Play" });
    expect(play).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(play);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(stageN()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(stageN()).toBe(2);
  });

  test("the stage keeps its moving dot when motion is allowed", () => {
    render(<Reel hops={[H(1)]} start={1} />);
    expect(document.querySelector(".rl2-arrow__dot")).not.toBeNull();
  });
});

describe("Run record", () => {
  const req = (url = "https://api.example/v1/x") => ({ method: "POST", url });
  test.each([
    ["deny", {}, "Refused"], ["held", {}, "Held"], ["obligation", {}, "Needs approval"], ["error", {}, "Failed"], ["skip", {}, "Not run"],
    ["ok", { request: req(), response: { status: 503 } }, "Failed"],
    ["ok", { request: req(), response: { status: 403 } }, "Refused"],
    ["ok", { request: req(), response: { status: 201 } }, "Allowed"],
    ["ok", { request: req(), response: { status: 302 } }, "Allowed"],
    ["ok", { request: req() }, "Sent"],
    ["ok", {}, "Sent"],
  ])("verdict %s with %o reads %s", (verdict, extra, word) => {
    const h = H(1, { verdict, ...extra });
    expect(outcomeOf(h, [h])[0]).toBe(word);
  });

  test("a reply to the caller is Allowed, a refused reply hop is Refused, a 4xx reply is Refused (never Allowed)", () => {
    const call = H(1, { from: "agent", to: "gateway", request: req() });
    const reply = H(2, { from: "gateway", to: "agent", answers: 1 });
    const refused = H(2, { from: "gateway", to: "agent", answers: 1, verdict: "deny" });
    const fourxx = H(2, { from: "gateway", to: "agent", answers: 1, response: { status: 403 } });
    expect(outcomeOf(reply, [call, reply])[0]).toBe("Allowed");
    expect(outcomeOf(refused, [call, refused])[0]).toBe("Refused");
    expect(outcomeOf(fourxx, [call, fourxx])[0]).toBe("Refused");
  });

  test("the API call column shortens the query, names answers and says when there is none; a row click picks the step", () => {
    const onSelect = vi.fn();
    const hops = [
      H(1, { request: req("https://idp.example/as/authorize?client_id=a&state=b"), response: { status: 302 } }),
      H(2, { from: "gateway", to: "agent", answers: 1, response: { status: 200 } }),
      H(3, { from: "agent", to: "gateway", request: req() }),
      H(4, { from: "gateway", to: "agent", answers: 3 }),
      H(5, { from: "agent", to: "llm" }),
    ];
    render(<RunRecord hops={hops} selected={null} onSelect={onSelect} />);
    expect(screen.getByTestId("rr-row-1")).toHaveTextContent("POST /as/authorize?… → 302");
    expect(screen.getByTestId("rr-row-1")).not.toHaveTextContent("client_id=a");
    expect(screen.getByTestId("rr-row-2")).toHaveTextContent("200 to call 1");
    expect(screen.getByTestId("rr-row-4")).toHaveTextContent("reply to call 3");
    expect(screen.getByTestId("rr-row-5")).toHaveTextContent("No API call");
    fireEvent.click(screen.getByTestId("rr-row-3"));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  test("each outcome is a word with its chip, never colour alone; the badge says Simulated or Real", () => {
    const { rerender } = render(<RunRecord hops={[H(1, { verdict: "deny" })]} />);
    const chip = screen.getByTestId("rr-row-1").querySelector(".rr__out");
    expect(chip).toHaveAttribute("data-state", "bad");
    expect(chip).toHaveTextContent("Refused");
    expect(screen.getByTestId("run-record")).toHaveTextContent("Simulated");
    rerender(<RunRecord hops={[H(1, { source: "real", mock: false })]} />);
    expect(screen.getByTestId("run-record")).toHaveTextContent("Real");
    expect(screen.getByTestId("run-record")).not.toHaveTextContent("Simulated");
  });

  test("a run with real and mock hops is not labelled Real over the mock ones: the badge says Mixed and each simulated row says so", () => {
    render(<RunRecord hops={[H(1, { from: "browser", to: "idp", source: "real", mock: false }), H(2), H(3, { verdict: "skip" })]} />);
    const badge = screen.getByTestId("run-record").querySelector(".rr__src");
    expect(badge).toHaveTextContent("Mixed: 1 of 2 steps real");
    expect(badge).toHaveAttribute("data-real", "mixed");
    expect(screen.getByTestId("rr-row-2")).toHaveTextContent("Simulated");
    expect(screen.getByTestId("rr-row-1")).not.toHaveTextContent("Simulated");
  });
});

describe("Sequence lane colour (arrows and box outlines only)", () => {
  test("each row carries its sender's lane, with a stroke kept at 3:1", () => {
    render(<SequenceView hops={[H(1, { from: "agent", to: "gateway" }), H(2, { from: "gateway", to: "mcp" })]} selected={null} onSelect={() => {}} />);
    const row = screen.getByTestId("row-1");
    expect(row.style.getPropertyValue("--lane")).toBe("var(--lane-agent)");
    expect(row.style.getPropertyValue("--lane-stroke")).toBe("var(--sq-stroke-agent, var(--lane-agent))");
    expect(screen.getByTestId("row-2").style.getPropertyValue("--lane-stroke")).toBe("var(--sq-stroke-gateway, var(--lane-gateway))");
  });

  test("a refused row is --status-deny and dashed with a bold label; a held or needs-approval row is --status-warn and dashed", () => {
    const sheet = css().replace(/\s+/g, " ");
    // a failed (error) step is drawn as a refusal too, as Topology and Flow draw it (kit round 3)
    expect(sheet).toMatch(/\.sq-row:is\(\[data-verdict="deny"\], \[data-verdict="error"\]\) \.sq-msg, \.sq-row:is\(\[data-verdict="deny"\], \[data-verdict="error"\]\) \.sq-albox \{ stroke: var\(--status-deny\); \}/);
    expect(sheet).toMatch(/\.sq-row:is\(\[data-verdict="deny"\], \[data-verdict="error"\]\) \.sq-msg \{ stroke-dasharray: 6 3; \}/);
    expect(sheet).toMatch(/\.sq-row:is\(\[data-verdict="deny"\], \[data-verdict="error"\]\) \.sq-al \{ fill: var\(--danger-text\); font-weight: 700; \}/);
    expect(sheet).toMatch(/\.sq-row:is\(\[data-verdict="held"\], \[data-verdict="obligation"\]\) \.sq-msg, [^{]*\{ stroke: var\(--status-warn\); \}/);
    expect(sheet).toMatch(/\.sq-row:is\(\[data-verdict="held"\], \[data-verdict="obligation"\]\) \.sq-msg \{ stroke-dasharray: 6 3; \}/);
    // lane strokes read the contrast-kept stroke, and no fill takes the lane
    expect(sheet).toMatch(/\.sq-msg \{ stroke: var\(--lane-stroke, var\(--lane, var\(--muted\)\)\); stroke-width: 2\.5; \}/);
    expect(sheet).not.toMatch(/\.sq-(msg|albox|lbox|actor)[^{]*\{[^}]*(fill|background): var\(--lane/);
  });
});

// Mock v2 acceptance (2026-12-06): findings 5, 6, 8 and 11 (the nits).
describe("round 2 (mock v2 acceptance)", () => {
  const run = [H(1, { from: "browser", to: "agent" }), H(2, { from: "agent", to: "api" }), H(3, { from: "api", to: "agent" })];
  const flat = () => css().replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");

  test("actor boxes (top and bottom) have a 3 px outline in their lane stroke and no fill tint (owner, 2026-12-06)", () => {
    const rules = [...flat().matchAll(/\.sq-lbox \{([^}]*)\}/g)].map((m) => m[1]).join(";");
    expect(rules).toMatch(/stroke-width: 3;/);
    expect(rules).not.toMatch(/stroke-width: 2;/);
    expect(rules).toMatch(/stroke: var\(--lane-stroke, var\(--lane\)\)/);
    expect(rules).toMatch(/fill: var\(--surface\)/);
    expect(rules).not.toMatch(/fill: [^;]*--lane/);
    const { container } = render(<SequenceView hops={run} selected={null} onSelect={() => {}} />);
    expect(container.querySelectorAll(".sq-lane .sq-lbox").length).toBe(6); // three actors, top and bottom
  });

  test("5: on first open (nothing selected) the card shown on the stage is the current one", () => {
    render(<MovieReel hops={run} selected={null} onSelect={() => {}} />);
    expect(stageN()).toBe(1);
    expect(screen.getByTestId("frame-1")).toHaveAttribute("aria-current", "step");
    expect(screen.getByTestId("frame-2")).not.toHaveAttribute("aria-current");
  });

  test("6: a step is coloured by its SENDER's lane: filmstrip cards, the stage outline and the strip; the route keeps one colour per box", () => {
    render(<MovieReel hops={run} selected={2} onSelect={() => {}} />);
    const card = screen.getByTestId("frame-2");
    expect(card.style.getPropertyValue("--lane")).toBe("var(--lane-agent)");
    expect(card.style.getPropertyValue("--lane-stroke")).toContain("--sq-stroke-agent");
    expect(screen.getByTestId("reel-stage").style.getPropertyValue("--lane")).toBe("var(--lane-agent)");
    const route = screen.getByTestId("reel-stage").querySelectorAll(".rl2-actor");
    expect([...route].map((r) => r.style.getPropertyValue("--lane"))).toEqual(["var(--lane-agent)", "var(--lane-api)"]);
    cleanup();
    render(<MovieReel hops={run} selected={3} onSelect={() => {}} strip />);
    expect(screen.getByTestId("frame-3").style.getPropertyValue("--lane")).toBe("var(--lane-api)");
  });

  test("11: the stage's live region announces only the step number and title, not the whole stage", () => {
    render(<MovieReel hops={[{ ...run[0], spec: { mandate: "Must sign", why: "Because", failure: "Breaks" } }]} selected={1} onSelect={() => {}} />);
    expect(screen.getByTestId("reel-stage")).not.toHaveAttribute("aria-live");
    const said = screen.getByTestId("reel-announce");
    expect(said).toHaveAttribute("aria-live", "polite");
    expect(said.textContent).toBe("Step 1 of 1: Step 1");
  });

  test("8: at 375 wide Fit never shrinks the lanes below a readable column: long names wrap and the chart scrolls sideways", () => {
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return this.classList?.contains("sq-scroll") ? 343 : 0; } });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    try {
      const cast = [H(1, { from: "browser", to: "agent" }), H(2, { from: "agent", to: "gateway" }), H(3, { from: "gateway", to: "api" }), H(4, { from: "api", to: "idp" })];
      render(<SequenceView hops={cast} selected={null} onSelect={() => {}} />);
      const svg = screen.getByTestId("sequence-svg");
      const w = Number(svg.getAttribute("viewBox").split(" ")[2]);
      expect(w).toBeGreaterThan(343);
      expect(svg.style.minWidth).toBe(`${w}px`); // drawn at full size: the scroller scrolls sideways, nothing shrinks
      // "Resource server" is wider than its lane box on one line: it wraps onto two, inside the box
      const lane = svg.querySelector('[data-actor="api"]');
      const box = lane.querySelector(".sq-lbox");
      const lines = [...lane.querySelectorAll(".sq-lt")[0].querySelectorAll("tspan")].map((t) => t.textContent);
      expect(lines).toEqual(["Resource", "server"]);
      expect(Number(box.getAttribute("width"))).toBeGreaterThanOrEqual("Resource".length * 9 + 8);
      // boxes never touch: a gap between neighbouring lane boxes
      const boxes = [...svg.querySelectorAll('.sq-lane > g:first-child .sq-lbox')].map((b) => [Number(b.getAttribute("x")), Number(b.getAttribute("width"))]);
      for (let i = 1; i < boxes.length; i += 1) expect(boxes[i][0] - (boxes[i - 1][0] + boxes[i - 1][1])).toBeGreaterThanOrEqual(8);
    } finally {
      if (desc) Object.defineProperty(HTMLElement.prototype, "clientWidth", desc);
    }
  });

  test("8: at the large text size (A+) the lane boxes still fit their names: sized at the chosen scale", () => {
    window.history.replaceState({}, "", "/lab-big/");
    localStorage.setItem("cal.ev.seq.font:/lab-big/", "large");
    const cast = [H(1, { from: "browser", to: "agent" }), H(2, { from: "agent", to: "api" })];
    render(<SequenceView hops={cast} selected={null} onSelect={() => {}} />);
    const box = screen.getByTestId("sequence-svg").querySelector('[data-actor="api"] .sq-lbox');
    // "Resource" at 1.18 x 9 px a character, plus 16 px padding
    expect(Number(box.getAttribute("width"))).toBeGreaterThanOrEqual("Resource".length * 9 * 1.18 + 16 - 0.01);
    window.history.replaceState({}, "", "/");
  });

  test("10: the step detail remembers RFC info and its text size per lab", () => {
    render(<StepDetailPanel hops={run} selected={2} onSelect={() => {}} labId="/lab-sd/" />);
    fireEvent.click(screen.getByTestId("rfc-toggle"));
    fireEvent.click(screen.getByRole("button", { name: "Larger text" }));
    expect(localStorage.getItem("cal.ev.rfcInfo:/lab-sd/")).toBe("0");
    expect(localStorage.getItem("cal.ev.sdp.zoom:/lab-sd/")).not.toBeNull();
    expect(localStorage.getItem("cal.ev.rfcInfo")).toBeNull();
  });

  test("11: the request line starts at the sender, below the arrowhead, on its own background (it never sits on an arrowhead or a lifeline)", () => {
    const hops = [H(1, { from: "agent", to: "gateway", request: { method: "POST", url: "https://gw.example/a/very/long/path/that/is/wider/than/the/arrow" } }), H(2, { from: "gateway", to: "agent", answers: 1, response: { status: 200 } })];
    const { container } = render(<SequenceView hops={hops} selected={null} onSelect={() => {}} />);
    const fo = [...container.querySelectorAll("foreignObject")];
    const xOf = (id) => Number(container.querySelector(`[data-actor="${id}"] .sq-life`).getAttribute("x1"));
    const [ag, gw] = [xOf("agent"), xOf("gateway")];
    // rightward: starts just right of the sender's lifeline
    expect(Number(fo[0].getAttribute("x"))).toBeGreaterThan(ag);
    expect(fo[0].querySelector(".sq-call").dataset.dir).toBe("right");
    // leftward: ends just left of the sender's lifeline, text aligned to it
    expect(Number(fo[1].getAttribute("x")) + Number(fo[1].getAttribute("width"))).toBeLessThan(gw);
    expect(fo[1].querySelector(".sq-call").dataset.dir).toBe("left");
    // below the arrowhead (centred on the arrow)
    const arrowY = Number(container.querySelector('[data-testid="row-1"] .sq-msg').getAttribute("y1"));
    expect(Number(fo[0].getAttribute("y"))).toBeGreaterThanOrEqual(arrowY + 5);
    expect(flat()).toMatch(/\.sq-call \.ev-call--compact \{[^}]*background: var\(--surface\)/);
  });

  test("11: the arrowhead never touches its label box or its call line (owner 2026-12-07: arrows crammed against the box)", () => {
    const hops = [H(1, { from: "agent", to: "gateway", request: { method: "POST", url: "https://gw.example/a" } }), H(2, { from: "gateway", to: "agent", answers: 1, response: { status: 200 } }), H(3, { from: "agent", to: "gateway", request: { method: "GET", url: "https://gw.example/b" } })];
    const { container } = render(<SequenceView hops={hops} selected={2} onSelect={() => {}} />);
    // arrowheads are sized in pixels, not by line width (a 9-unit head on a 2.5 px line drew 22 px tall, 36 px when selected)
    const marks = [...container.querySelectorAll("marker")];
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) {
      expect(m.getAttribute("markerUnits")).toBe("userSpaceOnUse");
      expect(Number(m.getAttribute("markerHeight"))).toBeLessThanOrEqual(12);
    }
    const half = Math.max(...marks.map((m) => Number(m.getAttribute("markerHeight")))) / 2;
    const rows = [1, 2, 3].map((n) => {
      const g = container.querySelector(`[data-testid="row-${n}"]`);
      const box = g.querySelector(".sq-albox"), fo = g.querySelector("foreignObject");
      return { y: Number(g.querySelector(".sq-msg").getAttribute("y1")), boxTop: Number(box.getAttribute("y")), boxBottom: Number(box.getAttribute("y")) + Number(box.getAttribute("height")), callTop: Number(fo.getAttribute("y")), callBottom: Number(fo.getAttribute("y")) + Number(fo.getAttribute("height")) };
    });
    for (const r of rows) {
      expect(r.y - r.boxBottom).toBeGreaterThanOrEqual(half + 4); // at least 4 px of air between the label box and the arrowhead
      expect(r.callTop - r.y).toBeGreaterThanOrEqual(half + 2); // the call line starts below the arrowhead
    }
    for (let i = 1; i < rows.length; i++) expect(rows[i].boxTop).toBeGreaterThan(rows[i - 1].callBottom); // air between a row's label and the call line above it
  });

  test("11: the first row clears the top actor boxes, also when a name wraps onto two lines", () => {
    const hops = [H(1, { from: "agent", to: "privilege", title: "A step with a long label", request: { method: "POST", url: "https://gw.example/a" } })];
    const { container } = render(<SequenceView hops={hops} selected={null} onSelect={() => {}} />);
    const bottoms = [...container.querySelectorAll('.sq-lane .sq-lbox')].filter((b) => Number(b.getAttribute("y")) < 40).map((b) => Number(b.getAttribute("y")) + Number(b.getAttribute("height")));
    expect(Math.max(...bottoms)).toBe(50); // "Privilege gateway" wraps, so the top boxes are 46 tall
    const g = container.querySelector('[data-testid="row-1"]');
    const outline = Math.max(...bottoms) + 2; // half of the 4 px agent outline
    expect(Number(g.querySelector(".sq-albox").getAttribute("y"))).toBeGreaterThan(outline);
    expect(Number(g.querySelector(".sq-hit").getAttribute("y"))).toBeGreaterThan(outline);
  });

  test("11: one wording everywhere for a step that is no API call (a chat message), and its answer is a reply to that step", () => {
    const chat = [
      { n: 1, kind: "prompt", from: "browser", to: "agent", title: "Ask", verdict: "ok", request: { body: { message: "hi" } } },
      { n: 2, kind: "reply", from: "agent", to: "browser", title: "Answer", verdict: "ok", response: { body: { text: "ok" } } },
    ];
    render(<RunRecord hops={chat} />);
    expect(screen.getByTestId("rr-row-1")).toHaveTextContent("No API call");
    expect(screen.getByTestId("rr-row-2")).toHaveTextContent("reply to step 1");
    expect(screen.getByTestId("rr-row-2")).not.toHaveTextContent("call 1");
    cleanup();
    render(<SequenceView hops={chat} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("sequence-call-1")).toHaveTextContent("No API call");
    cleanup();
    render(<MovieReel hops={chat} selected={1} onSelect={() => {}} />);
    expect(screen.getByTestId("reel-call-1")).toHaveTextContent("No API call");
    cleanup();
    render(<CallLine hop={chat[1]} hops={chat} />);
    expect(screen.getByTestId("api-call")).toHaveTextContent("Answer to step 1");
    expect(document.body.textContent).not.toMatch(/No recorded request line/);
  });

  test("11: the step detail gives the Request column room (RFC info sits under both columns)", () => {
    const rules = flat();
    expect(rules).toMatch(/\.sdp__cols\[data-rfc="on"\] \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1\.5fr\); \}/);
    expect(rules).toMatch(/\.sdp__rfc \{[^}]*grid-column: 1 \/ -1/);
  });
});

// Kit round 5 (owner 2026-12-07, option A): the shared panel carries the step's key facts and decodes each token under its raw value; the
// round-4 lab slot (stepExtra) is gone.
describe("round 5: shared step facts and per-token decoding", () => {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const jwt = (claims) => [b64({ alg: "RS256", typ: "JWT" }), b64(claims), "c2lnbmF0dXJlLXNpZw"].join(".");
  const facts = () => screen.queryByTestId("sdp-facts");
  const fact = (k) => screen.queryByTestId(`sdp-fact-${k}`);
  const call = (n, extra = {}) => H(n, { from: "agent", to: "gateway", request: { method: "POST", url: "https://gw.example/mcp" }, ...extra });
  afterEach(() => setJsonView("form"));

  test("Answered by names the actor that answered a recorded call (the receiver), Decided by names decision.by", () => {
    const hop = call(1, { response: { status: 403 }, verdict: "deny", decision: { outcome: "DENY", by: "  authorize policy  " } });
    render(<StepDetailPanel hops={[hop]} selected={1} onSelect={() => {}} />);
    const box = facts();
    expect(box).toHaveAttribute("aria-label", "Key facts of this step");
    expect(fact("answered")).toHaveTextContent(/^Answered by:\s*Gateway$/);
    expect(fact("decided")).toHaveTextContent(/^Decided by:\s*authorize policy$/);
    // after the call line, before the columns
    const sdp = screen.getByTestId("step-detail");
    const order = [screen.getByTestId("step-call"), box, sdp.querySelector(".sdp__cols")];
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("an answer hop is answered by its sender; the server's own answeredBy wins over the actor", () => {
    const hops = [call(1), H(2, { from: "gateway", to: "agent", answers: 1, response: { status: 200 } })];
    render(<StepDetailPanel hops={hops} selected={2} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/Gateway$/);
    expect(fact("decided")).toBeNull();
    cleanup();
    render(<StepDetailPanel hops={[call(1, { response: { status: 200 }, answeredBy: "tool server (local)" })]} selected={1} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/tool server \(local\)$/);
  });

  test("review fixes: an answer that records its own request is answered by its sender; a call answered by a later hop names its receiver; pairing by actors and Real labels", () => {
    const own = [call(2), H(3, { from: "mcp", to: "gateway", answers: 2, request: { method: "POST", url: "https://gw.example/answer" }, response: { status: 200 } })];
    render(<StepDetailPanel hops={own} selected={3} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/MCP tool$/);
    cleanup();
    const later = [call(1), H(2, { from: "gateway", to: "agent", answers: 1, response: { status: 200 } })];
    render(<StepDetailPanel hops={later} selected={1} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/Gateway$/);
    cleanup();
    const paired = [call(1, { from: "agent", to: "idp" }), H(2, { from: "idp", to: "agent", response: { status: 200 } })];
    render(<StepDetailPanel hops={paired} selected={2} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/Mock IdP$/);
    cleanup();
    const real = paired.map((h) => ({ ...h, source: "real", mock: false }));
    render(<StepDetailPanel hops={real} selected={2} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/Identity provider$/);
    cleanup();
    // a hold the gateway answered (428 step-up) was answered: the gateway said "not yet"
    render(<StepDetailPanel hops={[call(1, { verdict: "held", response: { status: 428 } })]} selected={1} onSelect={() => {}} />);
    expect(fact("answered")).toHaveTextContent(/Gateway$/);
  });

  test("a fact the hop does not have is not shown, and with none the box is absent (never undefined, never a guess)", () => {
    const none = [
      call(1), // a call with no answer yet
      call(1, { verdict: "held", response: undefined }),
      H(1, { from: "agent", to: "agent", response: { status: 200 } }), // a note
      H(1, { request: { body: { text: "hello" } }, response: { status: 200 } }), // a chat message: no API call
      call(1, { response: { status: 200 }, verdict: "skip", source: "not-run", answeredBy: "tool server (local)" }),
      call(1, { response: { status: 502 }, verdict: "error", answeredBy: "tool server (local)" }),
      call(1, { decision: { outcome: "PERMIT", by: {} } }),
      call(1, { decision: { outcome: "PERMIT", by: "   " }, answeredBy: 7 }),
    ];
    for (const hop of none) {
      render(<StepDetailPanel hops={[hop]} selected={1} onSelect={() => {}} />);
      expect(facts()).toBeNull();
      expect(screen.getByTestId("step-detail").textContent).not.toMatch(/undefined|Answered by|Decided by/);
      cleanup();
    }
    render(<StepDetailPanel hops={[call(1, { decision: { outcome: "PERMIT", by: "lab policy (local)" } })]} selected={1} onSelect={() => {}} />);
    expect(fact("answered")).toBeNull();
    expect(fact("decided")).toHaveTextContent(/lab policy \(local\)$/);
  });

  test("each token is decoded once, right under the raw value that carries it (request under Request, response under Response)", () => {
    setJsonView("raw");
    const reqTok = jwt({ sub: "user-req", aud: "gw" });
    const resTok = jwt({ sub: "user-res", act: { sub: "agent-1" } });
    const hop = call(1, { request: { method: "POST", url: "https://gw.example/token", headers: { "x-subject": `Bearer ${reqTok}` }, body: { subject_token: reqTok } }, response: { status: 200, body: { access_token: resTok } } });
    render(<StepDetailPanel hops={[hop]} selected={1} onSelect={() => {}} />);
    const cards = screen.getAllByTestId("decoded-token");
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toMatch(/user-req/);
    expect(cards[1].textContent).toMatch(/user-res/);
    const sdp = screen.getByTestId("step-detail");
    const heads = [...sdp.querySelectorAll("h4")];
    const reqHead = heads.find((h) => h.textContent === "Request"), resHead = heads.find((h) => h.textContent === "Response");
    const after = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(reqHead, cards[0]) && after(cards[0], resHead)).toBe(true);
    expect(after(resHead, cards[1])).toBe(true);
    expect(screen.getByRole("group", { name: "Step 1 request decoded tokens" })).toContainElement(cards[0]);
    expect(screen.getByRole("group", { name: "Step 1 response decoded tokens" })).toContainElement(cards[1]);
  });

  test("a hidden value is never decoded: a token under a secret name stays <hidden>", () => {
    const tok = jwt({ sub: "secret-holder" });
    render(<StepDetailPanel hops={[call(1, { request: { method: "POST", url: "https://gw.example/x", headers: { Authorization: `Bearer ${tok}` } }, response: { status: 200 } })]} selected={1} onSelect={() => {}} />);
    expect(screen.queryByTestId("decoded-token")).toBeNull();
    expect(screen.getByTestId("step-detail").textContent).not.toMatch(/secret-holder/);
  });

  test("the lab slot is gone: stepExtra adds nothing and the stylesheet has no .sdp__extra", () => {
    const stepExtra = vi.fn(() => <p>lab extra</p>);
    render(<StepDetailPanel hops={[call(1)]} selected={1} onSelect={() => {}} stepExtra={stepExtra} />);
    expect(stepExtra).not.toHaveBeenCalled();
    expect(screen.queryByTestId("sdp-extra")).toBeNull();
    expect(screen.queryByText("lab extra")).toBeNull();
    expect(css()).not.toMatch(/sdp__extra/);
    const src = fs.readFileSync(path.join(process.cwd(), "src", "evidence", "StepDetailPanel.jsx"), "utf8");
    expect(src).not.toMatch(/stepExtra/);
  });
});

// Auto Story (spec docs/specs/2026-12-07-auto-story.md, A4 item 5): Story's hop bubbles target each step's row by the hop's n, in every view that lists steps.
describe("data-hop-index: the step rows Story points at", () => {
  const hops = UC1_RUN;
  test("Sequence rows carry their hop's n", () => {
    render(<SequenceView hops={hops} />);
    for (const h of hops) expect(screen.getByTestId(`row-${h.n}`)).toHaveAttribute("data-hop-index", String(h.n));
  });
  test("the reel strip (Flow's rail, Topology, Tokens) and the player's filmstrip carry it", () => {
    const { unmount } = render(<MovieReel hops={hops} strip />);
    for (const h of hops) expect(screen.getByTestId(`frame-${h.n}`)).toHaveAttribute("data-hop-index", String(h.n));
    unmount();
    render(<MovieReel hops={hops} />);
    for (const h of hops) expect(document.querySelector(`[data-hop-index="${h.n}"]`)).not.toBeNull();
  });
  test("Run record rows carry it", () => {
    render(<RunRecord hops={hops} />);
    for (const h of hops) expect(screen.getByTestId(`rr-row-${h.n}`)).toHaveAttribute("data-hop-index", String(h.n));
  });
});
