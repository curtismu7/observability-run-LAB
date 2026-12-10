// The agent's steps inside its reply (owner 2026-12-02; spec docs/specs/2026-12-02-turn-steps.md). Each case failed on main before the change.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import AgentColumn from "./AgentColumn";
import TurnSteps from "./TurnSteps";
import { stepsKey } from "./agentPlacement";

// "Show each step" starts off everywhere since kit round 6 (criterion 29.7); these cases are about the list when it is on.
beforeEach(() => { localStorage.setItem(stepsKey(), "true"); });
afterEach(() => { cleanup(); localStorage.clear(); });
const agent = { initials: "AI", name: "Refunds agent", actingFor: "Jordan" };
const hops = [
  { n: 1, from: "agent", to: "gateway", kind: "tool-call", title: "Call the tool", verdict: "ok", request: { method: "POST", url: "https://gw.example/mcp/tool" } },
  { n: 2, from: "gateway", to: "authorize", kind: "policy-check", title: "Ask policy", verdict: "ok" },
  { n: 3, from: "authorize", to: "hitl", kind: "tool-held", title: "Hold", verdict: "held" },
];
const turn = (extra) => ({ id: 1, you: "Refund $300", ...extra });

describe("the agent's steps inside its reply", () => {
  test("S1 a turn with steps lists one item per hop inside the agent's reply", () => {
    render(<AgentColumn agent={agent} turns={[turn({ who: "Agent", text: "This one needs your OK.", outcome: "HOLD", steps: hops })]} />);
    const list = screen.getByTestId("turn-steps");
    expect(list.closest(".turn__agent")).toBeTruthy();
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByTestId("turn-step-3")).toBeTruthy();
  });
  test("S2 each item shows its number, title and who talked to whom", () => {
    render(<TurnSteps steps={hops} />);
    const one = screen.getByTestId("turn-step-1");
    expect(one).toHaveTextContent("1");
    expect(one).toHaveTextContent("Call the tool");
    expect(one).toHaveTextContent("Agent to Gateway");
    expect(screen.getByTestId("turn-step-3")).toHaveTextContent("Authorize to Human approval");
  });
  test("S3 the recorded call is shown in compact form; a hop with no call shows none", () => {
    render(<TurnSteps steps={hops} />);
    expect(screen.getByTestId("turn-step-1")).toHaveTextContent("POST /mcp/tool");
    expect(within(screen.getByTestId("turn-step-2")).queryByTestId("turn-step-call")).toBeNull();
  });
  test("S4 the verdict is a word, never colour alone", () => {
    render(<TurnSteps steps={hops} />);
    expect(screen.getByTestId("turn-step-1")).toHaveTextContent("done");
    expect(screen.getByTestId("turn-step-3")).toHaveTextContent("held");
  });
  test("S5 the list shows while the agent works, and stays after the answer", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[turn({ working: true, steps: hops.slice(0, 1) })]} />);
    expect(within(screen.getByTestId("turn-steps")).getAllByRole("listitem")).toHaveLength(1);
    rerender(<AgentColumn agent={agent} turns={[turn({ working: true, steps: hops.slice(0, 2) })]} />);
    expect(within(screen.getByTestId("turn-steps")).getAllByRole("listitem")).toHaveLength(2);
    rerender(<AgentColumn agent={agent} turns={[turn({ who: "Agent", text: "Done.", outcome: "PERMIT", steps: hops })]} />);
    expect(within(screen.getByTestId("turn-steps")).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByTestId("turn-answer-text")).toHaveTextContent("Done.");
  });
  test("S6 no steps, or an empty list: no list, the turn looks as before", () => {
    const { rerender } = render(<AgentColumn agent={agent} turns={[turn({ who: "Agent", text: "Hi." })]} />);
    expect(screen.queryByTestId("turn-steps")).toBeNull();
    rerender(<AgentColumn agent={agent} turns={[turn({ who: "Agent", text: "Hi.", steps: [] })]} />);
    expect(screen.queryByTestId("turn-steps")).toBeNull();
  });
  test("S7 a secret in a recorded call stays hidden", () => {
    render(<TurnSteps steps={[{ n: 1, from: "agent", to: "idp", title: "Token", request: { method: "POST", url: "https://id.example/token?client_secret=sk-REAL-9" } }]} />);
    expect(screen.getByTestId("turn-steps").textContent).not.toContain("sk-REAL-9");
  });
  test("S8 unknown actors, a note hop and a hop with no title still read", () => {
    render(<TurnSteps steps={[{ n: 1, from: "policy", to: "policy", kind: "policy-note", verdict: "obligation" }, { n: 2, from: "x-svc", to: "agent", title: "Answer", verdict: "weird" }]} />);
    expect(screen.getByTestId("turn-step-1")).toHaveTextContent("policy-note");
    expect(screen.getByTestId("turn-step-1")).not.toHaveTextContent("policy to policy");
    expect(screen.getByTestId("turn-step-1")).toHaveTextContent("needs approval");
    expect(screen.getByTestId("turn-step-2")).toHaveTextContent("x-svc to Agent");
    expect(screen.getByTestId("turn-step-2")).toHaveTextContent("weird");
  });
  test("S9 a request recorded as text shows one line in a step: the method and path, never the headers or body", () => {
    render(<TurnSteps steps={[
      { n: 1, from: "agent", to: "authorize", title: "tools/call", request: { text: "POST https://gateway.example/mcp/tool\nAuthorization: <hidden>\ntraceparent: 00-abc\n{\"jsonrpc\":\"2.0\"}" } },
      { n: 2, from: "authorize", to: "authorize", title: "tools/call", request: { text: "evaluateAmountPolicy(amount: 120,\ndeclaredStepUp: null)" } },
    ]} />);
    expect(within(screen.getByTestId("turn-step-1")).getByTestId("turn-step-call").textContent).toBe("POST /mcp/tool");
    expect(within(screen.getByTestId("turn-step-2")).getByTestId("turn-step-call").textContent).toBe("evaluateAmountPolicy(amount: 120, declaredStepUp: null)");
  });
  // Review of #872: compact is one line for every compact call line (sequence, reel, tool line), not only in a step.
  test("S10 a multi-line text request with no request line is one line with its whitespace collapsed, cut at 120 characters", () => {
    const body = `{\n  "jsonrpc": "2.0",\n  "method": "tools/call",\n  "params": { "note": "${"x".repeat(200)}" }\n}`;
    render(<TurnSteps steps={[{ n: 1, from: "agent", to: "gateway", title: "Call the tool", request: { text: body } }]} />);
    const line = within(screen.getByTestId("turn-step-1")).getByTestId("turn-step-call").textContent;
    expect(line.startsWith('{ "jsonrpc": "2.0", "method": "tools/call",')).toBe(true);
    expect(line).not.toContain("\n");
    expect(line.length).toBe(120);
    expect(line.endsWith("…")).toBe(true);
  });
  test("S11 an answer hop reads as the answer to its call, not as a second call", () => {
    render(<TurnSteps steps={[
      { n: 1, from: "agent", to: "gateway", title: "Call the tool", verdict: "ok", request: { method: "POST", url: "https://gw.example/mcp/tool" } },
      { n: 2, from: "gateway", to: "agent", title: "Tool answers", verdict: "ok", answers: 1, response: { status: 200 } },
    ]} />);
    const two = within(screen.getByTestId("turn-step-2")).getByTestId("turn-step-call").textContent;
    expect(two).toBe("Answer to step 1 · 200");
    expect(two).not.toContain("POST");
  });
  test("S12 a step with no verdict yet shows no verdict word (never \"done\")", () => {
    render(<TurnSteps steps={[{ n: 1, from: "agent", to: "gateway", title: "Call the tool" }]} />);
    expect(screen.getByTestId("turn-step-1")).not.toHaveTextContent("done");
  });
  test("S13 a hidden secret in a compact path reads <hidden>, not %3Chidden%3E", () => {
    render(<TurnSteps steps={[{ n: 1, from: "agent", to: "idp", title: "Token", request: { method: "GET", url: "https://id.example/token?client_secret=sk-REAL-9" } },
      { n: 2, from: "agent", to: "idp", title: "Token", request: { text: "GET https://id.example/token?client_secret=sk-REAL-9" } }]} />);
    for (const n of [1, 2]) {
      const line = within(screen.getByTestId(`turn-step-${n}`)).getByTestId("turn-step-call").textContent;
      expect(line).toBe("GET /token?client_secret=<hidden>");
    }
  });
  // Seen in hitl-mfa-lab-LAB after #874: an annotated request line and trace headers spilled into the one-line call.
  test("S15 compact text drops transport headers (traceparent...) and reads an annotated request line as method and path", () => {
    render(<TurnSteps steps={[
      { n: 1, from: "hitl", to: "authorize", title: "The approver approves", request: { text: "POST /consent/respond (mock)\ndecision: approved\ntraceparent: 00-74bf992c1704c427414c203ffdea977c-5e2b2a87c38442c3-01" } },
      { n: 2, from: "authorize", to: "mcp", title: "Retry: the refund runs", request: { text: "retry with receipt hitl-receipt-0001\ntraceparent: 00-74bf992c1704c427414c203ffdea977c-1feac900d1f06eda-01" } },
      { n: 3, from: "authorize", to: "authorize", title: "Ask the policy", request: { text: "evaluateAmountPolicy(amount: 300, declaredStepUp: null)\ntraceparent: 00-aa-bb-01\ncontent-type: application/json" } },
    ]} />);
    const line = (n) => within(screen.getByTestId(`turn-step-${n}`)).getByTestId("turn-step-call").textContent;
    expect(line(1)).toBe("POST /consent/respond");
    expect(line(2)).toBe("retry with receipt hitl-receipt-0001");
    expect(line(3)).toBe("evaluateAmountPolicy(amount: 300, declaredStepUp: null)");
  });
  test("S14 the step list is not itself announced step by step (the turn list is the live region)", () => {
    render(<AgentColumn agent={agent} turns={[turn({ working: true, steps: hops })]} />);
    expect(screen.getByTestId("turn-steps")).toHaveAttribute("aria-live", "off");
  });
});

