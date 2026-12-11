import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import App from "./App.jsx";

vi.mock("./lib/api.js", () => ({
  get: vi.fn(async (url) => ({ ok: true, status: 200, data: url === "/api/gateway/default"
    ? { config: { version: "test", members: [] }, claim: null, tags: null, provenance: null }
    : { source: "mock", realAvailable: false } })),
  post: vi.fn(),
}));
vi.mock("./mode-modal/ModeModal.jsx", () => ({ default: () => null }));
vi.mock("./agent-run-tab/AgentRunTab.jsx", async () => {
  const { useEffect } = await import("react");
  return { default: ({ onViewChange, beforeConsoleReset }) => {
    useEffect(() => onViewChange("console", {
      node: <button type="button" data-testid="extra-view-switch">Show details</button>, sheet: null,
      // A coordinator runs the lab prerequisite, then owns the agent transaction and suppresses fallback.
      onReset: () => { beforeConsoleReset?.(); return false; },
    }), [onViewChange, beforeConsoleReset]);
    // The persistent agent remains mounted; its own Reset lifecycle is covered by ConsoleViews tests.
    return <div data-testid="agent-shell-stub" />;
  } };
});

beforeEach(async () => {
  const { get, post } = await import("./lib/api.js");
  vi.mocked(get).mockReset();
  vi.mocked(get).mockImplementation(async (url) => ({ ok: true, status: 200, data: url === "/api/gateway/default"
    ? { config: { version: "test", members: [] }, claim: null, tags: null, provenance: null }
    : { source: "mock", realAvailable: false } }));
  vi.mocked(post).mockClear();
  try { sessionStorage.clear(); localStorage.clear(); } catch { /* storage is optional */ }
  window.location.hash = "#agent";
});
afterEach(cleanup);

describe("App external Console Reset", () => {
  test.each([
    ["failed", { ok: false, status: 503, data: { message: "defaults unavailable" } }],
    ["rejected", new Error("defaults unreachable")],
  ])("a %s gateway prerequisite is not a successful Reset and never invokes fallback", async (_kind, failure) => {
    let fallback = 0;
    const onFallback = () => { fallback += 1; };
    const { get, post } = await import("./lib/api.js");
    get.mockImplementation(async (url) => url === "/api/gateway/default" ? { ok: true, status: 200, data: { config: { version: "initial", members: [] } } } : { source: "mock", realAvailable: false });
    window.addEventListener("lab:top-menu-reset", onFallback);
    try {
      render(<App />);
      await screen.findByTestId("agent-shell-stub");
      if (failure instanceof Error) get.mockRejectedValueOnce(failure); else get.mockResolvedValueOnce(failure);
      fireEvent.click(screen.getByTestId("menu-button"));
      fireEvent.click(screen.getByTestId("reset"));
      await waitFor(() => expect(get.mock.calls.filter(([url]) => url === "/api/gateway/default")).toHaveLength(2));
      expect(fallback).toBe(0);
      expect(post).not.toHaveBeenCalled();
      expect(screen.getByTestId("agent-shell-stub")).toBeInTheDocument();
    } finally { window.removeEventListener("lab:top-menu-reset", onFallback); }
  });

  test("one Reset returns the Console coordinator's false result without duplicate fallback", async () => {
    let fallback = 0;
    const onFallback = () => { fallback += 1; };
    const { get, post } = await import("./lib/api.js");
    window.addEventListener("lab:top-menu-reset", onFallback);
    try {
      render(<App />);
      fireEvent.click(await screen.findByTestId("menu-button"));
      expect(screen.getByTestId("extra-view-switch")).toHaveTextContent("Show details");
      fireEvent.click(screen.getByTestId("reset"));
      expect(fallback).toBe(0);
      // The external Console coordinator runs the gateway prerequisite once, then the agent clear once; no fallback duplicates either.
      await waitFor(() => expect(get.mock.calls.filter(([url]) => url === "/api/gateway/default")).toHaveLength(2)); // initial load, then one gateway Reset
      expect(screen.queryByTestId("reset")).not.toBeNull();
      expect(screen.getByTestId("extra-view-switch")).toHaveTextContent("Show details");
      expect(post).not.toHaveBeenCalled();
    } finally { window.removeEventListener("lab:top-menu-reset", onFallback); }
  });
});
