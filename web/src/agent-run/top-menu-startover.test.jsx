import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import AgentColumn from "./AgentColumn";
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

describe("Top Menu Reset → Start over (shared bridge)", () => {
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

  test("Reset clears the uncontrolled composer, history position and pending pick after a turn", () => {
    const f = vi.fn();
    render(<><TopMenu onReset={() => {}} /><AgentColumn {...CFG()} turns={[{ id: 1, said: "Earlier", text: "Answer" }]} composer={{ kind: "chat", onSubmit: () => {}, history: ["Earlier"] }} onStartOver={f} /></>);
    const input = screen.getByTestId("composer-input");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveValue("Earlier");
    fireEvent.click(screen.getByTestId("reset"));
    expect(f).toHaveBeenCalledOnce();
    expect(input).toHaveValue("");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveValue("");
  });

  test("no Start over button in the agent column; the bridge is a no-loop for unwired labs", () => {
    const onSubmit = vi.fn();
    const { container } = render(<AgentColumn {...CFG()} turns={[{ id: 1, you: "Run the flow", text: "done", steps: [] }]} composer={{ kind: "chat", onSubmit }} />);
    expect(screen.queryByTestId("start-over")).toBeNull();
    expect(container.textContent).not.toContain("Started over");
  });
});
