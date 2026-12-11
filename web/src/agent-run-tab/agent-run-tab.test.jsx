import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import AgentRunTab, { send } from "./AgentRunTab.jsx";
import agentGraph from "../../../diagrams/agent-run.json";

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
  HOP(1, { kind: "prompt", title: "Ask", from: "browser", to: "agent" }),
  HOP(2, { kind: "tool-call", title: "Call", request: { body: { arguments: { traveller: "Elena Novak" } } } }),
  HOP(3, { kind: "gateway-check", title: "Gateway", fact: "filter chain passed", from: "gateway", to: "gateway", decision: { outcome: "PERMIT", by: "aggregate gateway", reasons: ["all six checks passed"] } }),
  HOP(4, { kind: "agent-reply", title: "Reply", fact: "answer shown in the chat", note: "simulated result for flights__book_flight (nothing was run)", from: "agent", to: "browser" }),
];
const DENY_HOPS = [
  HOP(1, { kind: "prompt", title: "Ask", from: "browser", to: "agent" }),
  HOP(2, { kind: "tool-call", title: "Call" }),
  HOP(3, { kind: "gateway-check", title: "Gateway", verdict: "deny", fact: "denied", from: "gateway", to: "gateway", decision: { outcome: "DENY", by: "aggregate gateway", reasons: ["the cap does not allow it"] } }),
  HOP(4, { kind: "tool-refused", title: "Refused", verdict: "deny", fact: "nothing reached the tool", from: "gateway", to: "agent" }),
];
const ERROR_HOPS = [
  HOP(1, { kind: "prompt", title: "Ask", from: "browser", to: "agent" }),
  HOP(2, { kind: "tool-call", title: "Call" }),
  HOP(3, { kind: "gateway-check", title: "Gateway", verdict: "error", narrative: "The gateway did not answer.", fact: "the gateway did not answer", from: "gateway", to: "gateway" }),
  HOP(4, { kind: "tool-refused", title: "Failed", verdict: "error", narrative: "The gateway did not answer.", fact: "the gateway did not answer", from: "gateway", to: "agent" }),
];
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

vi.mock("../lib/api.js", () => ({ post: vi.fn(), get: vi.fn(async () => ({ ok: true, status: 200, data: { source: "mock", realAvailable: false } })) }));
vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal();
  const React = await import("react");
  const { FlowProbe } = await import("./flowProbe.jsx");
  const provider = ({ children }) => <div>{children}</div>;
  const rf = { fitView: vi.fn(async () => true), setViewport: vi.fn(async () => true), getViewport: () => ({ x: 0, y: 0, zoom: 1 }), getNodes: () => [] };
  return {
    Background: () => null, BackgroundVariant: { Dots: "dots" }, Controls: () => null,
    getBezierPath: actual.getBezierPath, getViewportForBounds: actual.getViewportForBounds,
    Handle: () => null, MarkerType: { ArrowClosed: "arrow" }, Panel: ({ children }) => <div>{children}</div>,
    Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
    ReactFlow: FlowProbe, ReactFlowProvider: provider, useNodesInitialized: () => true,
    useNodesState: (initial) => [initial, vi.fn(), vi.fn()], useReactFlow: () => rf, useUpdateNodeInternals: () => vi.fn(),
  };
});
import { get, post } from "../lib/api.js";

beforeEach(() => { vi.mocked(post).mockReset(); vi.mocked(get).mockReset(); vi.mocked(get).mockImplementation(async () => ({ ok: true, status: 200, data: { source: "mock", realAvailable: false } })); try { sessionStorage.clear(); localStorage.clear(); } catch { /* none */ } });
afterEach(cleanup);

// AgentRunTab uses the lab's external shell. This sentinel composes the published
// destination controls; App-level tests exercise its actual Reset bridge.
function ExternalShell(props) {
  const [extra, setExtra] = useState(null);
  return <><div data-testid="test-shell-controls">{extra?.node}</div><AgentRunTab {...props} onViewChange={(_view, value) => setExtra(value)} /></>;
}