describe("a real hop never reads as mock in the reply's step list", () => {
  const idpHop = (source) => [{ n: 1, from: "bff", to: "idp", kind: "token-exchange", title: "Exchange", verdict: "ok", source }];
  test("real and mock hops are named by their source", () => {
    render(<TurnSteps steps={idpHop("real")} />);
    expect(screen.getByTestId("turn-step-1")).toHaveTextContent("BFF to Identity provider");
    cleanup();
    render(<TurnSteps steps={idpHop("mock")} />);
    expect(screen.getByTestId("turn-step-1")).toHaveTextContent("BFF to Mock IdP");
  });
});

describe("a skipped step is named by its run", () => {
  const run = (source) => [{ n: 1, from: "browser", to: "idp", title: "Sign-in", verdict: "ok", source }, { n: 2, from: "bff", to: "idp", title: "Exchange", verdict: "skip", source: "not-run" }];
  test("in a real run it does not read as mock; in a mock run it still does", () => {
    render(<TurnSteps steps={run("real")} />);
    expect(screen.getByTestId("turn-step-2")).toHaveTextContent("BFF to Identity provider");
    cleanup();
    render(<TurnSteps steps={run("mock")} />);
    expect(screen.getByTestId("turn-step-2")).toHaveTextContent("BFF to Mock IdP");
  });
});
