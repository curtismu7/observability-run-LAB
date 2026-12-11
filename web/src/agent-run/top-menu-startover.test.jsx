import "@testing-library/jest-dom/vitest";
import { useRef, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AgentColumn from "./AgentColumn";
import AgentRunLayout from "./AgentRunLayout";
import { AgentPresetContext, AgentResetContext } from "./AgentSlot";
import TopMenu from "../top-menu/TopMenu.jsx";
// Owner 2026-12-08: Top Menu Reset is the one Start over control (criterion 25). Separate from
// the pinned behaviour suites because these contracts change with kit changes and are not meant
// to travel byte-for-byte into labs.
afterEach(cleanup);

const mark = (label, initial) => label ?? initial;
const CFG = () => ({
  agent: { initials: "A", name: "A", actingFor: "you" },
  starter: { title: "Hello", blurb: "Ask anything" },
});

describe("presets during Top Menu Reset", () => {
  test("double-click Reset cancels an animated fill before a pending reset resolves", async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    vi.useFakeTimers();
    try {
      let finish;
      const reset = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
      const sent = vi.fn();
      render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} composer={{ onSubmit: sent }} picker={{
        fillInput: true, groups: [{ label: "Trips", items: [{ id: "trip", text: "Show my trips" }] }],
      }} onStartOver={reset} /></>);
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "trip" } });
      act(() => { vi.advanceTimersByTime(50); });
      expect(screen.getByRole("textbox").value.length).toBeLessThan("Show my trips".length);
      fireEvent.click(screen.getByTestId("reset"));
      fireEvent.click(screen.getByTestId("reset"));
      expect(reset).toHaveBeenCalledOnce();
      act(() => { vi.advanceTimersByTime(3000); });
      expect(sent).not.toHaveBeenCalled();
      await act(async () => { finish(true); });
      expect(screen.getByRole("textbox")).toHaveValue("");
      act(() => { vi.advanceTimersByTime(3000); });
      expect(sent).not.toHaveBeenCalled();
    } finally { window.matchMedia = before; vi.useRealTimers(); }
  });

  test("a preset selected while Reset is pending stays editable and never automatically sends", async () => {
    let finish;
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} });
    const reset = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const sent = vi.fn();
    try {
      render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} composer={{ onSubmit: sent }} picker={{
        fillInput: true, groups: [{ label: "Trips", items: [{ id: "trip", text: "Show my trips" }] }],
      }} onStartOver={reset} /></>);
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "trip" } });
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("Show my trips"));
      fireEvent.click(screen.getByTestId("reset"));
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "trip" } });
      expect(screen.getByTestId("wtt-select")).toBeDisabled();
      await act(async () => { finish(true); });
      expect(screen.getByRole("textbox")).toHaveValue("");
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(sent).not.toHaveBeenCalled();
    } finally { window.matchMedia = before; }
  });

  // A failed Reset's retained-preset lifecycle is covered in ConsoleViews.test.jsx,
  // with the real coordinator rather than a reproduced context/lifecycle harness.

  test("a preset typewriter interruption completes its words, then ordinary empty and replacement edits survive", async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    vi.useFakeTimers();
    try {
      render(<AgentColumn {...CFG()} composer={{ onSubmit: vi.fn() }} picker={{
        fillInput: true, groups: [{ label: "Trips", items: [{ id: "trip", text: "Show my trips" }] }],
      }} />);
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "trip" } });
      await act(async () => { vi.advanceTimersByTime(50); });
      const input = screen.getByRole("textbox");
      expect(input.value.length).toBeLessThan("Show my trips".length);
      await act(async () => { fireEvent.change(input, { target: { value: "Show my trips now" } }); });
      expect(input).toHaveValue("Show my trips");
      await act(async () => { fireEvent.change(input, { target: { value: "" } }); });
      expect(input).toHaveValue("");
      await act(async () => { fireEvent.change(input, { target: { value: "Only this request" } }); });
      expect(input).toHaveValue("Only this request");
    } finally { window.matchMedia = before; vi.useRealTimers(); }
  });
});

