import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EvidenceColumn from "./EvidenceColumn";

const hops = [{ n: 1, from: "agent", to: "gateway", title: "Check request", kind: "gateway-check", verdict: "ok", mock: true }];
const base = { hops, shown: hops, started: true, selected: null, working: false };
afterEach(cleanup);
describe("EvidenceColumn final UI wiring", () => {
  it("keeps Sequence as the default and Flow opt-in with one reel strip", () => {
    render(<EvidenceColumn {...base} views={["sequence", "reel", "flow"]} runKey="one" flowControls={{ revealed: 1, total: 1 }} />);
    expect(screen.getByTestId("evpanel")).toHaveAttribute("data-view", "sequence");
    expect(screen.queryByTestId("evtab-topology")).toBeNull();
    fireEvent.click(screen.getByTestId("evtab-flow"));
    expect(screen.getByTestId("flow-view")).toBeTruthy();
    expect(screen.getByLabelText("Flow step rail")).toBeTruthy();
  });
  it("announces the verdict in an always-mounted status and uses a keyed banner", () => {
    const { rerender } = render(<EvidenceColumn {...base} decision={null} />);
    const status = screen.getByTestId("verdict-announce");
    expect(status).toHaveAttribute("role", "status");
    expect(status).toBeEmptyDOMElement();
    rerender(<EvidenceColumn {...base} decision={{ outcome: "DENY", text: "Policy refused it." }} />);
    expect(status).toHaveTextContent("REFUSED. Policy refused it.");
    expect(screen.getByTestId("verdict-banner")).toHaveAttribute("data-verdict", "deny");
    expect(document.querySelector(".verdict__mark")).toHaveAttribute("width", "36");
    expect(document.querySelector(".verdict__mark")).toHaveAttribute("height", "36");
    rerender(<EvidenceColumn {...base} decision={{ outcome: "OTHER", text: "Raw outcome." }} />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("OTHER");
    expect(screen.getByTestId("verdict-banner")).toHaveAttribute("data-verdict", "none");
  });
  it.each([
    ["empty", "The previous run is not being shown. Run the new prompt to see its evidence."],
    ["nomatch", "The previous run does not match this use case. Run the use case to see its evidence."],
  ])("stale %s hides the verdict and explains the next action", (stale, copy) => {
    render(<EvidenceColumn {...base} decision={{ outcome: "PERMIT", text: "Allowed" }} stale={stale} />);
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(screen.getByTestId("evidence-stale")).toHaveTextContent(copy);
  });
  it("stale default false retains the normal verdict", () => {
    render(<EvidenceColumn {...base} decision={{ outcome: "PERMIT", text: "Allowed" }} />);
    expect(screen.queryByTestId("evidence-stale")).toBeNull();
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("ALLOWED");
  });
  it("Flow passes the hot deciding fields and optional controls", () => {
    render(<EvidenceColumn {...base} defaultView="flow" views={["flow"]} flowControls={false} runKey="one" />);
    expect(screen.queryByTestId("flow-controls")).toBeNull();
    fireEvent.click(screen.getByTestId("frame-1"));
    expect(screen.getByTestId("step-detail")).toBeTruthy();
  });
});

describe("EvidenceColumn step detail facts (kit round 5: shared, no lab slot)", () => {
  const answered = [{ n: 1, from: "agent", to: "gateway", title: "Check request", kind: "gateway-check", verdict: "ok", mock: true, request: { method: "POST", url: "https://gw.example/mcp" }, response: { status: 200 }, decision: { outcome: "PERMIT", by: "authorize policy" } }];
  const props = { ...base, hops: answered, shown: answered };
  it("shows Answered by and Decided by under a view and in Flow's own step detail", () => {
    render(<EvidenceColumn {...props} selected={1} views={["sequence"]} />);
    expect(screen.getByTestId("sdp-fact-answered")).toHaveTextContent("Gateway");
    expect(screen.getByTestId("sdp-fact-decided")).toHaveTextContent("authorize policy");
    cleanup();
    render(<EvidenceColumn {...props} defaultView="flow" views={["flow"]} flowControls={false} runKey="one" />);
    fireEvent.click(screen.getByTestId("frame-1"));
    expect(screen.getByTestId("sdp-fact-answered")).toHaveTextContent("Gateway");
  });
  it("no longer takes a lab slot (stepExtra)", () => {
    const extra = vi.fn(() => <span>lab extra</span>);
    render(<EvidenceColumn {...props} selected={1} views={["sequence"]} stepExtra={extra} />);
    expect(screen.getByTestId("step-detail")).toBeTruthy();
    expect(screen.queryByTestId("sdp-extra")).toBeNull();
    expect(extra).not.toHaveBeenCalled();
  });
});

describe("EvidenceColumn starter card", () => {
  it("names the real identity provider when the lab says the next run is real, and the mock one otherwise", () => {
    render(<EvidenceColumn hops={[]} shown={[]} started={false} real />);
    expect(screen.getByTestId("starter-actor-idp")).toHaveTextContent("Identity provider");
    cleanup();
    render(<EvidenceColumn hops={[]} shown={[]} started={false} />);
    expect(screen.getByTestId("starter-actor-idp")).toHaveTextContent("Mock IdP");
  });
});
