import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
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
  HOP(1, { kind: "tool-call", title: "Call", request: { body: { arguments: { traveller: "Elena Novak" } } } }),
  HOP(2, { kind: "gateway-check", title: "Gateway", fact: "filter chain passed" }),
  HOP(3, { kind: "agent-reply", title: "Reply", fact: "answer shown in the chat", note: "simulated result for flights__book_flight (nothing was run)" }),
];
const DENY_HOPS = [
  HOP(1, { kind: "tool-call", title: "Call" }),
  HOP(2, { kind: "gateway-check", title: "Gateway", verdict: "deny", fact: "denied", decision: { outcome: "DENY", by: "aggregate gateway", reasons: ["the cap does not allow it"] } }),
  HOP(3, { kind: "tool-refused", title: "Refused", verdict: "deny", fact: "nothing reached the tool" }),
];
const ERROR_HOPS = [
  HOP(1, { kind: "tool-call", title: "Call" }),
  HOP(2, { kind: "gateway-check", title: "Gateway", verdict: "error", narrative: "The gateway did not answer.", fact: "the gateway did not answer" }),
];
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

vi.mock("../lib/api.js", () => ({ post: vi.fn(), get: vi.fn(async () => ({ ok: true, status: 200, data: { source: "mock", realAvailable: false } })) }));
import { get, post } from "../lib/api.js";

beforeEach(() => { vi.mocked(post).mockReset(); vi.mocked(get).mockReset(); vi.mocked(get).mockImplementation(async () => ({ ok: true, status: 200, data: { source: "mock", realAvailable: false } })); try { sessionStorage.clear(); localStorage.clear(); } catch { /* none */ } });
afterEach(cleanup);

// AgentRunTab uses the lab's external shell. This sentinel composes the published
// destination controls; App-level tests exercise its actual Reset bridge.
function ExternalShell(props) {
  const [extra, setExtra] = useState(null);
  return <><div data-testid="test-shell-controls">{extra?.node}</div><AgentRunTab {...props} onViewChange={(_view, value) => setExtra(value)} /></>;
}