describe("Top Menu Reset → Start over (shared bridge)", () => {
  test("a preset chosen as a held Reset completes fills and sends once", async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    let finishReset;
    const denied = vi.fn(async () => false);
    const reset = vi.fn(() => new Promise((resolve) => { finishReset = resolve; }));
    const submitted = vi.fn();
    const preset = { id: 1, text: "Next complete preset" };
    function Controlled() {
      const [value, setValue] = useState("Before reset");
      const [requested, setRequested] = useState(null);
      const [resetPending, setResetPending] = useState(false);
      const [held, setHeld] = useState(true);
      const latest = useRef(value);
      latest.current = value;
      reset.mockImplementation(() => {
        setHeld(false); // the successful lab Reset releases its hold, as the real consumers do
        setValue("");
        return new Promise((resolve) => { finishReset = resolve; });
      });
      return <AgentResetContext.Provider value={() => setResetPending(false)}>
        <AgentPresetContext.Provider value={requested ? {
          ...preset, done: () => setRequested(null), cancel: () => setRequested(null),
        } : null}>
          <TopMenu onReset={() => {}} />
          <AgentRunLayout view="console" agent={<div data-flow="console"><AgentColumn {...CFG()} turns={[]} now={held ? { state: "held", word: "Waiting", text: "Approve the pending request", announce: "" } : null}
            denyHeld={denied} onStartOver={reset} composer={{ kind: "chat", running: resetPending, value, onChange: setValue,
              onSubmit: () => { submitted(latest.current); latest.current = ""; setValue(""); } }} /></div>} />
          <button type="button" onClick={() => setRequested(preset)}>Request next preset</button>
        </AgentPresetContext.Provider>
      </AgentResetContext.Provider>;
    }
    try {
      render(<Controlled />);
      fireEvent.click(screen.getByTestId("reset"));
      await screen.findByText(/held call could not be denied/i);
      // The failed denial leaves its unresolved approval authoritative: Send stays blocked.
      expect(screen.getByTestId("composer-send")).toHaveAttribute("aria-disabled", "true");
      expect(submitted).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("reset"));
      await waitFor(() => expect(reset).toHaveBeenCalledOnce());
      // Start the visible fill under fake timers; swapping timer implementations after it
      // begins would abandon the typewriter's already scheduled callbacks.
      vi.useFakeTimers();
      fireEvent.click(screen.getByRole("button", { name: "Request next preset" }));
      expect(submitted).not.toHaveBeenCalled();
      await act(async () => { finishReset(true); });
      // The visible 600 ms fill is a timer contract, not a waitFor timeout. Flush the
      // fill, then its newly scheduled Send timer; no fake-timer waitFor is involved.
      await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      expect(submitted).toHaveBeenCalledExactlyOnceWith(preset.text);
      expect(denied).toHaveBeenCalledOnce();
      expect(reset).toHaveBeenCalledOnce();
    } finally { window.matchMedia = before; vi.useRealTimers(); }
  });

  test("editing a filled preset during Reset preserves the edit and cancels its retained Send", async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} });
    let finishReset;
    const submitted = vi.fn();
    const preset = { id: 1, text: "The original preset" };
    function Controlled() {
      const [value, setValue] = useState("Before reset");
      const [requested, setRequested] = useState(null);
      return <AgentPresetContext.Provider value={requested ? {
        ...preset, done: () => setRequested(null), cancel: () => setRequested(null),
      } : null}>
        <TopMenu onReset={() => {}} />
        <AgentRunLayout view="console" agent={<div data-flow="console"><AgentColumn {...CFG()} turns={[]}
          onStartOver={() => new Promise((resolve) => { finishReset = resolve; })}
          composer={{ kind: "chat", value, onChange: setValue, onSubmit: () => submitted(value) }} /></div>} />
        <button type="button" onClick={() => setRequested(preset)}>Request next preset</button>
      </AgentPresetContext.Provider>;
    }
    try {
      render(<Controlled />);
      fireEvent.click(screen.getByTestId("reset"));
      fireEvent.click(screen.getByRole("button", { name: "Request next preset" }));
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(preset.text));
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "My edited request" } });
      await act(async () => { finishReset(true); });
      expect(screen.getByRole("textbox")).toHaveValue("My edited request");
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(screen.getByRole("textbox")).toHaveValue("My edited request");
      expect(submitted).not.toHaveBeenCalled();
    } finally { window.matchMedia = before; }
  });

  test("a direct-context preset chosen during a failed Reset keeps its words without sending", async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} });
    let finishReset;
    const submitted = vi.fn();
    const preset = { id: 1, text: "Keep these words without a run" };
    function Controlled() {
      const [value, setValue] = useState("Before reset");
      const [requested, setRequested] = useState(null);
      return <AgentPresetContext.Provider value={requested ? {
        ...preset, done: () => setRequested(null), cancel: () => setRequested(null),
      } : null}>
        <TopMenu onReset={() => {}} />
        <AgentRunLayout view="console" agent={<div data-flow="console"><AgentColumn {...CFG()} turns={[]}
          onStartOver={() => new Promise((resolve) => { finishReset = resolve; })}
          composer={{ kind: "chat", value, onChange: setValue, onSubmit: () => submitted(value) }} /></div>} />
        <button type="button" onClick={() => setRequested(preset)}>Request next preset</button>
      </AgentPresetContext.Provider>;
    }
    try {
      render(<Controlled />);
      fireEvent.click(screen.getByTestId("reset"));
      fireEvent.click(screen.getByRole("button", { name: "Request next preset" }));
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue(preset.text));
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(submitted).not.toHaveBeenCalled();
      await act(async () => { finishReset(false); });
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(submitted).not.toHaveBeenCalled();
      expect(screen.getByRole("textbox")).toHaveValue(preset.text);
    } finally { window.matchMedia = before; }
  });

  test("a pending successful Start over clears only the prompt it accepted, never newer typing", async () => {
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const f = vi.fn(() => pending);
    render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[{ id: 1, you: "Before", text: "done", steps: [] }]}
      composer={{ onSubmit: () => {} }} onStartOver={f} /></>);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Before reset" } });
    fireEvent.click(screen.getByTestId("reset"));
    expect(f).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { value: "keep this new work" } });
    await act(async () => { finish(true); await pending; });
    expect(input).toHaveValue("keep this new work");
  });

  test("a rejected held-call denial still permits only one in-flight Start over", async () => {
    let reject;
    const denied = new Promise((resolve) => { reject = resolve; });
    const reset = vi.fn();
    render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} now={{ state: "held" }} denyHeld={() => denied}
      composer={{ onSubmit: () => {} }} onStartOver={reset} /></>);
    const start = screen.getByTestId("reset");
    fireEvent.click(start);
    fireEvent.click(start);
    await act(async () => { reject(false); await denied; });
    expect(reset).toHaveBeenCalledTimes(0);
    await act(async () => { fireEvent.click(start); });
    expect(reset).toHaveBeenCalledTimes(1); // the explicitly acknowledged failed deny is the only retry
    expect(reset).toHaveBeenCalledWith(expect.objectContaining({ generation: 1 })); // a denied attempt never consumes a generation
    await act(async () => {});
  });

  test("wired onStartOver runs once per reset with a bumped generation, and announces Started over", () => {
    const f = vi.fn();
    const { container } = render(<AgentColumn {...CFG()} turns={[{ id: 1, you: "Run the flow", text: "done", steps: [] }]} composer={{ kind: "chat", onSubmit: () => {} }} onStartOver={f} />);
    act(() => { window.dispatchEvent(new CustomEvent("lab:top-menu-reset")); });
    expect(f).toHaveBeenCalledOnce();
    expect(f.mock.calls[0][0].generation).toBe(1);
    expect(container.textContent).toContain("Started over");
    cleanup();
  });

  test.each(["reset", "sheet"])("the %s surface clears an ordinary draft and announces before the first turn", (surface) => {
    const f = vi.fn();
    const { container } = render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[]} composer={{ kind: "chat", onSubmit: () => {} }} onStartOver={f} /></>);
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "An unfinished draft" } });
    if (surface === "sheet") fireEvent.click(screen.getByTestId("menu-button"));
    fireEvent.click(screen.getByTestId(surface === "reset" ? "reset" : "sheet-reset"));
    expect(f).toHaveBeenCalledOnce();
    expect(f.mock.calls[0][0].generation).toBe(1);
    expect(screen.getByTestId("composer-input")).toHaveValue("");
    expect(container.textContent).toContain("Started over");
  });

  test.each([
    ["synchronous", () => false],
    ["asynchronous", () => Promise.resolve(false)],
  ])("a failed %s lab reset preserves the draft and does not announce success", async (_kind, reset) => {
    const f = vi.fn(reset);
    const { container } = render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[]} composer={{ kind: "chat", onSubmit: () => {} }} onStartOver={f} /></>);
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "Keep this unfinished draft" } });
    fireEvent.click(screen.getByTestId("reset"));
    expect(f).toHaveBeenCalledOnce();
    await act(async () => {});
    expect(input).toHaveValue("Keep this unfinished draft");
    expect(container.textContent).not.toContain("Started over");
  });

  test.each(["history", "suggestion"])("a successful reset preserves %s work selected while it is pending", async (edit) => {
    let finish;
    const f = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[]} composer={{ kind: "chat", onSubmit: () => {}, history: ["Earlier history"], suggestions: { items: [{ id: "one", text: "New suggestion" }] } }} onStartOver={f} /></>);
    const input = screen.getByTestId("composer-input");
    fireEvent.click(screen.getByTestId("reset"));
    if (edit === "history") fireEvent.keyDown(input, { key: "ArrowUp" });
    else fireEvent.change(screen.getByTestId("prompt-suggestions"), { target: { value: "one" } });
    expect(input).toHaveValue(edit === "history" ? "Earlier history" : "New suggestion");
    await act(async () => { finish(true); });
    expect(input).toHaveValue(edit === "history" ? "Earlier history" : "New suggestion");
  });

  test("a picker selected while Reset awaits denial never auto-sends once reset completes", async () => {
    let answerDeny;
    let finishReset;
    const deny = vi.fn(() => new Promise((resolve) => { answerDeny = resolve; }));
    const f = vi.fn(() => new Promise((resolve) => { finishReset = resolve; }));
    const submit = vi.fn();
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} });
    try {
      render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[]} now={{ state: "held", word: "Waiting", text: "Approve the pending request", announce: "" }} denyHeld={deny} onStartOver={f} picker={{ label: "Preset", groups: [{ label: "Preset", items: [{ id: "one", text: "Picker while reset is pending" }] }] }} composer={{ kind: "chat", onSubmit: submit }} /></>);
      fireEvent.click(screen.getByTestId("reset"));
      await act(async () => {});
      expect(screen.getByTestId("wtt-select")).toBeDisabled();
      fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: "one" } });
      expect(screen.getByTestId("composer-input")).toHaveValue("");
      await act(async () => { answerDeny(true); });
      expect(f).toHaveBeenCalledOnce();
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(submit).not.toHaveBeenCalled();
      expect(screen.getByTestId("composer-input")).toHaveValue("");
      await act(async () => { finishReset(true); });
      await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
      expect(submit).not.toHaveBeenCalled();
    } finally { window.matchMedia = before; }
  });

  test("an asynchronous reset failure cannot clear a draft typed while it was pending", async () => {
    let finish;
    const f = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { container } = render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[]} composer={{ kind: "chat", onSubmit: () => {} }} onStartOver={f} /></>);
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "Original draft" } });
    fireEvent.click(screen.getByTestId("reset"));
    fireEvent.change(input, { target: { value: "New work typed while reset is pending" } });
    await act(async () => { finish(false); });
    expect(input).toHaveValue("New work typed while reset is pending");
    expect(container.textContent).not.toContain("Started over");
  });

  test("an awaited successful reset clears the draft only after the lab succeeds", async () => {
    let finish;
    const f = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const { container } = render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[]} composer={{ kind: "chat", onSubmit: () => {} }} onStartOver={f} /></>);
    const input = screen.getByTestId("composer-input");
    fireEvent.change(input, { target: { value: "Clear when reset succeeds" } });
    fireEvent.click(screen.getByTestId("reset"));
    expect(input).toHaveValue("Clear when reset succeeds");
    await act(async () => { finish(true); });
    expect(input).toHaveValue("");
    expect(container.textContent).toContain("Started over");
  });

  test("no Start over button in the agent column; the bridge is a no-loop for unwired labs", () => {
    const onSubmit = vi.fn();
    const { container } = render(<AgentColumn {...CFG()} turns={[{ id: 1, you: "Run the flow", text: "done", steps: [] }]} composer={{ kind: "chat", onSubmit }} />);
    expect(screen.queryByTestId("start-over")).toBeNull();
    expect(container.textContent).not.toContain("Started over");
  });
});
