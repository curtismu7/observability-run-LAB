import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SequenceView from "./SequenceView";
import MovieReel from "./MovieReel";
import StepDetailPanel from "./StepDetailPanel";
import ActorCard from "./ActorCard";
import { actorOf, actorsIn, verdictWord, verdictState } from "./lanes";
import { TOKENS, UC1_DENY_RUN, UC1_RUN } from "./fixtures";
import { setJsonView } from "../components/JsonPane";

// The parent composes the screens (Step 1 does it in App.jsx); this harness does the same so a click can be followed
// from a box to the detail it opens.
function Harness({ hops, view = "seq", start = null }) {
  const [sel, setSel] = useState(start);
  return (
    <>
      {view === "seq" ? <SequenceView hops={hops} selected={sel} onSelect={setSel} /> : <MovieReel hops={hops} selected={sel} onSelect={setSel} />}
      <StepDetailPanel hops={hops} selected={sel} onSelect={setSel} onClose={() => setSel(null)} />
    </>
  );
}
const detail = () => screen.getByTestId("step-detail");
const JWT = /[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
// Every string the page shows or announces: each text node on its own (textContent would glue neighbouring cells into
// false matches), plus the title and aria-label attributes.
function shownStrings() {
  const out = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) out.push(walk.currentNode.nodeValue);
  for (const el of document.body.querySelectorAll("[title],[aria-label]")) out.push(el.getAttribute("title") || "", el.getAttribute("aria-label") || "");
  return out;
}

