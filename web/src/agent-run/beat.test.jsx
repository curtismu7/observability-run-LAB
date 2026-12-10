import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import Beat from "./Beat";
import AgentColumn from "./AgentColumn";
import fs from "node:fs";

const css = fs.readFileSync("src/agent-run/agent-run.css", "utf8");

const agent = { initials: "AI", name: "Test agent" };
const composer = { kind: "chat", onSubmit() {} };
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

afterEach(cleanup);

describe("Beat content and expiry", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T12:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  test("keeps one card DOM node through phase changes and shows the five approval steps", () => {
    const { rerender } = render(<Beat title="Approve the request" phase="pending" currentStep={2} receipt={<p>Receipt one</p>} misuse={<button>Replay</button>}><p>Nothing moved yet.</p></Beat>);
    const card = screen.getByTestId("beat");
    expect(card).toHaveClass("beat");
    expect(within(card).getByRole("list", { name: "Approval progress" }).textContent).toBe("RequestPolicyHumanReceiptExecuted");
    expect(within(card).getByText("Human")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Receipt one")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replay" })).toBeInTheDocument();
    rerender(<Beat title="Approved receipt" phase="granted" currentStep={3} receipt={<p>Receipt one</p>} misuse={<button>Replay</button>}><p>Nothing moved yet.</p></Beat>);
    expect(screen.getByTestId("beat")).toBe(card);
    expect(screen.getByTestId("beat-announce")).toHaveTextContent("granted: Approved receipt");
    expect(within(card).getByText("Receipt")).toHaveAttribute("aria-current", "step");
  });

  test("takes supplied steps and a current step, including zero", () => {
    render(<Beat title="Custom approval" steps={["Identity", "Approval"]} currentStep={0} phase="pending" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Identity")).toHaveAttribute("aria-current", "step");
  });

  test("counts down without a live region on the amount, then says Lapsed", () => {
    render(<Beat title="Receipt" expiresAt={Date.now() + 5000} currentStep={3} />);
    const count = screen.getByTestId("beat-countdown");
    expect(count).toHaveTextContent("0:05");
    expect(count).not.toHaveAttribute("aria-live");
    expect(count).not.toHaveAttribute("role");
    act(() => vi.advanceTimersByTime(5100));
    expect(screen.queryByTestId("beat-countdown")).toBeNull();
    expect(screen.getByText("Lapsed")).toHaveClass("chip");
    expect(screen.getByText("Lapsed")).toHaveAttribute("data-tone", "wait");
  });

  test("expire failure stays pending with Try again; only a resolved expire call lapses", async () => {
    const expire = vi.fn().mockRejectedValueOnce(new Error("The server did not answer.")).mockResolvedValueOnce(undefined);
    render(<Beat title="CIBA approval" expiresAt={Date.now() + 60000} onExpire={expire} />);
    const button = screen.getByRole("button", { name: "Let it expire" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    await act(async () => {});
    expect(screen.getByTestId("beat-error")).toHaveTextContent("The server did not answer. Try again.");
    expect(screen.queryByText("Lapsed")).toBeNull();
    expect(button).not.toHaveAttribute("aria-disabled");
    fireEvent.click(button);
    await act(async () => {});
    expect(screen.getByText("Lapsed")).toBeInTheDocument();
    expect(screen.getByTestId("beat-announce")).toHaveTextContent("Lapsed. The approval is no longer open.");
    expect(expire).toHaveBeenCalledTimes(2);
  });

  test("natural expiry without a server call needs no handler", () => {
    render(<Beat title="Receipt" expiresAt={Date.now() + 1000} />);
    act(() => vi.advanceTimersByTime(1100));
    expect(screen.getByText("Lapsed")).toBeInTheDocument();
    expect(screen.getByTestId("beat-announce")).toHaveTextContent("Lapsed. The approval is no longer open.");
  });
});

describe("Beat promise actions", () => {
  test.each([
    ["onApprove", "Approve"],
    ["onDeny", "Deny"],
    ["onRespond", "Respond"],
  ])("%s rejection never claims success and its buttons can be tried again", async (handler, label) => {
    const call = vi.fn().mockRejectedValueOnce(new Error("Service unavailable")).mockResolvedValueOnce(undefined);
    const props = { [handler]: call, onDeny: handler === "onDeny" ? call : vi.fn() };
    render(<Beat title="Approval required" {...props} />);
    const action = screen.getByRole("button", { name: label });
    fireEvent.click(action);
    await act(async () => {});
    expect(screen.getByTestId("beat-error")).toHaveTextContent("Service unavailable Try again.");
    expect(screen.getByTestId("beat-error").firstElementChild).toHaveClass("notice__body");
    expect(screen.getByTestId("beat")).toHaveTextContent("Approval required");
    expect(screen.getByTestId("beat-announce")).toHaveTextContent("failed");
    fireEvent.click(action);
    await act(async () => {});
    expect(call).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("beat-error")).toBeNull();
  });

  test("a double click sends one call and locks every supplied action while pending", async () => {
    const pending = deferred();
    const approve = vi.fn(() => pending.promise);
    const deny = vi.fn();
    const expire = vi.fn();
    render(<Beat title="Approval required" onApprove={approve} onDeny={deny} onExpire={expire} />);
    const approveButton = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approveButton);
    fireEvent.click(approveButton);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(approveButton).toHaveAttribute("aria-disabled", "true");
    for (const label of ["Deny", "Let it expire"]) {
      const button = screen.getByRole("button", { name: label });
      expect(button).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button);
    }
    expect(deny).not.toHaveBeenCalled();
    expect(expire).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(approveButton).not.toHaveAttribute("aria-disabled");
  });

  test("a malformed response thrown by the transport shows its reason and Try again", async () => {
    const respond = vi.fn().mockRejectedValue(new Error("Unexpected gate answer"));
    render(<Beat title="Approval required" onRespond={respond} />);
    fireEvent.click(screen.getByRole("button", { name: "Respond" }));
    await act(async () => {});
    expect(screen.getByTestId("beat-error")).toHaveTextContent("Unexpected gate answer Try again.");
    expect(screen.getByRole("button", { name: "Respond" })).not.toHaveAttribute("aria-disabled");
  });

  test("without a deny call there is no deny action and no invented request", () => {
    const approve = vi.fn();
    render(<Beat title="Device challenge" onRespond={approve} />);
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    expect(screen.queryByTestId("beat-deny")).toBeNull();
    expect(approve).not.toHaveBeenCalled();
  });

  test("a rejected or false deny response leaves the prompt open", async () => {
    const deny = vi.fn().mockResolvedValue(false);
    const approve = vi.fn();
    render(<Beat title="Approval required" onApprove={approve} onDeny={deny} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    await act(async () => {});
    expect(screen.getByTestId("beat-error")).toHaveTextContent("The server did not accept the response. Try again.");
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(approve).not.toHaveBeenCalled();
  });

  test("after answering, a failed poll is retried without answering again", async () => {
    const answer = vi.fn().mockResolvedValue(undefined);
    const poll = vi.fn().mockRejectedValueOnce(new Error("Poll failed")).mockResolvedValueOnce(undefined);
    render(<Beat title="Push approval" onApprove={answer} onPoll={poll} />);
    const approve = screen.getByRole("button", { name: "Approve" });
    fireEvent.click(approve);
    await act(async () => {});
    expect(answer).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("beat-error")).toHaveTextContent("Poll failed Try again.");
    fireEvent.click(approve);
    await act(async () => {});
    expect(answer).toHaveBeenCalledTimes(1);
    expect(poll).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("beat-error")).toBeNull();
  });

  test("a previous generation cannot publish an error or clear the newer call's busy lock", async () => {
    const oldCall = deferred();
    const newCall = deferred();
    const answer = vi.fn().mockImplementationOnce(() => oldCall.promise).mockImplementationOnce(() => newCall.promise);
    const { rerender } = render(<Beat title="Approval required" generation="old" onApprove={answer} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    rerender(<Beat title="Approval required" generation="new" onApprove={answer} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(answer).toHaveBeenCalledTimes(2);
    await act(async () => oldCall.reject(new Error("Old request failed")));
    expect(screen.queryByTestId("beat-error")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toHaveAttribute("aria-disabled", "true");
    await act(async () => newCall.resolve());
    expect(screen.getByRole("button", { name: "Approve" })).not.toHaveAttribute("aria-disabled");
  });

  test("a stale answer or expire resolving during a new generation neither polls nor lapses the receipt", async () => {
    const answer = deferred();
    const poll = vi.fn();
    const { rerender } = render(<Beat title="Approval required" generation="old" onApprove={() => answer.promise} onPoll={poll} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    rerender(<Beat title="Approval required" generation="new" onApprove={() => answer.promise} onPoll={poll} />);
    await act(async () => answer.resolve());
    expect(poll).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve" })).not.toHaveAttribute("aria-disabled");

    cleanup();
    const expire = deferred();
    const expiry = render(<Beat title="Approval required" generation="old" onExpire={() => expire.promise} />);
    fireEvent.click(screen.getByRole("button", { name: "Let it expire" }));
    expiry.rerender(<Beat title="Approval required" generation="new" onExpire={() => expire.promise} />);
    await act(async () => expire.resolve());
    expect(screen.queryByText("Lapsed")).toBeNull();
    expect(screen.getByRole("button", { name: "Let it expire" })).not.toHaveAttribute("aria-disabled");
  });

  test("actions and receipt/misuse slots remain lab-owned", () => {
    render(<Beat title="Receipt" actions={<button>Use custom action</button>} receipt={<p>Bound to one call</p>} misuse={<button>Try misuse</button>} onApprove={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Use custom action" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try misuse" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});

describe("Beat accessibility and containment", () => {
  test("errors are visible and the lazy-card error boundary does not blank its surroundings", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    function BrokenChild() { throw new Error("chunk failed"); }
    render(<><p>Page survives</p><Beat title="Approval required"><BrokenChild /></Beat></>);
    expect(screen.getByText("Page survives")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("approval card could not be drawn");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    spy.mockRestore();
  });

  test("lab code children can submit with Enter", async () => {
    const respond = vi.fn().mockResolvedValue(undefined);
    render(<Beat title="Enter the device code"><form onSubmit={(e) => { e.preventDefault(); respond("123123"); }}><input aria-label="Device code" /><button type="submit">Verify code</button></form></Beat>);
    fireEvent.keyDown(screen.getByLabelText("Device code"), { key: "Enter" });
    fireEvent.submit(screen.getByLabelText("Device code").closest("form"));
    await act(async () => {});
    expect(respond).toHaveBeenCalledWith("123123");
  });
});

describe("AgentColumn Beat dock and focus", () => {
  test("the approval action is primary, deny is danger, and the card carries a visible keyboard focus", () => {
    render(<Beat title="Approval required" onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Approve" })).toHaveClass("primary");
    expect(screen.getByRole("button", { name: "Deny" })).toHaveClass("danger");
    expect(css).toContain(".beat:focus-visible { outline-offset: 2px; }");
  });

  test("the desktop transcript is the only scroller and the narrow dock stays visible", () => {
    const desktop = css.slice(css.indexOf("@media (min-width: 900px)"), css.indexOf(".wtt__picker"));
    expect(desktop).toContain(".agentcol { position: sticky; top: var(--s-4); max-height: calc(100dvh - 2 * var(--s-4)); }");
    expect(desktop).toContain(".agentcol__scroll { flex: 1 1 auto; overflow-y: auto; }");
    expect(css).toContain("@media (max-width: 899px) { .agentcol { max-height: none; } .evcol { order: -1; } }");
    expect(css).toContain(".beat { min-width: 0; overflow-wrap: anywhere; }");
  });


  test("the Beat sits above Now and Send is unavailable until it closes", () => {
    const send = vi.fn();
    const { rerender } = render(<AgentColumn agent={agent} now={{ state: "held", word: "Waiting", text: "Approve first.", announce: "Waiting" }} beat={<Beat title="Approval required" onApprove={vi.fn()} />} composer={{ kind: "chat", onSubmit: send }} turns={[{ id: 1, you: "hello", text: "Last reply stays visible" }]} />);
    const dock = document.querySelector(".agentcol__dock");
    const beat = screen.getByTestId("beat");
    const now = screen.getByTestId("now-line");
    expect(dock.contains(beat)).toBe(true);
    expect(now).toHaveClass("now");
    expect(beat.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Last reply stays visible")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "another request" } });
    expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
    expect(document.getElementById(screen.getByTestId("composer-send").getAttribute("aria-describedby"))).toHaveTextContent("Respond to the approval request first.");
    fireEvent.click(screen.getByTestId("composer-send"));
    expect(send).not.toHaveBeenCalled();
    rerender(<AgentColumn agent={agent} now={{ state: "done", word: "Done", text: "Approved.", announce: "Done" }} composer={{ kind: "chat", onSubmit: send }} turns={[{ id: 1, you: "hello", text: "Last reply stays visible" }]} />);
    expect(screen.getByTestId("composer-send")).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("composer-input")).toHaveFocus();
  });

  test("Run is also held while an approval is open", () => {
    const run = vi.fn();
    const { rerender } = render(<AgentColumn agent={agent} beat={<Beat title="Approval required" onApprove={vi.fn()} />} composer={{ kind: "run", onSubmit: run }} />);
    expect(screen.getByTestId("composer-run")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByTestId("composer-run"));
    expect(run).not.toHaveBeenCalled();
    rerender(<AgentColumn agent={agent} composer={{ kind: "run", onSubmit: run }} />);
    fireEvent.click(screen.getByTestId("composer-run"));
    expect(run).toHaveBeenCalledTimes(1);
  });

  test("focus enters once and does not jump again on phase countdown or parent updates", () => {
    const { rerender } = render(<AgentColumn agent={agent} composer={composer} />);
    screen.getByTestId("composer-input").focus();
    rerender(<AgentColumn agent={agent} composer={composer} beat={<Beat title="Approval required" phase="pending" onApprove={vi.fn()} />} />);
    const card = screen.getByTestId("beat");
    expect(card).toHaveFocus();
    const action = screen.getByRole("button", { name: "Approve" });
    action.focus();
    fireEvent.click(action);
    expect(action).toHaveFocus();
    rerender(<AgentColumn agent={agent} composer={composer} beat={<Beat title="Approved" phase="granted" onApprove={vi.fn()} />} />);
    expect(screen.getByTestId("beat")).toBe(card);
    expect(screen.getByRole("button", { name: "Approve" })).toHaveFocus();
  });

  test("a prompt picker or chip cannot run while the approval is open", () => {
    const pick = vi.fn();
    const chips = { items: [{ id: "refund", text: "Refund", onPick: pick }] };
    const picker = { heading: "Choose", label: "Run", groups: [{ label: "Mock runs", items: [{ id: "refund", text: "Refund", onPick: pick }] }] };
    const { rerender } = render(<AgentColumn agent={agent} chips={chips} picker={picker} composer={composer} />);
    rerender(<AgentColumn agent={agent} chips={chips} picker={picker} composer={composer} beat={<Beat title="Approval required" onApprove={vi.fn()} />} />);
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refund" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Refund" }));
    expect(pick).not.toHaveBeenCalled();
  });
});
