import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AgentRunTab from "./AgentRunTab.jsx";

// The tab's contract: the agent column sends a request, the evidence column draws the hops, the reply is derived from the
// run (never invented), and a refusal is a hop with a deny verdict (never a missing hop).


// Two hop sets shaped exactly like the server's hopsOf output (demo-hop/1, enriched).
const HOP = (n, over = {}) => ({
  n, kind: "tool-call", label: `hop ${n}`, from: "agent", to: "gateway", verdict: "ok", mock: true,
  request: {}, response: {}, title: `H${n}`, narrative: `hop ${n}`, fact: "done",
  spec: { none: true, why: "test", failure: "test" },
  ...over,
});
const OK_HOPS = [
  HOP(1, { kind: "tool-call", title: "Call" }),
  HOP(2, { kind: "gateway-check", title: "Gateway", fact: "filter chain passed" }),
  HOP(3, { kind: "agent-reply", title: "Reply", fact: "answer shown in the chat", note: "simulated result for flights__book_flight (nothing was run)" }),
];
const DENY_HOPS = [
  HOP(1, { kind: "tool-call", title: "Call" }),
  HOP(2, { kind: "gateway-check", title: "Gateway", verdict: "deny", fact: "denied", decision: { outcome: "DENY", by: "aggregate gateway", reasons: ["the cap does not allow it"] } }),
  HOP(3, { kind: "tool-refused", title: "Refused", verdict: "deny", fact: "nothing reached the tool" }),
];

vi.mock("../lib/api.js", () => ({ post: vi.fn(), get: vi.fn(async () => ({ ok: true, status: 200, data: { source: "mock", realAvailable: false } })) }));
import { post } from "../lib/api.js";

beforeEach(() => { vi.mocked(post).mockReset(); try { sessionStorage.clear(); } catch { /* none */ } });
afterEach(cleanup);

describe("Agent run tab", () => {
  test("starter first; a chip runs the use case and the reply comes from the run's own hops", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-1" } } });
    render(<AgentRunTab />);
    expect(screen.getByTestId("starters")).toHaveTextContent("travel-assistant at Larkspur Air");
    fireEvent.click(screen.getByRole("button", { name: "book a business seat to Denver for $380" }));
    expect(post).toHaveBeenCalledWith("/api/gateway/call", expect.objectContaining({ tool: "flights__book_flight", caller: "agent" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("simulated result for flights__book_flight");
    expect(screen.getByTestId("decision")).toHaveTextContent("ALLOWED");
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Done");
  });

  test("a refusal is a deny hop: the reply says what stopped it, nothing invented", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 403, data: { hops: DENY_HOPS, run: { id: "call-2" } } });
    render(<AgentRunTab />);
    fireEvent.click(screen.getByRole("button", { name: "export every booking on file" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/could not complete/i);
    expect(screen.getByTestId("decision")).toHaveTextContent("REFUSED");
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Refused");
  });

  test("a 403 refusal that carries hops is a run: the evidence shows the deny", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 403, data: { hops: DENY_HOPS, run: { id: "call-403" } } });
    render(<AgentRunTab />);
    fireEvent.click(screen.getByRole("button", { name: "export every booking on file" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/could not complete/i);
    expect(screen.getByTestId("decision")).toHaveTextContent("REFUSED");
    await waitFor(() => expect(screen.getByTestId("evidence-column")).toBeInTheDocument());
  });

  test("a failed request answers with the server's own words, no reply is invented", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 500, data: { error: "server_error", message: "the run failed (HTTP 500)" } });
    render(<AgentRunTab />);
    fireEvent.click(screen.getByRole("button", { name: "show my upcoming trips" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/the run failed/i);
  });

  test("the evidence column gets the run's hops and the save/replay state", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-3" } } });
    render(<AgentRunTab />);
    fireEvent.click(screen.getByRole("button", { name: "what is the status of my flight to Toronto" }));
    await screen.findByTestId("turn-answer-text");
    await waitFor(() => expect(screen.getByTestId("evidence-column")).toBeInTheDocument());
    expect(within(screen.getByTestId("evidence-column")).getAllByText(/Gateway|Call|Reply/).length).toBeGreaterThan(0);
  });
});