beforeEach(() => { window.localStorage.clear(); setJsonView("raw"); }); // the Form | JSON choice is shared module state: the step detail tests read the JSON text unless they say Form
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("sequence view", () => {
  test("draws a tile, a top and a bottom lifeline box for every actor present, in order of first appearance", () => {
    render(<SequenceView hops={UC1_RUN} selected={null} onSelect={() => {}} />);
    const cast = actorsIn(UC1_RUN);
    expect(cast).toEqual(["browser", "idp", "bff", "gateway", "authorize", "mcp", "agent"]);
    for (const id of cast) {
      const { label } = actorOf(id);
      expect(screen.getByTestId(`actor-${id}`).textContent).toContain(label);
      expect(screen.getByRole("button", { name: `${label} actor details (top)` })).toBeTruthy();
      expect(screen.getByRole("button", { name: `${label} actor details (bottom)` })).toBeTruthy();
    }
    expect(screen.getAllByRole("button", { name: /^Step \d/ })).toHaveLength(UC1_RUN.length);
    // a same-actor hop is drawn as a note box, not an arrow
    expect(screen.getByTestId("row-8").querySelector(".sq-note")).toBeTruthy();
    expect(screen.getByTestId("row-8").querySelector(".sq-msg")).toBeNull();
  });

  test("clicking an arrow row (anywhere on it, also its label) opens that hop's step detail", () => {
    render(<Harness hops={UC1_RUN} />);
    expect(screen.queryByTestId("step-detail")).toBeNull();
    fireEvent.click(screen.getByTestId("row-5"));
    expect(detail().getAttribute("aria-label")).toBe("Step 5 detail");
    expect(within(detail()).getByRole("heading", { name: "Gateway" })).toBeTruthy();
    expect(screen.getByTestId("row-5").getAttribute("aria-current")).toBe("step");
    fireEvent.click(screen.getByTestId("row-4").querySelector("text"));
    expect(detail().getAttribute("aria-label")).toBe("Step 4 detail");
  });

  test("clicking an actor tile opens its actor card; a step in the card opens that step; a lifeline box opens the card too", () => {
    render(<Harness hops={UC1_RUN} />);
    fireEvent.click(screen.getByTestId("actor-gateway"));
    const card = screen.getByRole("dialog", { name: "Gateway actor details" });
    expect(card.textContent).toMatch(/Checks every call before a tool sees it/);
    expect(within(card).getAllByRole("button", { name: /^Open step/ }).map((b) => b.textContent)).toEqual(["5", "6", "7"]);
    expect(screen.getByTestId("actor-gateway").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(card).getByRole("button", { name: "Open step 6, Authorize" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(detail().getAttribute("aria-label")).toBe("Step 6 detail");
    expect(screen.getByTestId("decision").textContent).toContain("PERMIT");
    fireEvent.click(screen.getByRole("button", { name: "Mock IdP actor details (bottom)" }));
    expect(screen.getByRole("dialog", { name: "Mock IdP actor details" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("arrow keys move between hops and move focus with them", () => {
    render(<Harness hops={UC1_RUN} />);
    const row1 = screen.getByTestId("row-1");
    expect(row1.getAttribute("tabindex")).toBe("0");
    row1.focus();
    fireEvent.keyDown(row1, { key: "ArrowDown" });
    expect(detail().getAttribute("aria-label")).toBe("Step 2 detail");
    expect(document.activeElement).toBe(screen.getByTestId("row-2"));
    fireEvent.keyDown(screen.getByTestId("row-2"), { key: "ArrowUp" });
    expect(detail().getAttribute("aria-label")).toBe("Step 1 detail");
    fireEvent.keyDown(screen.getByTestId("row-1"), { key: "End" });
    expect(detail().getAttribute("aria-label")).toBe("Step 8 detail");
    expect(screen.getByTestId("row-8").getAttribute("tabindex")).toBe("0");
    expect(screen.getByTestId("row-1").getAttribute("tabindex")).toBe("-1");
  });

  test("slow mode reveals one step per tick, selects it, and Prev / Next hold it where the presenter puts it", () => {
    vi.useFakeTimers();
    render(<Harness hops={UC1_RUN} />);
    fireEvent.click(screen.getByRole("button", { name: "Slow" }));
    expect(screen.getByTestId("slow-badge").textContent).toBe("Slow mode — 0/8");
    expect(screen.getByTestId("row-3").getAttribute("data-pending")).toBe("true");
    act(() => { vi.advanceTimersByTime(2600); });
    expect(screen.getByTestId("slow-badge").textContent).toBe("Slow mode — 1/8");
    expect(detail().getAttribute("aria-label")).toBe("Step 1 detail");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Reveal next step" }));
    act(() => { vi.advanceTimersByTime(10000); });
    expect(screen.getByTestId("slow-badge").textContent).toBe("Slow mode — 2/8");
    expect(detail().getAttribute("aria-label")).toBe("Step 2 detail");
    fireEvent.change(screen.getByRole("combobox", { name: "Step speed" }), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByTestId("slow-badge").textContent).toBe("Slow mode — 3/8");
  });

  test("zoom and text size change the drawing and Reset puts them back", () => {
    render(<SequenceView hops={UC1_RUN} selected={null} onSelect={() => {}} />);
    const svg = screen.getByTestId("sequence-svg");
    const w = Number(svg.getAttribute("viewBox").split(" ")[2]);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByTestId("seq-zoom").textContent).toBe("110%");
    expect(Number(svg.getAttribute("width"))).toBeCloseTo(w * 1.1, 5);
    fireEvent.click(screen.getByRole("button", { name: "large text" }));
    expect(screen.getByTestId("sequence-view").getAttribute("data-font")).toBe("large");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(svg.getAttribute("data-zoom")).toBe("fit");
    expect(screen.getByTestId("sequence-view").getAttribute("data-font")).toBe("medium");
  });

  test("Fit spreads two lanes across the measured panel, not a capped island on its left", () => {
    let resized;
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback) { resized = callback; }
      observe(element) {
        Object.defineProperty(element, "clientWidth", { configurable: true, value: 900 });
        resized();
      }
      disconnect() {}
    };
    try {
      const hops = [{ n: 1, from: "browser", to: "bff", title: "This deliberately longer hop label needs its full measured width", verdict: "ok" }];
      render(<SequenceView hops={hops} selected={null} onSelect={() => {}} />);
      document.querySelector(".sq-al").getComputedTextLength = () => 300;
      Object.defineProperty(document.querySelector(".sq-scroll"), "clientWidth", { configurable: true, value: 901 });
      act(() => resized()); // measure on the next layout, then fit back to the actual panel width
      Object.defineProperty(document.querySelector(".sq-scroll"), "clientWidth", { configurable: true, value: 900 });
      act(() => resized());
      const svg = screen.getByTestId("sequence-svg");
      expect(svg.getAttribute("viewBox").split(" ")[2]).toBe("900");
      const lanes = [...svg.querySelectorAll(".sq-lane")].map((lane) => Number(lane.querySelector(".sq-life").getAttribute("x1")));
      expect(lanes[0] + lanes[1]).toBe(900); // the two measured outer margins are equal
      expect(lanes[1] - lanes[0]).toBeGreaterThan(220); // the space beside the labels is distributed between the lanes
      Object.defineProperty(document.querySelector(".sq-scroll"), "clientWidth", { configurable: true, value: 240 });
      act(() => resized());
      expect(Number(svg.getAttribute("viewBox").split(" ")[2])).toBeGreaterThan(240);
      expect(svg.style.minWidth).not.toBe("240px"); // readable lanes and horizontal scrolling on a narrow screen
    } finally { globalThis.ResizeObserver = original; }
  });

  test("Fit reserves the measured label length for each adjacent pair, in both arrow directions", () => {
    let resized;
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback) { resized = callback; }
      observe(element) {
        Object.defineProperty(element, "clientWidth", { configurable: true, value: 500 });
        resized();
      }
      disconnect() {}
    };
    try {
      const title = "A deliberately long request label that must not overlap the neighbouring actor box";
      for (const [from, to] of [["browser", "bff"], ["bff", "browser"]]) {
        const { unmount } = render(<SequenceView hops={[{ n: 1, from, to, title, verdict: "ok" }]} castHops={[{ from: "browser", to: "bff", title: "Lane order" }]} selected={null} onSelect={() => {}} />);
        const textLength = 300;
        const measuredWidth = textLength + 20; // .sq-al has 10 units of horizontal padding on each side
        document.querySelector(".sq-al").getComputedTextLength = () => textLength;
        Object.defineProperty(document.querySelector(".sq-scroll"), "clientWidth", { configurable: true, value: 501 });
        act(() => resized());
        Object.defineProperty(document.querySelector(".sq-scroll"), "clientWidth", { configurable: true, value: 500 });
        act(() => resized());
        expect(Number(document.querySelector(".sq-albox").getAttribute("width"))).toBe(measuredWidth);
        const [x1, x2] = [...document.querySelectorAll(".sq-lane")].map((lane) => Number(lane.querySelector(".sq-life").getAttribute("x1")));
        const [leftBox, rightBox] = [...document.querySelectorAll(".sq-lane")].map((lane) => ({
          x: Number(lane.querySelector(".sq-lbox").getAttribute("x")),
          width: Number(lane.querySelector(".sq-lbox").getAttribute("width")),
        }));
        const labelBox = { x: Number(document.querySelector(".sq-albox").getAttribute("x")), width: Number(document.querySelector(".sq-albox").getAttribute("width")) };
        // The centred label clears whichever adjacent actor box lies on each side, independent of arrow direction.
        expect(labelBox.x).toBeGreaterThanOrEqual(leftBox.x + leftBox.width + 12);
        expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(rightBox.x - 12);
        expect(x2 - x1).toBeGreaterThan(220);
        expect(Number(screen.getByTestId("sequence-svg").getAttribute("viewBox").split(" ")[2])).toBeGreaterThan(500); // readable and scrollable when the labels need more room
        fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
        expect(screen.getByTestId("seq-zoom").textContent).toBe("110%");
        fireEvent.click(screen.getByRole("button", { name: "Fit", exact: true }));
        expect(screen.getByTestId("sequence-svg").getAttribute("data-zoom")).toBe("fit");
        unmount();
      }
    } finally { globalThis.ResizeObserver = original; }
  });

  test("the drawing opens fitted to the width (every lane in view); − / + override it and Fit returns to it", () => {
    render(<SequenceView hops={UC1_RUN} selected={null} onSelect={() => {}} />);
    const svg = screen.getByTestId("sequence-svg");
    const w = Number(svg.getAttribute("viewBox").split(" ")[2]);
    expect(svg.getAttribute("data-zoom")).toBe("fit");
    expect(svg.getAttribute("width")).toBeNull();
    expect(svg.style.width).toBe("100%");
    expect(svg.style.maxWidth).toBe(`${w}px`); // never scaled above its natural size
    expect(screen.getByTestId("seq-fit").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(svg.getAttribute("data-zoom")).toBe("90");
    expect(Number(svg.getAttribute("width"))).toBeCloseTo(w * 0.9, 5);
    expect(screen.getByTestId("seq-fit").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByTestId("seq-zoom"));
    expect(svg.getAttribute("data-zoom")).toBe("100");
    fireEvent.click(screen.getByTestId("seq-fit"));
    expect(svg.getAttribute("data-zoom")).toBe("fit");
    expect(svg.style.width).toBe("100%");
  });
});

describe("movie reel", () => {
  test("a player: the stage shows the step (number, verdict, title, route, narrative); one filmstrip frame per hop; a click opens its detail", () => {
    render(<Harness hops={UC1_RUN} view="reel" />);
    const f1 = screen.getByTestId("frame-1");
    expect(f1.textContent).toContain("Sign-in");
    expect(f1).toHaveAttribute("aria-label", "Step 1, Sign-in, done");
    expect(screen.getByTestId("reel-stage")).toHaveTextContent(UC1_RUN[0].narrative);
    const f4 = screen.getByTestId("frame-4");
    expect(f4.textContent).toBe("4doneExchangeBFF → Mock IdP");
    fireEvent.click(f4);
    expect(screen.getByTestId("reel-stage")).toHaveTextContent(UC1_RUN[3].narrative);
    expect(f4.getAttribute("aria-current")).toBe("step");
    expect(detail().getAttribute("aria-label")).toBe("Step 4 detail");
    const diff = screen.getByTestId("claim-diff");
    const changed = [...diff.querySelectorAll('tr[data-changed="true"] td:first-child')].map((td) => td.textContent);
    expect(changed).toEqual(["aud changed", "scope changed", "azp changed", "client_id changed", "act changed"]);
    expect(diff.textContent).not.toMatch(/\biat\b|\bexp\b/);
  });

  test("a frame's request line sits under its card, not beside it (beside, it squeezed the card)", () => {
    // Read from disk: vitest turns CSS imports into empty strings. Every lab vendors this folder at web/src/evidence/ and runs tests from web/.
    // vitest runs from web/ in most labs and from the repo root in others (agent-session-guard): try both.
    const cssPath = [path.join(process.cwd(), "src", "evidence", "evidence.css"), path.join(process.cwd(), "web", "src", "evidence", "evidence.css")].find((p) => fs.existsSync(p));
    const css = fs.readFileSync(cssPath, "utf8");
    const item = css.match(/\.rl li\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(item).toMatch(/display:\s*grid/);
    expect(item).toMatch(/grid-template-rows:\s*subgrid/); // cards in one row share a height
    expect(item).toMatch(/grid-row:\s*span 2/); // card row, then its request line under it
  });

  test("arrow keys move between frames", () => {
    render(<Harness hops={UC1_RUN} view="reel" start={1} />);
    screen.getByTestId("frame-1").focus();
    fireEvent.keyDown(screen.getByTestId("frame-1"), { key: "ArrowRight" });
    expect(detail().getAttribute("aria-label")).toBe("Step 2 detail");
    expect(document.activeElement).toBe(screen.getByTestId("frame-2"));
    fireEvent.keyDown(screen.getByTestId("frame-2"), { key: "ArrowLeft" });
    expect(detail().getAttribute("aria-label")).toBe("Step 1 detail");
  });

  test("Play walks the frames at the chosen speed and stops on the last one; then it offers Replay", () => {
    vi.useFakeTimers();
    render(<Harness hops={UC1_RUN} view="reel" />);
    fireEvent.change(screen.getByLabelText(/Speed/), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(detail().getAttribute("aria-label")).toBe("Step 1 detail");
    act(() => { vi.advanceTimersByTime(1200); });
    expect(detail().getAttribute("aria-label")).toBe("Step 2 detail");
    // one tick per act(), so React renders between ticks the way a browser does
    for (let i = 0; i < 10; i += 1) act(() => { vi.advanceTimersByTime(1200); });
    expect(detail().getAttribute("aria-label")).toBe("Step 8 detail");
    expect(screen.getByRole("button", { name: "Replay" })).toBeTruthy();
  });

  test("a hop that did not run sits behind a chip and is shown faint when asked", () => {
    render(<MovieReel hops={UC1_DENY_RUN} selected={null} onSelect={() => {}} />);
    expect(screen.queryByTestId("frame-7")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ 1 hops not in this run" }));
    expect(screen.getByTestId("frame-7").getAttribute("data-verdict")).toBe("skip");
    expect(screen.getByTestId("frame-7").textContent).toContain("not in this path");
  });
});

describe("step detail", () => {
  test("a gateway hop shows its filter chain; a deny marks where it stopped, in words", () => {
    render(<StepDetailPanel hops={UC1_DENY_RUN} selected={5} onSelect={() => {}} />);
    expect(screen.getByTestId("sdp-status").textContent).toBe("denied");
    const items = [...screen.getByTestId("stages").querySelectorAll("li")].map((li) => li.textContent);
    expect(items[2]).toBe("failScopethe token does not carry accounts:read (stopped here)");
    expect(items.filter((t) => t.includes("stopped here"))).toHaveLength(1);
    expect(screen.getByLabelText("Step 5 response").textContent).toMatch(/"status": 403/);
  });

  test("the request and response are JSON panes with the Form | JSON toggle; Form reads the status and marks it important", () => {
    setJsonView("form");
    render(<StepDetailPanel hops={UC1_DENY_RUN} selected={5} onSelect={() => {}} />);
    const res = screen.getByLabelText("Step 5 response");
    expect(res.tagName).toBe("DIV");
    expect(res.textContent).toContain("403");
    expect(res.querySelector('[data-hot="true"]').textContent).toContain("403"); // status is this lab's important key for a hop
    expect(within(detail()).getAllByRole("button", { name: "JSON" })).toHaveLength(2); // request and response
  });

  test("an object claim in the diff (act) goes through the JSON pane with no toggle of its own; a plain claim stays text", () => {
    setJsonView("form");
    render(<StepDetailPanel hops={UC1_RUN} selected={4} onSelect={() => {}} />);
    const row = (name) => [...screen.getByTestId("claim-diff").querySelectorAll("tbody tr")].find((tr) => tr.firstChild.textContent.startsWith(name));
    expect(row("act").querySelector(".jsonbox")).not.toBeNull();
    expect(row("act").querySelector(".jsonbox__toggle")).toBeNull();
    expect(row("scope").querySelector(".jsonbox")).toBeNull();
  });

  test("a stage note that already says it stopped there (the engine writes that) is not doubled", () => {
    const hops = [{ ...UC1_DENY_RUN[4], stages: [{ name: "Scope", result: "fail", note: "the token does not carry accounts:read (stopped here)" }] }];
    render(<StepDetailPanel hops={hops} selected={5} onSelect={() => {}} />);
    expect(screen.getByTestId("stages").textContent).toBe("failScopethe token does not carry accounts:read (stopped here)");
  });

  test("a hop that alters nothing says so", () => {
    render(<StepDetailPanel hops={UC1_RUN} selected={5} onSelect={() => {}} />);
    expect(screen.getByTestId("nothing-changed").textContent).toBe("Nothing changed — this hop carries the request without altering it.");
  });

  test("spec.none says no specification governs the hop, with why and the failure mode", () => {
    render(<StepDetailPanel hops={UC1_RUN} selected={8} onSelect={() => {}} />);
    const col = screen.getByTestId("rfc-column");
    expect(screen.getByTestId("spec-none").textContent).toBe("No specification governs this hop.");
    expect(col.textContent).toContain(UC1_RUN[7].spec.why);
    expect(col.textContent).toContain(UC1_RUN[7].spec.failure);
    expect(col.textContent).not.toContain("What the specification requires");
  });

  test("the RFC column carries why, the mandate with its references (labels, no links) and the failure", () => {
    render(<StepDetailPanel hops={UC1_RUN} selected={4} onSelect={() => {}} />);
    const col = screen.getByTestId("rfc-column");
    for (const h of ["Why it works this way", "What the specification requires", "Common failure mode"]) expect(within(col).getByRole("heading", { name: h })).toBeTruthy();
    const refs = within(col).getAllByRole("listitem").map((li) => li.firstChild.textContent);
    expect(refs).toEqual(["RFC 8693 §2.1", "RFC 8693 §4.1"]);
    for (const li of within(col).getAllByRole("listitem")) expect(li.querySelector(".ev-ref-url").textContent).toMatch(/https:\/\//);
    expect(col.querySelector("a")).toBeNull();
  });

  test("Prev / Next step through the run and close calls onClose", () => {
    const onClose = vi.fn();
    function P() { const [s, setS] = useState(1); return <StepDetailPanel hops={UC1_RUN} selected={s} onSelect={setS} onClose={onClose} />; }
    render(<P />);
    expect(screen.getByRole("button", { name: "Previous step" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(detail().getAttribute("aria-label")).toBe("Step 2 detail");
    fireEvent.click(screen.getByRole("button", { name: "Larger text" }));
    expect(screen.getByTestId("sdp-zoom").textContent).toBe("130%");
    fireEvent.click(screen.getByRole("button", { name: "Close step detail" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("the RFC info toggle is remembered across mounts", () => {
    const { unmount } = render(<StepDetailPanel hops={UC1_RUN} selected={4} onSelect={() => {}} />);
    const btn = screen.getByTestId("rfc-toggle");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("rfc-column")).toBeNull();
    // remembered per lab (criterion 26): the key carries the lab's id, here the page path's first segment ("/" at the origin root)
    expect(window.localStorage.getItem(`cal.ev.rfcInfo:${window.location.pathname.split("/").filter(Boolean)[0] ? `/${window.location.pathname.split("/").filter(Boolean)[0]}/` : "/"}`)).toBe("0");
    expect(window.localStorage.getItem("cal.ev.rfcInfo")).toBeNull();
    unmount();
    render(<StepDetailPanel hops={UC1_RUN} selected={4} onSelect={() => {}} />);
    expect(screen.getByTestId("rfc-toggle").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("rfc-column")).toBeNull();
  });

  test("the RFC info toggle still works when storage throws on every access", () => {
    const own = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("SecurityError: storage disabled"); } });
    try {
      render(<Harness hops={UC1_RUN} start={4} />);
      const btn = screen.getByTestId("rfc-toggle");
      expect(btn.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(btn);
      expect(btn.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      fireEvent.click(screen.getByRole("button", { name: "Larger text" }));
      expect(screen.getByTestId("seq-zoom").textContent).toBe("110%");
    } finally {
      if (own) Object.defineProperty(window, "localStorage", own); else delete window.localStorage;
    }
  });
});

describe("actor card", () => {
  test("an actor no table describes still gets a card with its steps", () => {
    const hops = [{ ...UC1_RUN[0], to: "lab-widget" }];
    render(<ActorCard actorId="lab-widget" hops={hops} onSelect={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("dialog", { name: "lab-widget actor details" }).textContent).toContain("An actor this lab does not describe.");
    expect(screen.getByRole("button", { name: "Open step 1, Sign-in" })).toBeTruthy();
  });
});

describe("no token the fixture redacted is rendered", () => {
  test.each([["UC1", UC1_RUN]])("%s: every view, every hop and every actor card, no JWT-shaped string", (_, hops) => {
    for (const view of ["seq", "reel"]) {
      render(<Harness hops={hops} view={view} />);
      const seen = [];
      for (const h of hops) {
        const box = view === "seq" ? screen.queryByTestId(`row-${h.n}`) : screen.queryByTestId(`frame-${h.n}`);
        if (!box) continue;
        fireEvent.click(box);
        seen.push(...shownStrings());
      }
      if (view === "seq") for (const id of actorsIn(hops.filter((h) => h.verdict !== "skip"))) { fireEvent.click(screen.getByTestId(`actor-${id}`)); seen.push(...shownStrings()); }
      for (const t of seen) {
        expect(t.match(JWT)?.[0]).toBeUndefined();
        for (const raw of Object.values(TOKENS)) expect(t).not.toContain(raw);
      }
      cleanup();
    }
  });
});

describe("the screens show what the server sent", () => {
  test("a token the server left in (Mock keeps MOCK tokens raw) is shown as sent, not rewritten", () => {
    const hop = UC1_DENY_RUN.find((h) => h.n === 6);
    const raw = hop.response.body.leaked;
    render(<StepDetailPanel hops={UC1_DENY_RUN} selected={6} onSelect={() => {}} />);
    expect(screen.getByLabelText("Step 6 response").textContent).toContain(`"leaked": "${raw}"`);
  });
});

describe("review fixes", () => {
  test("closing the actor card returns focus to the tile that opened it", () => {
    render(<Harness hops={UC1_RUN} />);
    const tile = screen.getByTestId("actor-gateway");
    tile.focus();
    fireEvent.click(tile);
    expect(document.activeElement.getAttribute("aria-label")).toBe("Close Gateway details");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(document.activeElement).toBe(screen.getByTestId("actor-gateway"));
  });

  test("inherited object keys are not actors", () => {
    for (const id of ["__proto__", "constructor", "toString"]) {
      const a = actorOf(id);
      expect(a.lane).toBe("neutral");
      expect(a.label).toBe(id);
    }
  });

  test("lifeline boxes stay clickable but are not extra tab stops", () => {
    render(<Harness hops={UC1_RUN} />);
    const boxes = screen.getAllByRole("button", { name: /actor details \((top|bottom)\)/ });
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) expect(b.getAttribute("tabindex")).toBe("-1");
  });

  test("spec references show their URL as text, reachable without hover", () => {
    const ex = UC1_RUN.find((h) => h.spec?.refs?.length);
    render(<StepDetailPanel hops={UC1_RUN} selected={ex.n} onSelect={() => {}} />);
    const list = screen.getByRole("list", { name: "Specification references" });
    expect(list.textContent).toContain(ex.spec.refs[0].url);
  });
});

// Reel depth: the engine lists AI-DEMO2's not-in-path steps (verdict skip) after the hops that ran. Here one skip sits mid-list
// on purpose, to prove the screens draw every skip after the hops that ran whatever order they arrive in.
const SKIP = (n, kind, from, to) => ({ n, kind, label: kind, from, to, verdict: "skip", mock: true, note: `No ${kind}: not in this run.`, request: {}, response: {}, title: kind, narrative: kind, fact: "not in this path", spec: { none: true, why: "No specification governs this.", failure: "Drawing it as if it ran." } });
const NOT_RUN = [...UC1_RUN.slice(0, 3), SKIP(4, "step-up", "authorize", "hitl"), ...UC1_RUN.slice(3).map((h) => ({ ...h, n: h.n + 1 })), SKIP(10, "database-query", "api", "database")];
const RAN_NS = [1, 2, 3, 5, 6, 7, 8, 9];
const ids = (prefix) => [...document.querySelectorAll(`[data-testid^="${prefix}"]`)].map((el) => Number(el.getAttribute("data-testid").slice(prefix.length)));

describe("hops not in this run", () => {
  test("sequence: hidden by default; the chip (aria-expanded) shows them faint, after every hop that ran", () => {
    render(<SequenceView hops={NOT_RUN} selected={null} onSelect={() => {}} />);
    expect(ids("row-")).toEqual(RAN_NS);
    expect(screen.getByTestId("sequence-svg").getAttribute("aria-label")).toBe("Sequence diagram, 8 steps");
    const chip = screen.getByRole("button", { name: "+ 2 hops not in this run" });
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("actor-database")).toBeNull();
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(ids("row-")).toEqual([...RAN_NS, 4, 10]);
    expect(screen.getByTestId("row-4").getAttribute("data-verdict")).toBe("skip");
    expect(screen.getByTestId("row-10").getAttribute("aria-label")).toMatch(/not in this path/);
    expect(screen.getByTestId("actor-database")).toBeTruthy();
  });

  test("sequence: arrow keys never land on a hidden hop", () => {
    render(<Harness hops={NOT_RUN} start={3} />);
    fireEvent.keyDown(screen.getByTestId("row-3"), { key: "ArrowDown" });
    expect(detail().getAttribute("aria-label")).toBe("Step 5 detail");
    fireEvent.keyDown(screen.getByTestId("row-5"), { key: "End" });
    expect(detail().getAttribute("aria-label")).toBe("Step 9 detail");
    fireEvent.keyDown(screen.getByTestId("row-9"), { key: "ArrowDown" });
    expect(detail().getAttribute("aria-label")).toBe("Step 9 detail");
  });

  test("movie reel: same collapse, same order, and the keys skip hidden frames", () => {
    render(<Harness hops={NOT_RUN} view="reel" start={3} />);
    expect(ids("frame-")).toEqual(RAN_NS);
    expect(screen.getByText("step-up, database-query did not run. Click to show them faint.")).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId("frame-3"), { key: "ArrowRight" });
    expect(detail().getAttribute("aria-label")).toBe("Step 5 detail");
    fireEvent.keyDown(screen.getByTestId("frame-5"), { key: "End" });
    expect(detail().getAttribute("aria-label")).toBe("Step 9 detail");
    fireEvent.click(screen.getByRole("button", { name: "+ 2 hops not in this run" }));
    expect(ids("frame-")).toEqual([...RAN_NS, 4, 10]);
    expect(screen.getByTestId("frame-10").getAttribute("data-verdict")).toBe("skip");
  });

  test("step detail: Prev / Next stay among the hops that ran; a skipped hop shows its note and walks the full list", () => {
    function P({ start }) { const [s, setS] = useState(start); return <StepDetailPanel hops={NOT_RUN} selected={s} onSelect={setS} />; }
    const { unmount } = render(<P start={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(detail().getAttribute("aria-label")).toBe("Step 5 detail");
    unmount();
    render(<P start={9} />);
    expect(screen.getByRole("button", { name: "Next step" }).disabled).toBe(true);
    cleanup();
    render(<P start={4} />);
    expect(screen.getByTestId("sdp-status").textContent).toBe("not in this path");
    expect(detail().textContent).toContain("No step-up: not in this run.");
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(detail().getAttribute("aria-label")).toBe("Step 9 detail");
  });
});

describe("Rule 24b: tokens in a step's request/response are decoded under the panes", () => {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const jwtOf = (header, claims, sig = "c2lnbmF0dXJl") => [b64(header), b64(claims), sig].join(".");
  test("an access_token in a response body gets a decoded-token block with Header, Payload, Signature", () => {
    const token = jwtOf({ alg: "RS256", kid: "mock-key-1" }, { sub: "travel-assistant", aud: "https://gateway.mock.example", scope: "accounts:read" });
    const hop = { ...UC1_DENY_RUN.find((h) => h.n === 6), response: { status: 200, headers: {}, body: { access_token: token, token_type: "Bearer", expires_in: 300 } } };
    render(<StepDetailPanel hops={[hop]} selected={6} onSelect={() => {}} />);
    const decoded = screen.getByTestId("decoded-token");
    expect(decoded.textContent).toMatch(/access_token/);
    for (const h of ["Header", "Payload", "Signature"]) expect(within(decoded).getByText(h)).toBeTruthy();
    expect(decoded.textContent).toMatch(/RS256/);
    expect(decoded.textContent).toMatch(/travel-assistant/);
    expect(decoded.textContent).toMatch(/accounts:read/);
  });
});

describe("verdict words: a failure is not a refusal", () => {
  test("an error hop reads 'failed' (bad), a deny hop still reads 'denied' (bad)", () => {
    expect(verdictWord("error")).toBe("failed");
    expect(verdictState("error")).toBe("bad");
    expect(verdictWord("deny")).toBe("denied");
    expect(verdictWord("error")).not.toBe(verdictWord("deny"));
  });
  test("the other verdicts keep their words and states", () => {
    expect(verdictWord("ok")).toBe("done");
    expect(verdictWord(undefined)).toBe("done");
    expect(verdictWord("held")).toBe("held");
    expect(verdictWord("obligation")).toBe("needs approval");
    expect(verdictWord("skip")).toBe("not in this path");
    expect(verdictState("held")).toBe("warn");
    expect(verdictState("skip")).toBe("info");
  });
});

describe("SequenceView castHops and actorStrip (the agent-run page)", () => {
  test("castHops draws every lane before the first hop lands, and nothing shifts when hops arrive", () => {
    const { rerender } = render(<SequenceView hops={[]} castHops={UC1_RUN} selected={null} onSelect={() => {}} />);
    expect(screen.queryByTestId("sequence-empty")).toBeNull();
    const lanes = () => [...document.querySelectorAll(".sq-lane")].map((l) => l.dataset.actor);
    expect(lanes()).toEqual(actorsIn(UC1_RUN));
    rerender(<SequenceView hops={UC1_RUN.slice(0, 2)} castHops={UC1_RUN} selected={null} onSelect={() => {}} />);
    expect(lanes()).toEqual(actorsIn(UC1_RUN));
  });
  test("without castHops nothing changes: no hops is the empty state, lanes follow the hops shown", () => {
    const { rerender } = render(<SequenceView hops={[]} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("sequence-empty")).toBeInTheDocument();
    rerender(<SequenceView hops={UC1_RUN.slice(0, 2)} selected={null} onSelect={() => {}} />);
    expect([...document.querySelectorAll(".sq-lane")].map((l) => l.dataset.actor)).toEqual(actorsIn(UC1_RUN.slice(0, 2)));
  });
  test("actorStrip={false} drops the actor chips; the lane boxes still open the actor card", () => {
    const { rerender } = render(<SequenceView hops={UC1_RUN} selected={null} onSelect={() => {}} />);
    expect(document.querySelectorAll(".sq-actor").length).toBe(actorsIn(UC1_RUN).length);
    rerender(<SequenceView hops={UC1_RUN} selected={null} onSelect={() => {}} actorStrip={false} />);
    expect(document.querySelectorAll(".sq-actor").length).toBe(0);
    fireEvent.click(screen.getAllByRole("button", { name: /actor details/ })[0]);
    expect(document.querySelector(".ev-actorcard-dialog, [data-testid=actor-card]")).not.toBeNull();
  });
});

describe("actor labels follow the hop's source", () => {
  const hop = (source) => ({ n: 1, kind: "sign-in", from: "browser", to: "idp", title: "Sign-in", verdict: "ok", source });
  test("a real hop never reads as mock; a mock hop still does", () => {
    render(<MovieReel hops={[hop("real")]} />);
    expect(screen.getByRole("button", { name: /Step 1/ }).textContent).toMatch(/Identity provider/);
    expect(document.body.textContent).not.toMatch(/mock/i);
    cleanup();
    render(<MovieReel hops={[hop("mock")]} />);
    expect(screen.getByRole("button", { name: /Step 1/ }).textContent).toMatch(/Mock IdP/);
    for (const id of ["idp", "llm"]) { expect(actorOf(id, true).role).not.toMatch(/mock/i); expect(actorOf(id).role).toMatch(/mock/i); }
  });
  test("the sequence view, its actor card and the step detail follow the source too", () => {
    render(<SequenceView hops={[hop("real")]} selected={null} onSelect={() => {}} />);
    expect(document.body.textContent).toMatch(/Identity provider/);
    expect(document.body.textContent).not.toMatch(/mock/i);
    cleanup();
    render(<ActorCard actorId="idp" hops={[hop("real")]} onSelect={() => {}} onClose={() => {}} />);
    expect(document.body.textContent).not.toMatch(/mock|consent/i);
    cleanup();
    render(<StepDetailPanel hops={[hop("real")]} selected={1} onSelect={() => {}} onClose={() => {}} />);
    expect(document.body.textContent).not.toMatch(/mock/i);
  });
  test("a real run's lanes are named from the whole cast, before any step is revealed", () => {
    render(<SequenceView hops={[]} castHops={[hop("real")]} selected={null} onSelect={() => {}} />);
    expect(document.body.textContent).toMatch(/Identity provider/);
    expect(document.body.textContent).not.toMatch(/mock/i);
  });
  test("the real model text claims nothing a step may not show", () => {
    const m = actorOf("llm", true);
    expect(`${m.role} ${m.sees}`).not.toMatch(/gateway|propose|tools it may call/i);
  });
});

// Owner, 2026-12-06 ("fix the label overflow"). The step label box was sized at 7 px a character, too narrow for its
// 16 px semi-bold text, so long titles ran past the outline. The box now takes the drawn text's measured length plus padding.
describe("SequenceView label boxes fit their text", () => {
  const MEASURED = 400;
  let had;
  beforeEach(() => { had = SVGElement.prototype.getComputedTextLength; SVGElement.prototype.getComputedTextLength = function () { return this.classList.contains("sq-al") ? MEASURED : 0; }; });
  afterEach(() => { if (had) SVGElement.prototype.getComputedTextLength = had; else delete SVGElement.prototype.getComputedTextLength; });
  test("each label box is the measured text width plus padding", () => {
    render(<SequenceView hops={UC1_RUN} selected={null} onSelect={() => {}} />);
    const boxes = screen.getByTestId("sequence-svg").querySelectorAll(".sq-albox");
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) expect(Number(b.getAttribute("width"))).toBeGreaterThanOrEqual(MEASURED + 12);
  });
});

// Owner answer (e), 2026-12-06: Sequence's request line under each arrow shows the path only, a query as "?…"; the full call stays in the
// arrow's <title> and in the step detail.
describe("sequence request line: path only", () => {
  const Q = { n: 1, kind: "sign-in", from: "browser", to: "idp", title: "Sign in", verdict: "ok",
    request: { method: "GET", url: "https://idp.example/as/authorize?client_id=demo-app&scope=openid" }, response: { status: 302 } };
  const P = { n: 2, kind: "api-call", from: "agent", to: "api", title: "Read balance", verdict: "ok", request: { method: "GET", url: "https://api.example/accounts/7" }, response: { status: 200 } };
  const T = { n: 3, kind: "prompt", from: "browser", to: "agent", title: "Ask", verdict: "ok", request: { text: "Is my balance ok?" } };
  test("a query becomes ?… on the line, and the title keeps the whole call", () => {
    const { container } = render(<SequenceView hops={[Q, P, T]} selected={null} onSelect={() => {}} />);
    const line = screen.getByTestId("sequence-call-1").querySelector(".ev-call__request").textContent;
    expect(line).toBe("GET /as/authorize?…");
    const titles = [...container.querySelectorAll("title")].map((t) => t.textContent);
    expect(titles.some((t) => t.includes("client_id=demo-app"))).toBe(true);
    expect(screen.getByTestId("sequence-call-2").querySelector(".ev-call__request").textContent).toBe("GET /accounts/7");
    expect(screen.getByTestId("sequence-call-3").querySelector(".ev-call__request").textContent).toBe("Is my balance ok?");
  });
  test("the step detail still shows the full address", () => {
    render(<Harness hops={[Q]} start={1} />);
    expect(detail().textContent).toContain("client_id=demo-app");
  });
});

// vitest runs from web/ in most labs and from the repo root in others (agent-session-guard): try both.
const readEvidenceCss = () => fs.readFileSync([path.join(process.cwd(), "src", "evidence", "evidence.css"), path.join(process.cwd(), "web", "src", "evidence", "evidence.css")].find((p) => fs.existsSync(p)), "utf8");

// Criterion 19 on the reel stage: the query is left out (no "?…"), the path is never cut with an ellipsis, a request recorded as text
// loses its query too; the full line stays in the title.
describe("reel request chip: path only, never cut", () => {
  const Q = { n: 1, kind: "sign-in", from: "browser", to: "idp", title: "Sign in", verdict: "ok",
    request: { method: "GET", url: "https://idp.example/as/authorize?client_id=demo-app&scope=openid" }, response: { status: 302 } };
  const T = { n: 2, kind: "api-call", from: "agent", to: "api", title: "Read", verdict: "ok", request: { text: "GET https://api.example/accounts?id=7 HTTP/1.1\nhost: api.example" } };
  test("a URL's query is left out of the chip and kept in the title", () => {
    render(<MovieReel hops={[Q]} selected={1} onSelect={() => {}} />);
    const chip = screen.getByTestId("reel-call-1");
    expect(chip.querySelector(".rl2-req__p").textContent).toBe("/as/authorize");
    expect(chip.textContent).not.toContain("?");
    expect(chip.getAttribute("title")).toContain("client_id=demo-app");
  });
  test("a request recorded as text loses its query too", () => {
    render(<MovieReel hops={[T]} selected={2} onSelect={() => {}} />);
    expect(screen.getByTestId("reel-call-2").querySelector(".rl2-req__p").textContent).toBe("GET /accounts");
  });
  test("the path wraps: no ellipsis, no nowrap", () => {
    const css = readEvidenceCss();
    const rule = css.match(/\.rl2-req__p\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).not.toMatch(/ellipsis|nowrap/);
    expect(rule).toMatch(/overflow-wrap:\s*anywhere/);
  });
  test("the current filmstrip card is outlined in its lane stroke (3:1 in the light theme), not the raw lane colour", () => {
    const css = readEvidenceCss().replace(/\/\*[\s\S]*?\*\//g, "");
    const cur = [...css.matchAll(/\.rl2-thumb\[aria-current="step"\]\s*\{([^}]*)\}/g)].map((m) => m[1]).join(";");
    expect(cur).toMatch(/var\(--lane-stroke/);
    render(<MovieReel hops={[Q]} selected={1} onSelect={() => {}} />);
    expect(screen.getByTestId("frame-1").style.getPropertyValue("--lane-stroke")).toContain("--sq-stroke-browser"); // the sender's lane (owner, 2026-12-06)
  });
});

// Play and Next stop at the hold the run is waiting at, even with the "+N hops not in this run" shown after it.
describe("reel stops at a visible held hop", () => {
  const run = [
    { n: 1, kind: "a", from: "agent", to: "gateway", title: "One", verdict: "ok" },
    { n: 2, kind: "b", from: "gateway", to: "hitl", title: "Held", verdict: "held" },
    { n: 3, kind: "c", from: "gateway", to: "mcp", title: "Skipped", verdict: "skip" },
  ];
  test("Next is disabled at the hold and Play does not walk onto a Not run frame", () => {
    const onSelect = vi.fn();
    render(<MovieReel hops={run} selected={2} onSelect={onSelect} />);
    fireEvent.click(screen.getByText("+ 1 hops not in this run"));
    expect(screen.getByLabelText("Next step").disabled).toBe(true);
    const play = screen.getByText("Play");
    expect(play.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(play);
    expect(onSelect).not.toHaveBeenCalledWith(3);
  });
});
