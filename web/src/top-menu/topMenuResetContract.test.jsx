// Both TopMenu surfaces retain AgentColumn's cancellable shared Start-over contract.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TopMenu from "./TopMenu.jsx";

afterEach(cleanup);

describe.each([["desktop", "reset"], ["phone sheet", "sheet-reset"]])("%s Reset", (surface, id) => {
  it("calls Start over before the shared event, or suppresses both on exact false", () => {
    const calls = [];
    const onReset = vi.fn(() => calls.push("consumer"));
    let cancel;
    const startOver = vi.fn(() => cancel === false);
    const heard = vi.fn(() => calls.push("event"));
    window.addEventListener("lab:top-menu-reset", startOver);
    window.addEventListener("lab:top-menu-reset", heard);
    try {
      const first = render(<TopMenu onReset={onReset} />);
      if (id === "sheet-reset") fireEvent.click(screen.getByTestId("menu-button"));
      fireEvent.click(screen.getByTestId(id));
      expect(calls).toEqual(["consumer", "event"]);
      expect(startOver).toHaveBeenCalledTimes(1);
      if (id === "sheet-reset") expect(screen.queryByTestId("sheet-reset")).toBeNull();
      first.unmount();

      const cancelled = vi.fn(() => { cancel = false; return false; });
      render(<TopMenu onReset={cancelled} />);
      if (id === "sheet-reset") fireEvent.click(screen.getByTestId("menu-button"));
      fireEvent.click(screen.getByTestId(id));
      expect(cancelled).toHaveBeenCalledOnce();
      expect(heard).toHaveBeenCalledTimes(1);
      expect(startOver.mock.results.map((r) => r.value)).toEqual([false]);
    } finally {
      window.removeEventListener("lab:top-menu-reset", heard);
      window.removeEventListener("lab:top-menu-reset", startOver);
    }
  });
});