describe("Agent run tab", () => {
  test("starter first; a chip runs the use case and the reply comes from the run's own hops", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-1" } } });
    render(<ExternalShell />);
    expect(screen.getByTestId("starters")).toHaveTextContent("travel-assistant at Larkspur Air");
    fireEvent.click(screen.getByTestId("console-prompt-book"));
    expect(post).toHaveBeenCalledWith("/api/gateway/call", expect.objectContaining({ tool: "flights__book_flight", caller: "agent" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("simulated result for flights__book_flight");
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "complete"));
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toBeInTheDocument());
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
  });

  test("Real uses its app-scoped listing, then only a confirmed hidden-name call with no arguments", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller", label: "Traveller" }] } });
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "list-real" }, trace: { source: "real" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/gateway/real/list", { app: "limited", caller: "traveller" }));
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: DENY_HOPS, run: { id: "call-real" }, trace: { source: "real" } } });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(screen.getByTestId("console-prompt-hidden"));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith("/api/gateway/real/call", { app: "limited", caller: "traveller", tool: "flights__export_all_bookings", confirm: true }));
    expect(post).not.toHaveBeenCalledWith("/api/gateway/call", expect.anything());
  });

  test("an unconfigured Real run shows its own message and never falls back to Mock", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: false, problem: "Real needs OBSRUN_GW_URL" } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Real needs OBSRUN_GW_URL");
    expect(post).not.toHaveBeenCalledWith("/api/gateway/call", expect.anything());
  });

  test("a failing loopback Real listing keeps its own refusal", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } });
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { ok: false, refusal: { message: "loopback gateway refused the listing" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("loopback gateway refused the listing");
    expect(post).not.toHaveBeenCalledWith("/api/gateway/call", expect.anything());
  });

  test("a refusal is a deny hop: the reply says what stopped it, nothing invented", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 403, data: { hops: DENY_HOPS, run: { id: "call-2" } } });
    render(<ExternalShell />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(screen.getByTestId("console-prompt-hidden"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/could not complete/i);
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "refused"));
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toBeInTheDocument());
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
  });

  test("a 403 refusal that carries hops is a run: the evidence shows the deny", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 403, data: { hops: DENY_HOPS, run: { id: "call-403" } } });
    render(<ExternalShell />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(screen.getByTestId("console-prompt-hidden"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/could not complete/i);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toBeInTheDocument());
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    await waitFor(() => expect(screen.getByTestId("evidence-column")).toBeInTheDocument());
  });

  test("a failed request answers with the server's own words, no reply is invented", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 500, data: { error: "server_error", message: "the run failed (HTTP 500)" } });
    render(<ExternalShell />);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/the run failed/i);
  });

  test.each([null, {}, { hops: [] }])("an empty successful response is an error, never an invented PERMIT: %j", async (data) => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data });
    render(<ExternalShell />);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    const answer = await screen.findByTestId("turn-answer-text");
    expect(answer).toHaveTextContent(/no evidence|valid run|could not read/i);
    expect(answer.closest("[data-testid^=turn]") || answer.parentElement).not.toHaveTextContent("PERMIT");
    expect(screen.queryByText("Done.")).toBeNull();
    expect(screen.queryByTestId("console-progress-status")).toBeNull();
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
  });

  test("a rejected request finishes its turn and permits a later submission", async () => {
    post.mockRejectedValueOnce(new Error("loopback connection lost"));
    render(<ExternalShell />);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("loopback connection lost");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "show my upcoming trips" } });
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-after-reject" } } });
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/simulated result for flights__book_flight/)).toBeInTheDocument();
  });

  test("Reset during a later pending run invalidates it without blocking the next submission", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-old" } } });
    render(<ExternalShell />);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    await screen.findByTestId("turn-answer-text");
    const pending = deferred();
    post.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    fireEvent(window, new CustomEvent("lab:top-menu-reset"));
    await act(async () => pending.resolve({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "stale" } } }));
    expect(screen.queryByText(/simulated result/)).toBeNull();
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-new" } } });
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/simulated result/);
  });

  test("a fault is ERROR evidence, not a refusal or an empty successful fallback", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: ERROR_HOPS, run: { id: "call-error" } } });
    render(<ExternalShell />);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    const answer = await screen.findByTestId("turn-answer-text");
    expect(answer).toHaveTextContent(/did not answer/);
    expect(answer).not.toHaveTextContent(/refused/i);
    expect(screen.getByText("ERROR")).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ERROR"));
  });

  test("a listed Real tool keeps the listing trace and run evidence while refusing the call", async () => {
    vi.mocked(get).mockImplementation(async (url) => url === "/api/gateway/real"
      ? { ok: true, status: 200, data: { available: true, apps: ["full"], callers: [{ id: "traveller" }] } }
      : { ok: true, status: 200, data: { record: { layers: [] }, partial: true, notes: ["The tools/call was not sent."] } });
    const trace = { source: "real", request: { body: { method: "tools/list" } }, response: { status: 200 }, decisions: [] };
    const listHops = [HOP(1, { kind: "tools-list", mock: false, from: "agent", to: "gateway" }), HOP(2, { kind: "gateway-check", mock: false, from: "gateway", to: "gateway" }), HOP(3, { kind: "agent-reply", mock: false, from: "agent", to: "agent", note: "1 tool(s) listed" })];
    post.mockResolvedValueOnce({ ok: false, status: 409, data: { error: "listed_tool", message: "That tool is listed; the call was not sent.", listTrace: trace, hops: listHops, run: { id: "call-listed" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(screen.getByTestId("console-prompt-hidden"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/call was not sent/);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("gateway-trace")).toHaveTextContent(/tools\/list/);
    await waitFor(() => expect(vi.mocked(get)).toHaveBeenCalledWith("/api/gateway/run?runId=call-listed"));
    expect(screen.getByTestId("ro-wrap")).toBeInTheDocument();
  });

  test("Real prompts wait for the settings request instead of claiming Real is unconfigured", async () => {
    const settings = deferred();
    vi.mocked(get).mockReturnValueOnce(settings.promise);
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "real-after-settings" }, trace: { source: "real" } } });
    render(<ExternalShell mode="real" />);
    fireEvent.click(screen.getByTestId("console-prompt-trips"));
    expect(post).not.toHaveBeenCalled();
    await act(async () => settings.resolve({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/gateway/real/list", { app: "limited", caller: "traveller" }));
  });

  test("the evidence column gets the run's hops and the save/replay state", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-3" } } });
    render(<ExternalShell />);
    fireEvent.click(screen.getByTestId("console-prompt-status"));
    await screen.findByTestId("turn-answer-text");
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("evidence-column")).toBeInTheDocument();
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
    render(<ExternalShell />);
    type("what's the weather in Lisbon");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/did you mean/i);
    expect(post).not.toHaveBeenCalled();
  });

  test("the visitor's own words are read to a use case and the turn keeps their words", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-t" } } });
    render(<ExternalShell />);
    type("is my flight on time?");
    expect(post).toHaveBeenCalledWith("/api/gateway/call", expect.objectContaining({ tool: "status__flight_status" }));
    expect(within(screen.getByTestId("turns")).getByText("is my flight on time?")).toBeInTheDocument();
  });

  test("text that reads two ways is not guessed", async () => {
    render(<ExternalShell />);
    type("book a seat and export every booking");
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/which|one at a time/i);
    expect(post).not.toHaveBeenCalled();
  });

  test("no fill-only prompt list: every prompt the agent offers sends", () => {
    render(<ExternalShell />);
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
  render(<ExternalShell />);
  fireEvent.click(screen.getByTestId("console-prompt-book"));
  await screen.findByTestId("turn-answer-text");
  await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "complete"));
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
