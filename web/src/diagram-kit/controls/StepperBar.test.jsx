import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import StepperBar from "./StepperBar.jsx";
import { SPEEDS } from "./stepper.js";
import { useRunStepper } from "./useRunStepper.js";

afterEach(cleanup);
const initialState = {
  total: 3, step: -1, started: false, playing: false, atStop: false,
  speed: "1", counter: "Step 0 of 3, not started",
  toggle: vi.fn(), prev: vi.fn(), next: vi.fn(), reset: vi.fn(), setSpeed: vi.fn(),
};
const mount = (state = {}, extra = {}) => render(<StepperBar stepper={{ ...initialState, ...state }} {...extra} />);
const buttons = () => ["step-toggle", "step-prev", "step-next", "step-reset"].map((id) => screen.getByTestId(id));

describe("StepperBar", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test("is a labelled toolbar with the Simulate, Pause, Resume and Replay states", () => {
    const { rerender } = render(<StepperBar stepper={{ ...initialState }} />);
    expect(screen.getByRole("toolbar", { name: "Walkthrough controls" })).toBeInTheDocument();
    const toggle = () => screen.getByTestId("step-toggle");
    expect(toggle()).toHaveAccessibleName("Simulate");
    rerender(<StepperBar stepper={{ ...initialState, started: true, playing: true, step: 0 }} />);
    expect(toggle()).toHaveAccessibleName("Pause");
    expect(toggle().querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    rerender(<StepperBar stepper={{ ...initialState, started: true, step: 0 }} />);
    expect(toggle()).toHaveAccessibleName("Resume");
    rerender(<StepperBar stepper={{ ...initialState, started: true, atStop: true, step: 2 }} />);
    expect(toggle()).toHaveAccessibleName("Replay");
    fireEvent.click(toggle());
    expect(initialState.toggle).toHaveBeenCalledTimes(1);
  });

  test("Prev, Next and all three public speed options call the supplied walk controls", () => {
    mount();
    expect(screen.getByRole("button", { name: "Prev" })).toHaveTextContent("Prev");
    expect(screen.getByTestId("step-prev")).not.toHaveAttribute("aria-label", "Previous step");
    fireEvent.click(screen.getByRole("button", { name: "Prev" }));
    expect(initialState.prev).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(initialState.next).toHaveBeenCalledTimes(1);
    const speed = screen.getByRole("combobox", { name: "Walkthrough speed" });
    expect(Array.from(speed.options, (option) => [option.value, option.textContent])).toEqual([["0.5", "0.5x"], ["1", "1x"], ["2", "2x"]]);
    fireEvent.change(speed, { target: { value: SPEEDS[2].id } });
    expect(initialState.setSpeed).toHaveBeenCalledOnce();
    expect(initialState.setSpeed).toHaveBeenCalledWith("2");
    for (const control of document.querySelectorAll("button, select")) expect(control.tagName).toMatch(/BUTTON|SELECT/);
  });

  test("only the bar marked live owns a polite counter", () => {
    const { container } = render(<><StepperBar stepper={{ ...initialState }} /><StepperBar stepper={{ ...initialState, counter: "Step 2 of 3" }} live /></>);
    expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    expect(container.firstChild.querySelector('[data-testid="step-counter"]')).toHaveAttribute("aria-live", "off");
    expect(container.lastChild.querySelector('[data-testid="step-counter"]')).toHaveAttribute("aria-live", "polite");
    expect(container.lastChild).toHaveTextContent("Step 2 of 3");
  });

  test("a no-run boundary disables every control without silently disabling the walk when steps exist", () => {
    const reset = vi.fn();
    const { rerender } = render(<StepperBar stepper={{ ...initialState, total: 0, counter: "No run yet" }} onReset={reset} />);
    for (const control of [...buttons(), screen.getByTestId("step-speed")]) expect(control).toBeDisabled();
    fireEvent.click(screen.getByTestId("step-toggle"));
    fireEvent.change(screen.getByTestId("step-speed"), { target: { value: "2" } });
    expect(initialState.toggle).not.toHaveBeenCalled();
    expect(initialState.setSpeed).not.toHaveBeenCalled();
    rerender(<StepperBar stepper={{ ...initialState }} onReset={reset} />);
    for (const control of [...buttons(), screen.getByTestId("step-speed")]) expect(control).toBeEnabled();
    expect(screen.getByTestId("step-reset")).toHaveAccessibleDescription(/puts every position back/i);
  });

  test("Reset calls the supplied reset and cannot bypass it with an owner callback", () => {
    const onReset = vi.fn();
    mount({}, { onReset });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(initialState.reset).toHaveBeenCalledTimes(1);
    expect(onReset).not.toHaveBeenCalled();
  });

  test("arrows, Home and End move roving focus among enabled controls; Enter and Space operate them", () => {
    const { rerender } = render(<StepperBar stepper={{ ...initialState }} />);
    const toggle = screen.getByTestId("step-toggle");
    toggle.focus();
    expect(toggle).toHaveAttribute("tabindex", "0");
    expect(screen.getByTestId("step-prev")).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(toggle, { key: "ArrowRight" });
    expect(screen.getByTestId("step-prev")).toHaveFocus();
    expect(toggle).toHaveAttribute("tabindex", "-1");
    expect(screen.getByTestId("step-prev")).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(document.activeElement, { key: "ArrowRight" });
    expect(screen.getByTestId("step-next")).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "ArrowDown" });
    expect(screen.getByTestId("step-speed")).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "ArrowDown", target: { value: "1" } });
    expect(initialState.setSpeed).toHaveBeenCalledWith("2");
    fireEvent.keyDown(document.activeElement, { key: "ArrowUp", target: { value: "2" } });
    expect(initialState.setSpeed).toHaveBeenCalledWith("1");
    expect(screen.getByTestId("step-speed")).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "ArrowRight" });
    expect(screen.getByTestId("step-reset")).toHaveFocus();
    for (const key of ["Enter", " "]) fireEvent.keyDown(document.activeElement, { key });
    expect(initialState.reset).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.activeElement, { key: "Home" });
    expect(toggle).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "End" });
    expect(screen.getByTestId("step-reset")).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: "ArrowRight" });
    expect(toggle).toHaveFocus();
    rerender(<StepperBar stepper={{ ...initialState, total: 0 }} />);
    toggle.focus();
    fireEvent.keyDown(toggle, { key: "ArrowRight" });
    expect(initialState.next).not.toHaveBeenCalled();
  });
});

describe("StepperBar integrated with useRunStepper", () => {
  test("the visible Reset both stops the hook and synchronously releases drawing and positions to its owner", () => {
    vi.useFakeTimers();
    try {
      const onReset = vi.fn();
      function Owner() {
        const stepper = useRunStepper([{ n: 2, verdict: "ok" }, { n: 4, verdict: "ok" }], "allowed", onReset);
        return <StepperBar stepper={stepper} live onReset={onReset} />;
      }
      render(<Owner />);
      fireEvent.click(screen.getByRole("button", { name: "Simulate" }));
      expect(screen.getByTestId("step-counter")).toHaveTextContent("Step 1 of 2");
      expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("step-reset"));
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("step-counter")).toHaveTextContent("Step 0 of 2, not started");
      expect(screen.getByRole("button", { name: "Simulate" })).toBeInTheDocument();
      fireEvent.keyDown(screen.getByTestId("step-toggle"), { key: "Enter" });
      fireEvent.keyDown(screen.getByTestId("step-next"), { key: " " });
      expect(screen.getByTestId("step-counter")).toHaveTextContent("Step 2 of 2");
    } finally {
      vi.useRealTimers();
    }
  });
});