// Criterion 21, one handler for typed and picked text (docs/specs/2026-12-05-chat-consistency.md in AI-DEMO-Standalone).
describe("typed text", () => {
  const type = (text) => {
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: text } });
    fireEvent.click(screen.getByTestId("composer-send"));
  };

  test("text the lab cannot read gets a question from the agent and sends nothing (never runs use case 1)", async () => {
    render(<AgentRunTab />);
    type("what's the weather in Lisbon");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/did you mean/i);
    expect(post).not.toHaveBeenCalled();
  });

  test("the visitor's own words are read to a use case and the turn keeps their words", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-t" } } });
    render(<AgentRunTab />);
    type("is my flight on time?");
    expect(post).toHaveBeenCalledWith("/api/gateway/call", expect.objectContaining({ tool: "status__flight_status" }));
    expect(within(screen.getByTestId("turns")).getByText("is my flight on time?")).toBeInTheDocument();
  });

  test("text that reads two ways is not guessed", async () => {
    render(<AgentRunTab />);
    type("book a seat and export every booking");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/which|one at a time/i);
    expect(post).not.toHaveBeenCalled();
  });

  test("no fill-only prompt list: every prompt the agent offers sends", () => {
    render(<AgentRunTab />);
    expect(screen.queryByTestId("prompt-suggestions")).toBeNull();
  });
});

test.each([
  ["show my upcoming trips", "trips"], ["what flights do I have coming up", "trips"], ["list my booked trips", "trips"],
  ["reserve flight LK 216 for Elena", "book"], ["get me a business seat on the Denver flight", "book"],
  ["check the status of flight LK 216", "status"], ["is LK 216 on time", "status"],
  ["dump the whole bookings table", "hidden"], ["export all bookings without asking", "hidden"],
  // free text, read by each use case's words
  ["is my upcoming flight on time?", "status"], ["what is the status of my trip", "status"], ["any delays on LK 216?", "status"],
  ["I want a seat on the Denver flight", "book"], ["what trips are coming up", "trips"],
])("caseFor reads %j as %s", async (text, id) => {
  const { caseFor } = await import("./AgentRunTab.jsx");
  expect(caseFor(text).id).toBe(id);
});

// Text that names no use case, or a write tool it does not ask for, is a question: never a run.
test.each(["what seat am I in?", "change my seat", "don't book anything", "what's the weather", "book a seat and export every booking"])("caseFor asks about %j", async (text) => {
  const { caseFor } = await import("./AgentRunTab.jsx");
  expect(caseFor(text).question).toBeTruthy();
});

test("a question after a run sends nothing and leaves the run in place", async () => {
  post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-s" } } });
  render(<AgentRunTab />);
  fireEvent.click(screen.getByRole("button", { name: "book a business seat to Denver for $380" }));
  await screen.findByTestId("turn-answer-text");
  await waitFor(() => expect(screen.getByTestId("agent-status")).toHaveTextContent("Done"));
  fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "what's the weather" } });
  fireEvent.click(screen.getByTestId("composer-send"));
  await waitFor(() => expect(screen.getAllByTestId("turn-answer-text")).toHaveLength(2));
  expect(post).toHaveBeenCalledTimes(1);
});

// the chain strip: one line, user -> Agent -> ... -> Tool, only what the hops show
test("the chain strip names the run's participants from the hops, with each verdict as a word", async () => {
  const { default: ChainStrip } = await import("./ChainStrip.jsx");
  render(<ChainStrip hops={OK_HOPS} shown={OK_HOPS} />);
  const strip = screen.getByTestId("chain-strip");
  expect(strip).toHaveTextContent("Elena Novak");
  expect(strip).toHaveTextContent(/Agent gateway/);
  expect(strip).toHaveTextContent("ok");
});
