// Auto Story through ConsumerViews' `story` prop (spec docs/specs/2026-12-07-auto-story.md, A4): the control is top-menu T2, the walk starts on the
// site, moves to details after the first answer, points at the evidence rows, ends back on the site, and Exit returns to the starting view. One run.
// Needs shared/story vendored beside agent-run (web/src/story/).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import AgentColumn from "./AgentColumn";
import ConsumerViews from "./ConsumerViews";
import useAutoStory from "../story/useAutoStory.js";

// Observe the kit's interface boundary while keeping the real hook and its walk for every test below.
vi.mock("../story/useAutoStory.js", async (load) => {
  const mod = await load();
  return { default: vi.fn(mod.default) };
});

const LAB = "/story-lab/";
const prompts = [{ id: "a", text: "show my upcoming trips", outcome: "allowed" }];
const site = { story: { header: "PingAir: an assistant that books trips", lead: "Ask once and see which systems decide." }, hero: { title: "PingAir", blurb: "Fly." }, cards: [] };
const HOPS = [
  { n: 1, kind: "token-exchange", from: "bff", to: "idp", verdict: "ok", title: "Exchange", fact: "scope narrowed" },
  { n: 2, kind: "gateway-check", from: "bff", to: "gateway", verdict: "ok", title: "Gateway", decision: { outcome: "PERMIT", by: "gateway policy" } },
];
const agent = { name: "PingAir assistant", initials: "PA" };

function StoryLab({ onRun, story = true, storyMode = "mock" }) {
  const [turns, setTurns] = useState([]);
  const [busy, setBusy] = useState(false);
  const [hops, setHops] = useState([]);
  const ask = (text) => {
    onRun(text); setBusy(true);
    setTimeout(() => { setTurns((x) => [...x, { id: x.length + 1, you: text, text: `Your next trip is to Denver. It leaves at nine.`, outcome: "PERMIT", steps: HOPS }]); setHops(HOPS); setBusy(false); }, 20);
  };
  const agentEl = <AgentColumn agent={agent} turns={turns} composer={{ kind: "chat", onSubmit: ask }} />;
  const evidence = <aside data-testid="evidence">{hops.map((h) => <button type="button" key={h.n} data-hop-index={h.n}>{h.title}</button>)}</aside>;
  return (
    <ConsumerViews labId={LAB} site={site} user="alex" prompts={prompts} busy={busy} onAsk={ask} agent={agentEl}
      shellBar={{ brand: { mark: "PA", name: "PingAir" }, theme: { value: "light", onChange() {} }, mode: { value: "mock", onChange() {} } }}
      layoutProps={{ labId: LAB, onStartOver: () => setTurns([]), evidence }}
      details={(slot) => <main data-testid="details-page"><h1>Details</h1>{slot}</main>}
      story={story ? { runHops: () => hops, held: false, answerHold: () => {}, mode: storyMode, modeKnown: true, overrides: null } : null} />
  );
}

const rects = Element.prototype.getClientRects;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "", LAB);
  vi.spyOn(window, "scrollBy").mockImplementation(() => {});
  // jsdom lays nothing out: an element counts as on screen unless it sits under [hidden]
  Element.prototype.getClientRects = function getClientRects() { return this.closest("[hidden]") ? [] : [{ x: 0, y: 0, width: 10, height: 10 }]; };
});
afterEach(() => {
  Element.prototype.getClientRects = rects;
  cleanup(); vi.restoreAllMocks();
  document.getElementById("story-style")?.remove();
  document.querySelectorAll(".story-hl,.story-bub,.story-slide,.story-rail,.story-proof").forEach((e) => e.remove());
});

// the key of the step on screen; a step the engine is still waiting on (its run) does not count as shown
const key = () => { const bar = screen.getByTestId("story-bar"); return bar.getAttribute("data-status") === "showing" ? bar.getAttribute("data-step-key") : `waiting:${bar.getAttribute("data-step-key")}`; };
const next = async (want) => { await act(async () => { fireEvent.click(screen.getByTestId("story-next")); }); await waitFor(() => expect(key()).toBe(want), { timeout: 3000 }); };

