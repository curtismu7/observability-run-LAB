// Kit round 6 (criterion 29, docs/specs/2026-12-07-consumer-first-standard.md): the consumer-first views, written before the code.
// One agent, three views, one header; the greeting; the site as data; the chat kept on reload as shown text only; steps off by default.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import AgentColumn from "./AgentColumn";
import AgentRunLayout from "./AgentRunLayout";
import ConsumerStarter from "./ConsumerStarter";
import ConsumerViews from "./ConsumerViews";
import SiteHome from "./SiteHome";
import ViewSwitch from "./ViewSwitch";
import useStartView, { startViewOf } from "./useStartView";
import useChatResume from "./useChatResume";
import { clearChat, loadChat, MAX_BYTES, MAX_TURNS, saveChat } from "./chatResume";
import { labKey, stepsKey } from "./agentPlacement";
import { ConsumerViewContext } from "./consumerView";

const LAB = "/test-lab/";
const JWT = ["eyJhbGciOiJSUzI1NiJ9", "eyJzdWIiOiJhbGV4In0", "c2lnbmF0dXJl"].join("."); // built from parts so no secret scanner reads a literal token (labs run gitleaks on commit)
const prompts = [
  { id: "a", text: "show my upcoming trips" },
  { id: "b", text: "book a business seat to Denver for $380" },
  { id: "c", text: "what is the status of my flight to Denver" },
  { id: "d", text: "open the partner app", handoff: true },
  { id: "e", text: "cancel my trip" },
];
const site = {
  nav: [{ label: "My trips", prompt: "show my upcoming trips" }, { label: "Not offered", prompt: "a prompt this lab does not have" }],
  hero: { title: "Welcome back to PingAir", blurb: "Book, change and track your flights." },
  section: "Fares for you this week",
  cards: [
    { id: "den", title: "Chicago to Denver", sub: "Business", price: "$380", cta: "Book with the assistant", prompt: "book a business seat to Denver for $380" },
    { id: "ghost", title: "Not in the list", cta: "Book", prompt: "a prompt this lab does not have" },
  ],
  trips: { title: "Your next trip", blurb: "See your upcoming flights.", cta: "Show my trips", prompt: "show my upcoming trips" },
  fine: "Mock fares, made up for this lab.",
};