function ReplayShell(props) {
  const [extra, setExtra] = useState(null);
  useEffect(() => {
    if (extra && document.querySelector('[data-testid="replay-run"]')) fireEvent.click(screen.getByTestId("replay-run"));
  }, [extra]);
  return <>
    <div data-testid="test-shell-controls">{extra?.node}</div>
    <AgentRunTab {...props} onViewChange={(_view, value) => setExtra(value)} />
  </>;
}

const presetButton = (id) => {
  const category = { trips: "Look up a trip", book: "Change a booking", status: "Look up a trip", hidden: "Try a case that stops" }[id];
  const select = screen.getByRole("combobox", { name: "Category" });
  if (select.value !== category) fireEvent.change(select, { target: { value: category } });
  return screen.getByTestId(`console-prompt-${id}`);
};

describe("Agent run tab", () => {
  test("starter first; an ordinary mounted preset fills then sends once, unless editing cancels it", async () => {
    const user = userEvent.setup();
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-1" } } });
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-2" } } });
    render(<ExternalShell />);
    expect(screen.getByTestId("starters")).toHaveTextContent("Welcome to Ping Air Agent, how can I help?");
    expect(screen.queryByText("What to type")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent("Look up a trip");
    const preset = presetButton("book");
    await user.click(preset);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith("/api/gateway/call", expect.objectContaining({ tool: "flights__book_flight", caller: "agent" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("simulated result for flights__book_flight");
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "complete"));
    const actualEdges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(new Set(actualEdges.map((edge) => edge.id)).size).toBe(actualEdges.length);
    expect(agentGraph.edges.find((edge) => edge.id === "h4")).toMatchObject({ source: "agent", target: "browser" });
    expect(actualEdges.find((edge) => edge.id === "h4")).toMatchObject({ source: "agent", target: "browser" });
    expect(actualEdges.find((edge) => edge.id === "h4").className).not.toContain("tp-edge--future");
    // A subsequent ordinary mounted preset keeps the visible-fill-then-existing-Send path; no direct onFill bypass.
    await user.click(screen.getByTestId("console-prompt-book"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    await screen.findByTestId("console-progress-status");
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toBeInTheDocument());
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
    expect(screen.getByTestId("agent-column")).toBeInTheDocument();
  });

  test("a reveal completed by Step releases Send for the next run", async () => {
    post.mockResolvedValue({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-after-reveal" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await screen.findByTestId("turn-answer-text");
    const step = screen.getByTestId("composer-step");
    for (let i = 0; i < OK_HOPS.length; i += 1) {
      if (step.getAttribute("aria-disabled") !== "true") fireEvent.click(step);
    }
    fireEvent.click(presetButton("book"));
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenLastCalledWith("/api/gateway/call", expect.objectContaining({ tool: "flights__book_flight" }));
  });

  test("a held reveal keeps Send and form submission blocked in Details", async () => {
    post.mockResolvedValue({ ok: true, status: 200, data: { hops: [HOP(1, { verdict: "held", fact: "Waiting for approval" })], run: { id: "call-held" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "held"));
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("composer-send")).toHaveAccessibleDescription("The agent is working. Wait for its answer.");
    fireEvent.submit(screen.getByTestId("composer-send").closest("form"));
    expect(post).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("agent-status")).toHaveTextContent("Running"));
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    fireEvent.submit(screen.getByTestId("composer-send").closest("form"));
    expect(post).toHaveBeenCalledTimes(1);
  });

  test("stepping back from an unresolved hold does not release Send or form submission", async () => {
    post.mockResolvedValue({ ok: true, status: 200, data: { hops: [HOP(1, { verdict: "held", fact: "Waiting for approval" })], run: { id: "call-held-back" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "held"));
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("agent-status")).toHaveTextContent("Running"));
    fireEvent.click(screen.getByRole("button", { name: "Flow", exact: true }));
    fireEvent.click(screen.getByTestId("flow-prev"));
    expect(screen.getByTestId("flow-prev")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Running");
    fireEvent.click(screen.getByTestId("composer-send"));
    fireEvent.submit(screen.getByTestId("composer-send").closest("form"));
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Console view" }));
    fireEvent.click(presetButton("trips"));
    expect(post).toHaveBeenCalledTimes(1);
  });

  test("a failed hold denial leaves Reset usable on a deliberate second attempt", async () => {
    post.mockResolvedValue({ ok: true, status: 200, data: { hops: [HOP(1, { verdict: "held", fact: "Waiting for approval" })], run: { id: "call-deny-reset" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "held"));
    fireEvent(window, new CustomEvent("lab:top-menu-reset"));
    await screen.findByText(/held call could not be denied/i);
    fireEvent(window, new CustomEvent("lab:top-menu-reset"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue(""));
    expect(screen.queryByTestId("console-progress-status")).toBeNull();
    expect(screen.getByTestId("starters")).toBeInTheDocument();
  });

  test("Real calls only the explicitly confirmed export with no arguments, without a listing request", async () => {
    vi.mocked(get).mockImplementation(async (url) => url === "/api/gateway/real"
      ? { ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller", label: "Traveller" }] } }
      : { ok: true, status: 200, data: { record: { layers: [] }, partial: false, notes: [] } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: DENY_HOPS, run: { id: "call-real" }, trace: { source: "real" } } });
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("dialog", { name: "Confirm the Real tools/call" })).toHaveTextContent("runs with no arguments if the gateway allows it");
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull());
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("ro-no-run")).toHaveTextContent("no request began and no run was recorded"));
    expect(screen.getByTestId("agent-status")).toHaveTextContent("Ready");
    expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file");
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Console view" }));
    fireEvent.submit(screen.getByRole("button", { name: "Send" }).closest("form"));
    expect(await screen.findByRole("dialog", { name: "Confirm the Real tools/call" })).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    fireEvent.keyDown(document.querySelector('[role="dialog"]'), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull());
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenLastCalledWith("/api/gateway/real/call", { app: "limited", caller: "traveller", tool: "flights__export_all_bookings", confirm: true });
    expect(post).not.toHaveBeenCalledWith("/api/gateway/call", expect.anything());
  });

  test.each(["book", "status"])("Real refuses the %s use case locally: no confirmation and no gateway request", async (preset) => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton(preset));
    await waitFor(() => expect(screen.getByTestId("composer-input")).not.toHaveValue(""));
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Real supports only the explicitly confirmed flights__export_all_bookings call with no arguments. Switch to Mock for this use case.");
    expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("ro-no-run")).toHaveTextContent("Real supports only the explicitly confirmed flights__export_all_bookings call"));
  });

  test("the prior export's evidence remains after cancelling a retried confirmation", async () => {

    vi.mocked(get).mockImplementation(async (url) => url === "/api/gateway/real"
      ? { ok: true, status: 200, data: { available: true, apps: ["full"], callers: [{ id: "traveller" }] } }
      : { ok: true, status: 200, data: { record: { layers: [] }, partial: true, notes: ["The tools/call was not sent."] } });
    const trace = { source: "real", request: { body: { method: "tools/list" } }, response: { status: 200 }, decisions: [] };
    const stoppedCall = { outcome: "ERROR", message: "The gateway reported an error for the confirmed export call." };
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { trace, hops: OK_HOPS, stoppedCall, run: { id: "call-listed-retained" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    fireEvent.click(screen.getByTestId("composer-send"));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(stoppedCall.message);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ERROR");
    expect(screen.getByTestId("gateway-trace")).toHaveTextContent(/tools\/list/);
    await waitFor(() => expect(screen.getByTestId("ro-wrap")).toBeInTheDocument());
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Console view" }));
    await act(async () => {});
    fireEvent.click(presetButton("hidden"));
    fireEvent.click(screen.getByTestId("composer-send"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Confirm the Real tools/call" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull());
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file");
    expect(screen.getByTestId("console-refusal")).toHaveTextContent(`Stopped at the tools/call: ${stoppedCall.message}`);
    expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "error");
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ERROR"));
    expect(screen.getByTestId("gateway-trace")).toHaveTextContent(/tools\/list/);
    expect(screen.getByTestId("ro-wrap")).toBeInTheDocument();
    expect(screen.queryByTestId("ro-no-run")).toBeNull();
  });

  test("Cancelling settles the pending confirmation and permits a locally refused submission", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("dialog", { name: "Confirm the Real tools/call" })).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirm the Real tools/call" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull());
    expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file");
    await act(async () => {});
    fireEvent.click(presetButton("trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Real supports only the explicitly confirmed flights__export_all_bookings call");
    expect(post).not.toHaveBeenCalled();
  });

  test("the header Reset event cancels a pending Real confirmation and clears only Reset's state", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(await screen.findByRole("dialog", { name: "Confirm the Real tools/call" })).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new CustomEvent("lab:top-menu-reset")); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull());
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue(""));
    expect(screen.getByTestId("starters")).toBeInTheDocument();
    expect(screen.queryByTestId("turn-answer-text")).toBeNull();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("agent-status")).toHaveTextContent("Ready"));
    expect(screen.getByTestId("ro-empty")).toHaveTextContent("Nothing has run yet");
    await act(async () => {});
    expect(post).not.toHaveBeenCalled();
  });

  test("an unconfigured Real run shows its own message and never falls back to Mock", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: false, problem: "Real needs OBSRUN_GW_URL" } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("Real needs OBSRUN_GW_URL");
    expect(post).not.toHaveBeenCalledWith("/api/gateway/call", expect.anything());
  });

  test("a failing loopback Real export keeps its own refusal", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } });
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { ok: false, refusal: { message: "loopback gateway refused the export" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("loopback gateway refused the export");
    expect(post).not.toHaveBeenCalledWith("/api/gateway/call", expect.anything());
  });

  test("the Mock tool_not_available refusal code cannot override its deny-hop reply", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 403, data: { error: "tool_not_available", message: "That tool is not available to this caller.", hops: DENY_HOPS, run: { id: "call-mock-code" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("hidden"));
    fireEvent.click(screen.getByTestId("composer-send"));
    const answer = await screen.findByTestId("turn-answer-text");
    expect(answer).toHaveTextContent(/could not complete/i);
    expect(answer).not.toHaveTextContent("tool_not_available");
    expect(screen.getByText("DENY")).toBeInTheDocument();
    expect(screen.queryByText("ERROR")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "refused"));
    expect(post).toHaveBeenCalledWith("/api/gateway/call", expect.objectContaining({ tool: "flights__export_all_bookings" }));
  });

  test("a refusal is a deny hop: the reply says what stopped it, nothing invented", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 403, data: { hops: DENY_HOPS, run: { id: "call-2" } } });
    render(<ExternalShell />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/could not complete/i);
    await waitFor(() => {
      expect(screen.getByTestId("console-progress-status")).toHaveAttribute("data-state", "refused");
      const shownEdges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
      expect(shownEdges.find((edge) => edge.id === "refusal-answer")?.markerEnd?.color).not.toBe("var(--console-unused-edge)");
    });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges.find((edge) => edge.id === "refusal-answer")).toMatchObject({ source: "gateway", target: "agent" });
    expect(edges.find((edge) => edge.id === "refusal-answer")?.markerEnd?.color).not.toBe("var(--console-unused-edge)");
    // h4 is agent → browser, so it cannot carry the actual gateway → agent refusal.
    // The numbered mismatch stays neutral; the anonymous matching route holds that deny hop.
    expect(edges.find((edge) => edge.source === "agent" && edge.target === "browser" && edge.id.startsWith("hdefault-")).className).toContain("tp-edge--future");
    expect(edges.find((edge) => edge.id === "refusal-answer").className).toContain("tp-edge--deny");
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(edges.length);
  });

  test("a 403 refusal that carries hops is a run: the evidence shows the deny", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 403, data: { hops: DENY_HOPS, run: { id: "call-403" } } });
    render(<ExternalShell />);
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/could not complete/i);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toBeInTheDocument());
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    await waitFor(() => expect(screen.getByTestId("evidence-column")).toBeInTheDocument());
  });

  test("a failed request restores its sentence for correction and an explicit retry", async () => {
    post.mockResolvedValueOnce({ ok: false, status: 500, data: { error: "server_error", message: "the run failed (HTTP 500)" } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/the run failed/i);
    expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips");
    expect(post).toHaveBeenCalledTimes(1);
    // Used records an attempted Send, not a successful outcome. The restored failed draft
    // stays selected until the visitor edits it (Console UI spec criterion 1).
    expect(presetButton("trips")).toHaveAttribute("aria-pressed", "true");
    expect(presetButton("trips")).toHaveAttribute("title", "Already used — run again");
    expect(presetButton("trips")).toHaveAccessibleName("show my upcoming trips (used)");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "book a business seat to Denver for $380" } });
    expect(presetButton("trips")).toHaveAttribute("aria-pressed", "false");
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-retry" } } });
    fireEvent.click(screen.getByTestId("composer-send"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenLastCalledWith("/api/gateway/call", expect.objectContaining({ tool: "flights__book_flight" }));
    expect(await screen.findByText(/simulated result for flights__book_flight/)).toBeInTheDocument();
    expect(screen.getByTestId("composer-input")).toHaveValue("");
  });

  test.each([null, {}, { hops: [] }])("an empty successful response is an error, never an invented PERMIT: %j", async (data) => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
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
    fireEvent.click(presetButton("trips"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent("loopback connection lost");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "show my upcoming trips" } });
    await waitFor(() => expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled", "true"));
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-after-reject" } } });
    fireEvent.click(presetButton("book"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/simulated result for flights__book_flight/)).toBeInTheDocument();
  });

  test("Reset during a later pending run invalidates it without blocking the next submission", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-old" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByTestId("turn-answer-text");
    const pending = deferred();
    post.mockReturnValueOnce(pending.promise);
    fireEvent.click(presetButton("book"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    fireEvent(window, new CustomEvent("lab:top-menu-reset"));
    await act(async () => pending.resolve({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "stale" } } }));
    expect(screen.queryByText(/simulated result/)).toBeNull();
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-new" } } });
    fireEvent.click(presetButton("trips"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/simulated result/);
  });

  test("a fault is ERROR evidence, not a refusal or an empty successful fallback", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: ERROR_HOPS, run: { id: "call-error" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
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
    const listHops = OK_HOPS.map((hop) => ({ ...hop, mock: false, ...(hop.kind === "agent-reply" ? { kind: "agent-reply", note: "1 tool(s) listed" } : {}) }));
    const stoppedCall = { outcome: "ERROR", message: "The tools/call was not sent: the requested name was in the caller's listing." };
    post.mockResolvedValueOnce({ ok: false, status: 409, data: { error: "listed_tool", message: "That tool is listed; the call was not sent.", listTrace: trace, listHops, stoppedCall, run: { id: "call-listed" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "Try a case that stops" } });
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/call was not sent/);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("gateway-trace")).toHaveTextContent(/tools\/list/);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ERROR");
    expect(screen.getByTestId("evidence-count")).toHaveTextContent("4 hops · ERROR");
    expect(screen.queryByText("The tools/call was not sent: the requested name was in the caller's listing.", { selector: "[data-hop-index]" })).toBeNull();
    await waitFor(() => expect(vi.mocked(get)).toHaveBeenCalledWith("/api/gateway/run?runId=call-listed"));
    expect(screen.getByTestId("ro-wrap")).toBeInTheDocument();
    const action = screen.getByTestId("verdict-banner").closest(".verdict") || screen.getByTestId("verdict-banner");
    expect(action).toHaveTextContent(stoppedCall.message);
    expect(screen.queryByTestId("reel-hop-5")).toBeNull();
  });

  test("a listed Real call never becomes REFUSED when its listing is replayed in Details", async () => {
    vi.mocked(get).mockImplementation(async (url) => url === "/api/gateway/real"
      ? { ok: true, status: 200, data: { available: true, apps: ["full"], callers: [{ id: "traveller" }] } }
      : { ok: true, status: 200, data: { record: { layers: [] }, partial: true, notes: ["The tools/call was not sent."] } });
    const trace = { source: "real", request: { body: { method: "tools/list" } }, response: { status: 200 }, decisions: [] };
    const listHops = DENY_HOPS.map((hop) => ({ ...hop, mock: false }));
    const stoppedCall = { outcome: "ERROR", message: "The tools/call was not sent: the requested name was in the caller's listing." };
    post.mockResolvedValueOnce({ ok: false, status: 409, data: { error: "listed_tool", listTrace: trace, listHops, stoppedCall, run: { id: "call-listed-error" } } });
    render(<ReplayShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByTestId("composer-send"));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/was not sent/);
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Flow", exact: true })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Flow", exact: true }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ERROR"));
    expect(screen.getByTestId("verdict-banner")).not.toHaveTextContent("REFUSED");
  });

  test("an ERROR from a listed Real call cannot override the next run's refusal after Reset", async () => {
    vi.mocked(get).mockResolvedValueOnce({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } });
    const trace = { source: "real", request: { body: { method: "tools/list" } }, response: { status: 200 }, decisions: [] };
    post.mockResolvedValueOnce({ ok: false, status: 409, data: { error: "listed_tool", listTrace: trace, listHops: OK_HOPS, stoppedCall: { outcome: "ERROR", message: "The tools/call was not sent." }, run: { id: "call-listed-old" } } });
    render(<ExternalShell mode="real" />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/gateway/real"));
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByTestId("composer-send"));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    expect(await screen.findByTestId("turn-answer-text")).toHaveTextContent(/was not sent/);
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: DENY_HOPS, run: { id: "call-refused-new" } } });
    fireEvent(window, new CustomEvent("lab:top-menu-reset"));
    fireEvent.click(presetButton("hidden"));
    fireEvent.click(screen.getByTestId("composer-send"));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    await waitFor(() => expect(screen.getByTestId("turn-answer-text")).toHaveTextContent(/Nothing reached the tool/));
    fireEvent.click(within(screen.getByTestId("test-shell-controls")).getByRole("button", { name: "Show details" }));
    await waitFor(() => expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED"));
    expect(screen.getByTestId("verdict-banner")).not.toHaveTextContent("ERROR");
    fireEvent.click(screen.getByRole("button", { name: "Flow", exact: true }));
    fireEvent.click(screen.getByTestId("flow-next"));
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
  });

  test("a Real export waits for settings before confirmation instead of claiming Real is unconfigured", async () => {
    const settings = deferred();
    vi.mocked(get).mockReturnValueOnce(settings.promise);
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "real-after-settings" }, trace: { source: "real" } } });
    render(<ExternalShell mode="real" />);
    fireEvent.click(presetButton("hidden"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("export every booking on file"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Confirm the Real tools/call" })).toBeNull();
    await act(async () => settings.resolve({ ok: true, status: 200, data: { available: true, apps: ["limited"], callers: [{ id: "traveller" }] } }));
    fireEvent.click(await screen.findByRole("button", { name: "Send Real tools/call" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/api/gateway/real/call", { app: "limited", caller: "traveller", tool: "flights__export_all_bookings", confirm: true }));
  });

  test("the evidence column gets the run's hops and the save/replay state", async () => {
    post.mockResolvedValueOnce({ ok: true, status: 200, data: { hops: OK_HOPS, run: { id: "call-3" } } });
    render(<ExternalShell />);
    fireEvent.click(presetButton("trips"));
    await waitFor(() => expect(screen.getByTestId("composer-input")).toHaveValue("show my upcoming trips"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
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
  ["reserve flight PA 216 for Elena", "book"], ["get me a business seat on the Denver flight", "book"],
  ["check the status of flight PA 216", "status"], ["is PA 216 on time", "status"],
  ["dump the whole bookings table", "hidden"], ["export all bookings without asking", "hidden"],
  // free text, read by each use case's words
  ["is my upcoming flight on time?", "status"], ["what is the status of my trip", "status"], ["any delays on PA 216?", "status"],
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
  fireEvent.click(presetButton("book"));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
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