test("without the story prop there is no Story control", () => {
  render(<StoryLab onRun={() => {}} story={false} />);
  expect(screen.queryByTestId("story-toggle")).toBeNull();
});

test("only an explicit hold resolution is forwarded; omission preserves the host's pending default", () => {
  const base = { runHops: () => [], held: false, answerHold: () => {}, mode: "mock", modeKnown: true };
  const declined = render(<ConsumerViews labId={LAB} site={site} prompts={prompts} onAsk={() => {}}
    agent={<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", onSubmit() {} }} />}
    story={{ ...base, holdApproved: false }} />);
  expect(useAutoStory.mock.calls.at(-1)[0].api.holdApproved).toBe(false);
  declined.unmount();
  render(<ConsumerViews labId={LAB} site={site} prompts={prompts} onAsk={() => {}}
    agent={<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", onSubmit() {} }} />}
    story={base} />);
  expect("holdApproved" in useAutoStory.mock.calls.at(-1)[0].api).toBe(false);
});

test("Story from T2: consumer view first, details for the hops, back on the site, one run, and Exit restores the starting view", async () => {
  const run = vi.fn();
  render(<StoryLab onRun={run} />);
  await act(async () => { fireEvent.click(screen.getByTestId("story-toggle-story")); });
  await waitFor(() => expect(key()).toBe("simulated"));
  expect(document.querySelector(".story-slide .header")).toHaveTextContent("PingAir: an assistant that books trips");
  await next("opening");
  await next("assistant");
  expect(screen.getByTestId("site")).toBeInTheDocument();
  await next("ask-1");
  expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips");
  await act(async () => { fireEvent.click(screen.getByTestId("story-next")); });
  await act(async () => { fireEvent.click(screen.getByTestId("composer-send")); });   // the viewer presses Send
  await waitFor(() => expect(key()).toBe("answer-1"), { timeout: 3000 });
  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("story-warn")).toBeNull();   // {answer} was read from the page (a missing value would warn)
  await next("details-1");
  await next("hop-token-exchange-1");
  expect(screen.getByTestId("details-page")).toBeInTheDocument();
  await next("hop-gateway-check-1");
  await next("verdict-1");
  await next("close");
  expect(screen.getByTestId("site")).toBeInTheDocument();
  // move to details by hand, then Exit: back to where the visitor started, and nothing ran again
  await act(async () => { fireEvent.click(screen.getByTestId("extra-view-switch")); });
  expect(screen.getByTestId("details-page")).toBeInTheDocument();
  await act(async () => { fireEvent.click(screen.getByTestId("story-exit")); });
  await waitFor(() => expect(screen.queryByTestId("story-bar")).toBeNull());
  expect(screen.getByTestId("site")).toBeInTheDocument();
  expect(screen.getByTestId("story-toggle-demo")).toHaveAttribute("aria-pressed", "true");
  expect(run).toHaveBeenCalledTimes(1);
});

test("a corner panel the visitor closed is opened again for the question, nothing is sent", async () => {
  const run = vi.fn();
  render(<StoryLab onRun={run} />);
  await act(async () => { fireEvent.click(screen.getByTestId("site-close")); });
  expect(screen.getByTestId("site-panel")).not.toBeVisible();
  await act(async () => { fireEvent.click(screen.getByTestId("story-toggle-story")); });
  await waitFor(() => expect(key()).toBe("simulated"));
  await next("opening");
  await next("assistant");
  await next("ask-1");
  expect(screen.getByTestId("site-panel")).toBeVisible();
  expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips");
  expect(run).not.toHaveBeenCalled();
});

test("/api/info failed: story.mode is null and the ShellBar still says mock, so Story does not start (never the bar's mode)", async () => {
  render(<StoryLab onRun={() => {}} storyMode={null} />);
  await act(async () => { fireEvent.click(screen.getByTestId("story-toggle-story")); });
  await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
  expect(screen.queryByTestId("story-bar")).toBeNull();
});