// A lab's test config may set VITE_START_VIEW="details" (README); these pinned tests start from the kit's own default whatever it says.
beforeEach(() => { vi.stubEnv("VITE_START_VIEW", ""); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "", "/test-lab/"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("ConsumerStarter (29.8)", () => {
  test("greets by first name and offers three suggestions from the prompts, hand-offs left out; each sends", () => {
    const pick = vi.fn();
    render(<ConsumerStarter user="alex.morgan" prompts={[prompts[3], ...prompts]} onPick={pick} />);
    expect(screen.getByRole("heading")).toHaveTextContent("Hi Alex, how can I help?");
    const chips = within(screen.getByTestId("ca-starter")).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual([prompts[0].text, prompts[1].text, prompts[2].text]);
    fireEvent.click(chips[1]);
    expect(pick).toHaveBeenCalledWith(prompts[1].text);
  });
  test("busy: a suggestion says so and sends nothing; the greeting is the one override", () => {
    const pick = vi.fn();
    render(<ConsumerStarter user="" prompts={prompts} onPick={pick} busy greeting="Where to next?" />);
    expect(screen.getByRole("heading")).toHaveTextContent("Where to next?");
    const chip = screen.getAllByRole("button")[0];
    expect(chip).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(chip);
    expect(pick).not.toHaveBeenCalled();
  });
});

describe("SiteHome (29.4, 29.5)", () => {
  test("draws the lab's site data, hides a button whose prompt the lab does not have, and a card sends exactly its prompt", () => {
    const ask = vi.fn();
    render(<SiteHome site={site} user="alex" prompts={prompts} onAsk={ask} open onOpen={() => {}}><p data-testid="child">agent</p></SiteHome>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Welcome back to PingAir");
    expect(screen.getByTestId("site-card-den")).toHaveTextContent("$380");
    expect(screen.queryByTestId("site-card-ghost")).toBeNull();
    fireEvent.click(screen.getByTestId("site-ask-den"));
    expect(ask).toHaveBeenCalledWith("book a business seat to Denver for $380");
    fireEvent.click(screen.getByTestId("site-ask-trips"));
    expect(ask).toHaveBeenLastCalledWith("show my upcoming trips");
    expect(screen.getByTestId("site-fine")).toHaveTextContent("made up for this lab");
    expect(screen.getByTestId("site-panel")).toContainElement(screen.getByTestId("child"));
  });
  test("draws no header and no theme control (the ShellBar and its View menu are the only ones)", () => {
    const { container } = render(<SiteHome site={site} prompts={prompts} open onOpen={() => {}} />);
    expect(container.querySelector("header")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(container.textContent).not.toMatch(/dark mode|theme/i);
  });
  test("shows nothing the lab does not pass", () => {
    const { container } = render(<SiteHome site={{}} prompts={prompts} open onOpen={() => {}} />);
    expect(screen.queryByTestId("site-hero")).toBeNull();
    expect(container.querySelector(".site-cards")).toBeNull();
    expect(screen.queryByTestId("site-fine")).toBeNull();
  });
  test("closing leaves a launcher; the panel stays mounted (hidden), so the agent in it keeps its state", () => {
    const Harness = () => {
      const [open, setOpen] = useState(true);
      return <SiteHome site={site} prompts={prompts} open={open} onOpen={setOpen}><p data-testid="child">agent</p></SiteHome>;
    };
    render(<Harness />);
    fireEvent.click(screen.getByTestId("site-close"));
    expect(screen.getByTestId("site-panel")).not.toBeVisible();
    expect(screen.getByTestId("child")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("site-launcher"));
    expect(screen.getByTestId("site-panel")).toBeVisible();
    expect(screen.queryByTestId("site-launcher")).toBeNull();
  });
  test("a busy agent: site buttons send nothing", () => {
    const ask = vi.fn();
    render(<SiteHome site={site} prompts={prompts} busy onAsk={ask} open onOpen={() => {}} />);
    fireEvent.click(screen.getByTestId("site-ask-den"));
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("useStartView (29.2)", () => {
  test("opens on the site; ?details=1 and ?full=1 win; then the tab's memory; then VITE_START_VIEW", () => {
    expect(startViewOf(LAB, undefined)).toBe("site");
    expect(startViewOf(LAB, "details")).toBe("details");
    window.history.replaceState(null, "", "/test-lab/?full=1");
    expect(startViewOf(LAB, "details")).toBe("full");
    window.history.replaceState(null, "", "/test-lab/?details=1&full=1");
    expect(startViewOf(LAB, undefined)).toBe("details");
    window.history.replaceState(null, "", "/test-lab/");
    sessionStorage.setItem(labKey("view", LAB), "full");
    expect(startViewOf(LAB, "details")).toBe("full");
    sessionStorage.setItem(labKey("view", LAB), "nonsense");
    expect(startViewOf(LAB, "nonsense")).toBe("site");
  });
  test("setView remembers the choice per lab in this tab, and ignores an unknown view", () => {
    const { result } = renderHook(() => useStartView(LAB));
    act(() => result.current[1]("details"));
    expect(result.current[0]).toBe("details");
    expect(sessionStorage.getItem(labKey("view", LAB))).toBe("details");
    act(() => result.current[1]("elsewhere"));
    expect(result.current[0]).toBe("details");
    expect(sessionStorage.getItem(labKey("view", "/other/"))).toBeNull();
  });
});

describe("chatResume (29.9): shown text only", () => {
  test("stores said, reply text, status, outcome word and use case id, and nothing else; a JWT-shaped string never reaches storage", () => {
    saveChat(LAB, [{ id: 9, you: `hi ${JWT}`, text: `Booked. ${JWT}`, outcome: "PERMIT", ucId: "UC8", status: "done", steps: [{ n: 1, request: { headers: { authorization: `Bearer ${JWT}` } } }], call: { hop: {} }, token: JWT, run: { hops: [] } }]);
    const raw = sessionStorage.getItem(labKey("chat", LAB));
    expect(raw).not.toMatch(/eyJ/);
    expect(raw).not.toMatch(/authorization|Bearer|"hops"|"steps"|"token"|"call"|"run"/i);
    expect(JSON.parse(raw).turns[0]).toEqual({ said: "hi [token removed]", status: "done", ucId: "UC8", outcome: "PERMIT", text: "Booked. [token removed]" });
    const [t] = loadChat(LAB);
    expect(t).toMatchObject({ you: "hi [token removed]", text: "Booked. [token removed]", outcome: "PERMIT", restored: true });
  });
  test("a working turn and a hold come back as done, with no outcome and no reply", () => {
    saveChat(LAB, [{ id: 1, you: "go", working: true, ucId: "UC1" }, { id: 2, you: "pay", outcome: "HITL_REQUIRED", text: "Waiting for approval", ucId: "UC2" }, { id: 3, you: "x", status: "held", outcome: "HOLD" }]);
    const turns = loadChat(LAB);
    expect(turns.map((t) => [t.status, t.outcome, t.text])).toEqual([["done", undefined, undefined], ["done", undefined, undefined], ["done", undefined, undefined]]);
  });
  test("capped at 30 turns and 32 KB, oldest first out; a stored value is cleaned field by field on load", () => {
    saveChat(LAB, Array.from({ length: 40 }, (_, i) => ({ id: i, you: `turn ${i}`, text: "x".repeat(1200) })));
    const raw = sessionStorage.getItem(labKey("chat", LAB));
    expect(raw.length).toBeLessThanOrEqual(MAX_BYTES);
    const turns = loadChat(LAB);
    expect(turns.length).toBeLessThanOrEqual(MAX_TURNS);
    expect(turns[turns.length - 1].you).toBe("turn 39");
    sessionStorage.setItem(labKey("chat", LAB), JSON.stringify({ turns: [{ said: "ok", outcome: "<img src=x>", status: "evil", extra: JWT }] }));
    expect(loadChat(LAB)).toEqual([{ said: "ok", status: "done", you: "ok", id: "restored-1", restored: true }]);
    clearChat(LAB);
    expect(loadChat(LAB)).toEqual([]);
  });
});

function ResumeLab({ mode, modeKnown = mode != null, rebuild, start = [] }) {
  const [turns, setTurns] = useState(start);
  useChatResume({ labId: LAB, turns, setTurns, mode, modeKnown, rebuild });
  return (
    <>
      <ol>{turns.map((t) => <li key={t.id} data-testid="t">{t.you}|{t.text || ""}</li>)}</ol>
      <button type="button" onClick={() => setTurns([])}>clear</button>
      <button type="button" onClick={() => setTurns((x) => [...x, { id: x.length + 1, you: "new", text: "reply", ucId: "UC3" }])}>send</button>
    </>
  );
}

describe("useChatResume (29.9)", () => {
  test("a reload restores the chat; Mock rebuilds the last turn once, in place", () => {
    saveChat(LAB, [{ id: 1, you: "trips", text: "You have one trip.", ucId: "UC1" }, { id: 2, you: "book", text: "Booked.", ucId: "UC8", outcome: "PERMIT" }]);
    const rebuild = vi.fn();
    const { rerender } = render(<ResumeLab mode={null} rebuild={rebuild} />);
    expect(screen.getAllByTestId("t").map((li) => li.textContent)).toEqual(["trips|You have one trip.", "book|Booked."]);
    expect(rebuild).not.toHaveBeenCalled();
    rerender(<ResumeLab mode="mock" rebuild={rebuild} />);
    rerender(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).toHaveBeenCalledOnce();
    expect(rebuild.mock.calls[0][0]).toMatchObject({ ucId: "UC8", id: "restored-2", restored: true });
  });
  test("Real never re-runs: not for real, live, or a later switch to Mock", () => {
    for (const mode of ["real", "live"]) {
      saveChat(LAB, [{ id: 1, you: "book", text: "Booked.", ucId: "UC8" }]);
      const rebuild = vi.fn();
      const { rerender, unmount } = render(<ResumeLab mode={mode} rebuild={rebuild} />);
      rerender(<ResumeLab mode="mock" rebuild={rebuild} />);
      expect(rebuild).not.toHaveBeenCalled();
      unmount();
    }
  });
  test("a lab that starts on \"mock\" and then learns \"real\" from /api/info never rebuilds (A2 review item 11)", () => {
    saveChat(LAB, [{ id: 1, you: "book", text: "Booked.", ucId: "UC8" }]);
    const rebuild = vi.fn();
    const { rerender } = render(<ResumeLab mode="mock" modeKnown={false} rebuild={rebuild} />);
    rerender(<ResumeLab mode="mock" modeKnown={false} rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
    rerender(<ResumeLab mode="real" modeKnown rebuild={rebuild} />);
    rerender(<ResumeLab mode="mock" modeKnown rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("without modeKnown the hook never rebuilds, even on \"mock\" (safe by default)", () => {
    saveChat(LAB, [{ id: 1, you: "book", text: "Booked.", ucId: "UC8" }]);
    const rebuild = vi.fn();
    function Bare() {
      const [turns, setTurns] = useState([]);
      useChatResume({ labId: LAB, turns, setTurns, mode: "mock", rebuild });
      return null;
    }
    render(<Bare />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("a turn that was on hold or still working is not rebuilt after a reload (review: a HITL hold never comes back)", () => {
    for (const t of [{ id: 1, you: "pay the bill", ucId: "UC3", status: "held" }, { id: 1, you: "pay the bill", ucId: "UC3", outcome: "HITL_HOLD" }, { id: 1, you: "pay the bill", ucId: "UC3", working: true }]) {
      saveChat(LAB, [t]);
      expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", status: "done" });
      const rebuild = vi.fn();
      const { unmount } = render(<ResumeLab mode="mock" rebuild={rebuild} />);
      expect(rebuild).not.toHaveBeenCalled();
      unmount();
      sessionStorage.clear();
    }
  });
  test("a pending turn is stored as interrupted and not rebuilt (round 4 review, item 5)", () => {
    saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", status: "pending" }]);
    expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", status: "done", interrupted: true });
    const rebuild = vi.fn();
    render(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("a turn whose steps end on an unanswered hold is not rebuilt; an answered, finished one is, told noHold (round 4 review, item 5)", () => {
    const held = { n: 2, kind: "tool-held", verdict: "held", title: "Needs approval" };
    saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", text: "Waiting for approval.", steps: [{ n: 1, kind: "gateway-check" }, held] }]);
    const rebuild = vi.fn();
    const { unmount } = render(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
    unmount();
    sessionStorage.clear();
    saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", text: "Paid after approval.", outcome: "PERMIT", steps: [held, { n: 3, kind: "hitl-receipt", verdict: "ok" }, { n: 4, kind: "tool-call" }] }]);
    const again = vi.fn();
    render(<ResumeLab mode="mock" rebuild={again} />);
    expect(again).toHaveBeenCalledOnce();
    expect(again.mock.calls[0][1]).toEqual({ noHold: true });
  });
  // #1101 round 2, items 2-4.
  test("a hold anywhere in the steps with no hitl-receipt after it is not rebuilt: held then skip, hold in hops with steps [], step-up held then a hop (round 2, item 2)", () => {
    const shapes = [
      { steps: [{ n: 1, kind: "gateway-check", verdict: "ok" }, { n: 2, kind: "tool-held", verdict: "held" }, { n: 3, kind: "tool-call", verdict: "skip" }] },
      { steps: [], hops: [{ n: 1, kind: "gateway-check", verdict: "ok" }, { n: 2, kind: "tool-held", verdict: "held" }] },
      { steps: [{ n: 1, kind: "step-up", verdict: "held" }, { n: 2, kind: "tool-call", verdict: "ok" }] },
    ];
    for (const shape of shapes) {
      saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", text: "Waiting.", ...shape }]);
      expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", interrupted: true });
      const rebuild = vi.fn();
      const { unmount } = render(<ResumeLab mode="mock" rebuild={rebuild} />);
      expect(rebuild).not.toHaveBeenCalled();
      unmount();
      sessionStorage.clear();
    }
  });
  test("saveChat reads a long run of token characters once: 180 KB in well under a second (round 2, item 3)", () => {
    const run = "eyJ".repeat(60000);
    const t = performance.now();
    saveChat(LAB, [{ id: 1, you: run, ucId: "UC3", text: run }]);
    const ms = performance.now() - t;
    expect(ms).toBeLessThan(1000);
    const jwt = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJkZW1vIn0", "c2ln"].join(".");
    saveChat(LAB, [{ id: 1, you: `token ${jwt}`, ucId: "UC3", text: `here ${jwt} done` }]);
    const back = loadChat(LAB)[0];
    expect(`${back.said} ${back.text}`).not.toContain(jwt);
    expect(back.text).toBe("here [token removed] done");
  });
  test("an error turn is stored as interrupted and not re-run in Mock (round 2, item 4)", () => {
    saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", status: "error", text: "The gateway did not answer." }]);
    expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", status: "done", interrupted: true });
    const rebuild = vi.fn();
    render(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("noHold is true only for a turn whose hold was answered; a turn that never held gets noHold false (round 2, item 4)", () => {
    saveChat(LAB, [{ id: 1, you: "show my balance", ucId: "UC1", text: "Your balance is 10.", steps: [{ n: 1, kind: "tool-call", verdict: "ok" }] }]);
    const plain = vi.fn();
    const { unmount } = render(<ResumeLab mode="mock" rebuild={plain} />);
    expect(plain).toHaveBeenCalledOnce();
    expect(plain.mock.calls[0][1]).toEqual({ noHold: false });
    unmount();
    sessionStorage.clear();
    saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", text: "Paid.", steps: [{ n: 1, kind: "tool-held", verdict: "held" }, { n: 2, kind: "hitl-receipt", verdict: "ok" }, { n: 3, kind: "tool-call", verdict: "skip" }] }]);
    expect(loadChat(LAB)[0]).toMatchObject({ answeredHold: true });
    const answered = vi.fn();
    render(<ResumeLab mode="mock" rebuild={answered} />);
    expect(answered.mock.calls[0][1]).toEqual({ noHold: true });
  });
  // #1101 peer review follow-ups.
  test("two holds and one hitl-receipt: one hold is still open, so the turn is interrupted and not rebuilt (follow-up 1)", () => {
    saveChat(LAB, [{ id: 1, you: "pay both bills", ucId: "UC3", text: "One approved.", outcome: "PERMIT",
      steps: [{ n: 1, kind: "tool-held", verdict: "held" }, { n: 2, kind: "tool-call", verdict: "held" }, { n: 3, kind: "hitl-receipt", verdict: "ok" }] }]);
    expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", interrupted: true });
    expect(loadChat(LAB)[0].answeredHold).toBeUndefined();
    const rebuild = vi.fn();
    render(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("an ERROR outcome with status done, or a last step with verdict error, is stored as interrupted and not re-run (follow-up 2)", () => {
    for (const t of [{ id: 1, you: "pay the bill", ucId: "UC3", status: "done", outcome: "ERROR", text: "Failed." },
      { id: 1, you: "pay the bill", ucId: "UC3", text: "Failed.", steps: [{ n: 1, kind: "gateway-check", verdict: "ok" }, { n: 2, kind: "tool-call", verdict: "error" }] }]) {
      saveChat(LAB, [t]);
      expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", status: "done", interrupted: true });
      const rebuild = vi.fn();
      const { unmount } = render(<ResumeLab mode="mock" rebuild={rebuild} />);
      expect(rebuild).not.toHaveBeenCalled();
      unmount();
      sessionStorage.clear();
    }
  });
  test("a JWT that straddles the length cap never leaves its header and part of its payload in storage (follow-up 3)", () => {
    const head = JWT.split(".")[0];
    const keep = `${head}.eyJ`;   // the cut would keep the header, the dot and three payload characters: too short for the JWT pattern
    saveChat(LAB, [{ id: 1, you: `${"a".repeat(400 - keep.length)}${JWT}`, ucId: "UC3", text: `${"b".repeat(1200 - keep.length)}${JWT}` }]);
    const raw = sessionStorage.getItem(labKey("chat", LAB));
    expect(raw).not.toContain(head);
    expect(raw).not.toMatch(/eyJ/);
    const back = loadChat(LAB)[0];
    expect(back.said.length).toBeLessThanOrEqual(400);
    expect(back.text.length).toBeLessThanOrEqual(1200);
  });
  // #1113 round 2 (peer 87).
  test("a pending hitl-receipt (verdict held) answers nothing: tool-held then a held receipt, or a held receipt alone, stays interrupted (round 2, item 1)", () => {
    for (const steps of [[{ n: 1, kind: "tool-held", verdict: "held" }, { n: 2, kind: "hitl-receipt", verdict: "held" }],
      [{ n: 1, kind: "user-request", verdict: "ok" }, { n: 2, kind: "gateway-check", verdict: "ok" }, { n: 3, kind: "hitl-receipt", verdict: "held" }]]) {
      saveChat(LAB, [{ id: 1, you: "refund it", ucId: "UC3", text: "Waiting for the reviewer.", steps }]);
      expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC3", interrupted: true });
      expect(loadChat(LAB)[0].answeredHold).toBeUndefined();
      const rebuild = vi.fn();
      const { unmount } = render(<ResumeLab mode="mock" rebuild={rebuild} />);
      expect(rebuild).not.toHaveBeenCalled();
      unmount();
      sessionStorage.clear();
    }
  });
  test("an obligation hop with no receipt is an open hold even when the outcome word says PERMIT: kept as interrupted, never rebuilt (round 2, item 2)", () => {
    saveChat(LAB, [{ id: 1, you: "raise my limit", ucId: "UC22", text: "Done.", outcome: "PERMIT",
      steps: [{ n: 1, kind: "authorize-decision", verdict: "obligation" }, { n: 2, kind: "step-up", verdict: "obligation" }, { n: 3, kind: "tool-call", verdict: "ok" }] }]);
    expect(loadChat(LAB)[0]).toMatchObject({ ucId: "UC22", interrupted: true });
    const rebuild = vi.fn();
    render(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("outcome words match whole _ or - separated words only: FAILOVER_OK, AWAITING_NOTHING, NO_ERRORS are rebuilt; FAILED, HITL_REQUIRED, WAIT-STEP are not (round 2, item 3)", () => {
    for (const [outcome, stopped] of [["FAILOVER_OK", false], ["AWAITING_NOTHING", false], ["NO_ERRORS", false], ["FAILSAFE_PERMIT", false], ["PERMIT_FALLBACK", false],
      ["FAIL", true], ["FAILED", true], ["ERROR", true], ["HITL_REQUIRED", true], ["STEP_UP", true], ["PENDING_APPROVAL", true], ["WAIT-STEP", true], ["HOLD", true]]) {
      saveChat(LAB, [{ id: 1, you: "pay the bill", ucId: "UC3", text: "reply", outcome }]);
      expect([outcome, !!loadChat(LAB)[0].interrupted]).toEqual([outcome, stopped]);
      sessionStorage.clear();
    }
  });
  test("a hand-off or a note is not rebuilt", () => {
    saveChat(LAB, [{ id: 1, you: "open the partner app", ucId: "UC47", status: "handoff" }]);
    const rebuild = vi.fn();
    render(<ResumeLab mode="mock" rebuild={rebuild} />);
    expect(rebuild).not.toHaveBeenCalled();
  });
  test("saves on change; Start over (an empty chat) clears the store, and a reload after it starts empty", () => {
    const { unmount } = render(<ResumeLab mode="mock" />);
    fireEvent.click(screen.getByText("send"));
    expect(loadChat(LAB).map((t) => t.text)).toEqual(["reply"]);
    fireEvent.click(screen.getByText("clear"));
    expect(sessionStorage.getItem(labKey("chat", LAB))).toBeNull();
    unmount();
    render(<ResumeLab mode="mock" />);
    expect(screen.queryAllByTestId("t")).toHaveLength(0);
  });
});

const agent = { name: "PingAir agent", actingFor: "Alex" };
const H = (n) => ({ n, from: "agent", to: "gateway", kind: "gateway-check", title: `Ask the policy ${n}`, verdict: "allow" });
const turn = { id: 1, you: "book", text: "Booked economy instead of business.", outcome: "PERMIT", steps: [H(1), H(2)] };

describe("AgentColumn, kit round 6", () => {
  test("Show each step starts off everywhere, with or without an evidence column (29.7)", () => {
    render(<AgentRunLayout labId={LAB} agent={<AgentColumn agent={agent} turns={[turn]} />} evidence={null} />);
    expect(screen.getByRole("switch", { name: "Show each step" })).not.toBeChecked();
    expect(screen.queryByTestId("turn-steps")).toBeNull();
    cleanup();
    render(<AgentColumn agent={agent} turns={[turn]} />);
    expect(screen.getByRole("switch", { name: "Show each step" })).not.toBeChecked();
    cleanup();
    localStorage.setItem(stepsKey(LAB), "true");
    render(<AgentRunLayout labId={LAB} agent={<AgentColumn agent={agent} turns={[turn]} />} />);
    expect(screen.getByRole("switch", { name: "Show each step" })).toBeChecked();
  });
  test("the avatar is the Ping mark in the header and on each turn; it dances only while the turn works", () => {
    const { rerender, container } = render(<AgentColumn agent={agent} turns={[{ id: 1, you: "go", working: true }]} />);
    const marks = () => [...container.querySelectorAll('[data-testid="agent-mark"]')];
    expect(marks().length).toBeGreaterThanOrEqual(2);
    for (const m of marks()) expect(m.querySelector("img")).toHaveAttribute("src", "branding/ping-logo.png");
    expect(within(screen.getByTestId("turns")).getByTestId("agent-mark")).toHaveClass("is-working");
    rerender(<AgentColumn agent={agent} turns={[turn]} />);
    for (const m of marks()) expect(m).not.toHaveClass("is-working");
  });
  test("the reply waits while the run is still being revealed (live.playing), then appears (item 11)", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[turn]} live={{ playing: true }} />);
    expect(screen.queryByTestId("turn-answer-text")).toBeNull();
    expect(within(screen.getByTestId("turns")).getByTestId("ping-spinner")).toHaveAttribute("aria-label", "Working on it…");
    rerender(<AgentColumn agent={agent} turns={[{ ...turn, id: 0, text: "older" }, { ...turn, id: 2 }]} live={{ playing: true }} />);
    expect(screen.getByText("older")).toBeInTheDocument(); // only the newest turn waits
    rerender(<AgentColumn agent={agent} turns={[turn]} live={{ playing: false }} />);
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("economy instead of business");
  });
  test("a completed reveal clears the pending turn's working flag, but a paused one stays working", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[{ ...turn, text: undefined, working: true }]} live={{ playing: true, total: 4 }} composer={{ kind: "chat", value: "go", onChange() {}, onSubmit() {} }} />);
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    rerender(<AgentColumn agent={agent} turns={[{ ...turn, text: "done", working: true }]} live={{ playing: false, done: true, total: 4 }} composer={{ kind: "chat", value: "go", onChange() {}, onSubmit() {} }} />);
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("done");
    rerender(<AgentColumn agent={agent} turns={[{ ...turn, working: true }]} live={{ playing: false, held: true, total: 4 }} composer={{ kind: "chat", value: "go", onChange() {}, onSubmit() {} }} />);
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
  });
  test("Details has no live prop: ConsoleViews supplies its reveal clock to the moved column", () => {
    render(<ConsumerViewContext.Provider value={{ live: { playing: false, done: true, total: 4 } }}><AgentColumn agent={agent} turns={[{ ...turn, working: true }]} composer={{ kind: "chat", value: "go", onChange() {}, onSubmit() {} }} /></ConsumerViewContext.Provider>);
    expect(screen.getByTestId("turn-answer-text")).toBeInTheDocument();
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled");
  });
  test("a listed-call stop releases the initial working turn without turning its error into a run", () => {
    render(<ConsumerViewContext.Provider value={{ stop: { message: "not sent" } }}><AgentColumn agent={agent} turns={[{ ...turn, working: true, outcome: "ERROR", text: "not sent" }]} live={{ playing: false, total: 4 }} composer={{ kind: "chat", value: "go", onChange() {}, onSubmit() {} }} /></ConsumerViewContext.Provider>);
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("not sent");
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled");
  });
  test("renderTurn gets { showSteps, thinking, stepsNode, mark } and computes none of them", () => {
    const seen = [];
    const renderTurn = (t, o) => { seen.push(o); return <li key={t.id} data-testid="own">{o.mark}{o.stepsNode}{o.thinking ? "…" : t.text}</li>; };
    render(<AgentColumn agent={agent} turns={[turn]} renderTurn={renderTurn} live={{ playing: true }} />);
    const o = seen[seen.length - 1];
    expect(o).toMatchObject({ showSteps: false, thinking: true });
    expect(within(screen.getByTestId("own")).getByTestId("agent-mark")).toHaveClass("is-working");
    expect(screen.getByTestId("steps-hidden")).toHaveTextContent("2 steps hidden");
    fireEvent.click(screen.getByRole("switch", { name: "Show each step" }));
    expect(within(screen.getByTestId("own")).getByTestId("turn-steps")).toBeInTheDocument();
  });
  test("Start over clears the stored chat too (29.9)", () => {
    sessionStorage.setItem(labKey("chat", LAB), JSON.stringify({ v: 1, turns: [{ said: "x", status: "done" }] }));
    render(<AgentRunLayout labId={LAB} onStartOver={() => {}} agent={<AgentColumn agent={agent} turns={[turn]} composer={{ kind: "chat", onSubmit() {} }} />} />);
    act(() => { window.dispatchEvent(new CustomEvent("lab:top-menu-reset")); });
    expect(sessionStorage.getItem(labKey("chat", LAB))).toBeNull();
  });
  test("the control-panel slot sits in the dock above the chips and the composer (29.10)", () => {
    render(<AgentColumn agent={agent} turns={[turn]} panel={<p>controls</p>} chips={{ label: "Try", items: [{ id: 1, text: "c", onPick() {} }] }} composer={{ kind: "chat", onSubmit() {} }} />);
    const slot = screen.getByTestId("agent-panel-slot");
    expect(slot.compareDocumentPosition(screen.getByTestId("wtt")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slot.compareDocumentPosition(screen.getByTestId("composer-input")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  test("in a consumer view: no outcome tag, status tag, Now line or steps-hidden note, and the consumer greeting replaces the starter (29.6, 29.8)", () => {
    const ctx = { view: "site", consumer: true, skin: "panel", starter: <p data-testid="consumer-hello">Hi</p> };
    const now = { state: "done", word: "Done", text: "booked", announce: "" };
    const { rerender } = render(<ConsumerViewContext.Provider value={ctx}><AgentColumn agent={agent} now={now} starter={{ title: "Lab starter", blurb: "x" }} turns={[]} /></ConsumerViewContext.Provider>);
    expect(screen.getByTestId("consumer-hello")).toBeInTheDocument();
    expect(screen.queryByText("Lab starter")).toBeNull();
    rerender(<ConsumerViewContext.Provider value={ctx}><AgentColumn agent={agent} now={now} turns={[turn]} /></ConsumerViewContext.Provider>);
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("economy instead of business");
    expect(screen.queryByText("PERMIT")).toBeNull();
    expect(screen.queryByTestId("agent-status")).toBeNull();
    expect(screen.queryByTestId("now-line")).toBeNull();
    expect(screen.queryByTestId("steps-hidden")).toBeNull();
    rerender(<ConsumerViewContext.Provider value={{ ...ctx, view: "details", consumer: false, skin: "details" }}><AgentColumn agent={agent} now={now} turns={[turn]} /></ConsumerViewContext.Provider>);
    expect(screen.getByText("PERMIT")).toBeInTheDocument();
    expect(screen.getByTestId("now-line")).toBeInTheDocument();
    expect(screen.getByTestId("steps-hidden")).toBeInTheDocument();
  });
});

// A lab in miniature on ConsumerViews: one agent element, a run counter standing in for the run POST, a mount counter for the agent.
let mounts = 0;
function Counted() { useEffect(() => { mounts += 1; }, []); return null; }
function ViewsLab({ details, onRun = () => {}, overlays = null }) {
  const [turns, setTurns] = useState([]);
  const ask = (text) => { onRun(text); setTurns((x) => [...x, { id: x.length + 1, you: text, text: `Answer to ${text}`, outcome: "PERMIT", steps: [H(1)] }]); };
  const agentEl = (
    <AgentColumn agent={agent} turns={turns} starter={{ title: "Lab starter", blurb: "x" }} composer={{ kind: "chat", onSubmit: ask }}
      panel={<Counted />} />
  );
  return (
    <ConsumerViews labId={LAB} site={site} user="alex" prompts={prompts} onAsk={ask} agent={agentEl}
      shellBar={{ brand: { mark: "PA", name: "PingAir" }, theme: { value: "light", onChange() {} } }}
      layoutProps={{ labId: LAB, onStartOver: () => setTurns([]), evidence: <aside data-testid="evidence">five views</aside> }}
      details={details || ((slot) => <main data-testid="details-page"><h1>Details</h1>{slot}</main>)} overlays={overlays} />
  );
}

describe("ViewSwitch (4b): the bar's allowlisted extra", () => {
  test("labelled by the view, a plain neutral bar button, row and sheet test ids", () => {
    const go = vi.fn();
    const { rerender } = render(<ViewSwitch details={false} onSwitch={go} />);
    const b = screen.getByTestId("extra-view-switch");
    expect(b).toHaveTextContent("Show details");
    expect(b.tagName).toBe("BUTTON");
    expect(b).toHaveAttribute("type", "button");
    expect(b.className).toBe("tbtn");
    fireEvent.click(b);
    expect(go).toHaveBeenCalledTimes(1);
    rerender(<ViewSwitch details sheet onSwitch={go} />);
    expect(screen.getByTestId("extra-view-switch-sheet")).toHaveTextContent("Consumer view");
  });
});

describe("ConsumerViews (29.1-29.3)", () => {
  beforeEach(() => { mounts = 0; });
  test("the view's slot has its own test id, never AgentRunLayout's agent-slot (A2 review item 12)", () => {
    render(<ViewsLab />);
    expect(screen.getAllByTestId("ca-agent-slot")).toHaveLength(1);
    for (const el of screen.queryAllByTestId("agent-slot")) expect(el).toHaveClass("agentcol-slot");
  });
  test("a chip calls the lab's newest onAsk, not the one from the first render (A2 review item 10: Mock/Real switch)", () => {
    const first = vi.fn();
    const second = vi.fn();
    const el = (onAsk) => (
      <ConsumerViews labId={LAB} site={site} user="alex" prompts={prompts} onAsk={onAsk} agent={<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", onSubmit() {} }} />}
        shellBar={{ brand: { mark: "PA", name: "PingAir" } }} layoutProps={{ labId: LAB }} details={(slot) => <main>{slot}</main>} />
    );
    const { rerender } = render(el(first));
    rerender(el(second));
    fireEvent.click(screen.getAllByTestId(/^ca-chip-/)[0]);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
  test("opens on the site under the one ShellBar, with the agent and the consumer greeting in the corner panel", () => {
    render(<ViewsLab />);
    expect(screen.getAllByTestId("shell-bar")).toHaveLength(1);
    expect(screen.getByTestId("site")).toBeInTheDocument();
    const panel = screen.getByTestId("site-panel");
    expect(within(panel).getByTestId("agent-column")).toBeInTheDocument();
    expect(within(panel).getByTestId("ca-starter")).toHaveTextContent("Hi Alex");
    expect(panel.querySelector('.ca[data-view="panel"]')).not.toBeNull();
    expect(screen.queryByTestId("evidence")).toBeNull();
  });
  test("the site's nav is the ShellBar nav (only prompts the lab has), and a nav item sends its prompt", () => {
    const run = vi.fn();
    render(<ViewsLab onRun={run} />);
    const bar = screen.getByTestId("shell-bar");
    expect(within(bar).getByTestId("nav-site-0")).toHaveTextContent("My trips");
    expect(within(bar).queryByText("Not offered")).toBeNull();
    fireEvent.click(within(bar).getByTestId("nav-site-0"));
    expect(run).toHaveBeenCalledWith("show my upcoming trips");
  });
  test("one agent: site, full page, details and back keep the same turns, never re-mount it and never run again", () => {
    const run = vi.fn();
    render(<ViewsLab onRun={run} />);
    fireEvent.click(screen.getByTestId("site-ask-den"));
    expect(run).toHaveBeenCalledTimes(1);
    const said = () => screen.getAllByTestId("turn").map((t) => t.querySelector(".turn__said").textContent);
    expect(said()).toEqual(["book a business seat to Denver for $380"]);
    fireEvent.click(screen.getByTestId("site-expand"));
    expect(screen.getByTestId("agent-column").closest('.ca[data-view="clean"]')).not.toBeNull();
    expect(said()).toEqual(["book a business seat to Denver for $380"]);
    fireEvent.click(screen.getByTestId("extra-view-switch"));
    expect(screen.getByTestId("details-page")).toContainElement(screen.getByTestId("agent-column"));
    expect(screen.getByTestId("evidence")).toBeInTheDocument();
    expect(screen.getByText("PERMIT")).toBeInTheDocument();
    expect(screen.getByTestId("extra-view-switch")).toHaveTextContent("Consumer view");
    fireEvent.click(screen.getByTestId("extra-view-switch"));
    expect(screen.getByTestId("agent-column").closest('.ca[data-view="clean"]')).not.toBeNull(); // back to the look it left
    fireEvent.click(screen.getByTestId("ca-back-to-site"));
    expect(screen.getByTestId("site-panel")).toContainElement(screen.getByTestId("agent-column"));
    expect(said()).toEqual(["book a business seat to Denver for $380"]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(mounts).toBe(1);
  });
  test("a lab's own shellBar.extra is kept beside the view switch, in the row and in the sheet (review: it was dropped)", () => {
    for (const extra of [{ node: <button type="button" data-testid="lab-extra">Run log</button>, sheet: <button type="button" data-testid="lab-extra-sheet">Run log</button> }, <button type="button" data-testid="lab-extra">Run log</button>]) {
      const { unmount } = render(
        <ConsumerViews labId={LAB} site={site} user="alex" prompts={prompts} onAsk={() => {}} agent={<AgentColumn agent={agent} turns={[]} composer={{ kind: "chat", onSubmit() {} }} />}
          shellBar={{ brand: { mark: "PA", name: "PingAir" }, extra }} layoutProps={{ labId: LAB }} details={(slot) => <main>{slot}</main>} />,
      );
      const bar = screen.getByTestId("shell-bar");
      expect(within(bar).getByTestId("lab-extra")).toBeInTheDocument();
      expect(within(bar).getByTestId("extra-view-switch")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("menu-button"));
      expect(screen.getByTestId("extra-view-switch-sheet")).toBeInTheDocument();
      if (extra.sheet) expect(screen.getByTestId("lab-extra-sheet")).toBeInTheDocument();
      unmount();
    }
  });
  test("the view switch is the bar's one extra, neutral, in the row and in the phone sheet", () => {
    render(<ViewsLab />);
    const sw = screen.getByTestId("extra-view-switch");
    expect(sw).toHaveTextContent("Show details");
    expect(sw).not.toHaveClass("primary");
    fireEvent.click(screen.getByTestId("menu-button"));
    expect(screen.getByTestId("extra-view-switch-sheet")).toHaveTextContent("Show details");
  });
  test("every view renders the one ShellBar and no second header or theme control", () => {
    const { container } = render(<ViewsLab />);
    for (const go of [() => fireEvent.click(screen.getByTestId("site-expand")), () => fireEvent.click(screen.getByTestId("extra-view-switch"))]) {
      go();
      expect(screen.getAllByTestId("shell-bar")).toHaveLength(1);
      expect(container.querySelectorAll("header.shell-bar, .ca-bar, .site-bar")).toHaveLength(1);
      expect(screen.queryByTestId("ca-theme")).toBeNull();
    }
  });
  test("overlays (sign-in, phone, mode notice) render in every view", () => {
    render(<ViewsLab overlays={<div role="dialog" data-testid="mode-notice">MOCK</div>} />);
    expect(screen.getByTestId("mode-notice")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("extra-view-switch"));
    expect(screen.getByTestId("mode-notice")).toBeInTheDocument();
  });
  test("a reload opens on the view the tab remembers; ?details=1 opens the details page", () => {
    const { unmount } = render(<ViewsLab />);
    fireEvent.click(screen.getByTestId("site-expand"));
    unmount();
    render(<ViewsLab />);
    expect(screen.getByTestId("agent-column").closest('.ca[data-view="clean"]')).not.toBeNull();
    cleanup();
    window.history.replaceState(null, "", "/test-lab/?details=1");
    render(<ViewsLab />);
    expect(screen.getByTestId("details-page")).toBeInTheDocument();
  });
  test("the consumer greeting's suggestion sends through the lab's onAsk", () => {
    const run = vi.fn();
    render(<ViewsLab onRun={run} />);
    fireEvent.click(within(screen.getByTestId("ca-starter")).getAllByRole("button")[0]);
    expect(run).toHaveBeenCalledWith("show my upcoming trips");
  });
});
