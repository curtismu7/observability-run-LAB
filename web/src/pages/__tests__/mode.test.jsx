import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../../App.jsx";
import { gatewayOrigin, mockServer, routeGatewayTo, sent } from "../../testUtil.js";

// Rule 19: the header Mock/Real segmented control. /api/info and /api/mode are faked so both switch directions, a refused switch
// (409 with the how-to) and the Real-not-configured state are covered in isolation.
beforeEach(() => { window.location.hash = ""; try { localStorage.clear(); } catch { /* none */ } });
afterEach(cleanup);

const REAL_INFO = { source: "real", realAvailable: true, realReason: null };
const MOCK_INFO = { source: "mock", realAvailable: true, realReason: null };
const NOT_SET = "Real is not configured: no gateway URL. Set OBSRUN_GW_URL, OBSRUN_GW_APPS and at least one OBSRUN_GW_KEY_<NAME> in ~/Development/.env.";

const modeSelect = () => screen.getByTestId("mode-seg");
const modeValue = () => modeSelect().querySelector('[aria-pressed="true"]').textContent;
const setMode = (source) => fireEvent.click(screen.getByTestId(`mode-${source}`));

async function mount({ info, modeReply } = {}) {
  const overrides = {};
  if (info) overrides["GET /api/info"] = () => info;
  if (modeReply) overrides["POST /api/mode"] = () => modeReply;
  mockServer(overrides);
  routeGatewayTo(gatewayOrigin());
  render(<App />);
  await screen.findByTestId("mode-seg");
  await act(async () => {});
}

describe("rule 19: the Mock/Real toggle", () => {
  it("is in the header on every page, with the server's mode pressed", async () => {
    await mount({ info: MOCK_INFO });
    for (const name of ["Stories", "Limits", "Run"]) {
      fireEvent.click(screen.getByRole("link", { name }));
      expect(modeSelect()).toBeInTheDocument();
      expect(modeValue()).toBe("Mock");
    }
  });

  it("shows Real pressed when the server defaults to Real (it is configured)", async () => {
    await mount({ info: REAL_INFO });
    await waitFor(() => expect(modeValue()).toBe("Real"));
    expect(screen.getByTestId("release-banner")).toHaveTextContent(/Mode: Real/);
  });

  it("keeps Console/Details navigation available after the real header Reset", async () => {
    await mount({ info: MOCK_INFO });
    fireEvent.click(await screen.findByRole("button", { name: "Show details" }));
    await waitFor(() => expect(document.getElementById("agent-page")?.contains(document.getElementById("main"))).toBe(true));
    expect(screen.getByRole("button", { name: "Console view" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Console view" })).toBeInTheDocument());
    expect(screen.queryByTestId("turn-answer-text")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByRole("button", { name: "Show details" })).toBeInTheDocument();
  });

  it("Skip to content focuses the agent wrapper on Console and main on another page", async () => {
    await mount({ info: MOCK_INFO });
    await waitFor(() => expect(document.getElementById("agent-page")).not.toBeNull());
    fireEvent.click(screen.getByRole("link", { name: "Skip to content" }));
    expect(document.activeElement).toBe(document.getElementById("agent-page"));
    expect(document.activeElement).not.toBe(document.getElementById("main"));
    fireEvent.click(screen.getByRole("link", { name: "Limits" }));
    fireEvent.click(screen.getByRole("link", { name: "Skip to content" }));
    expect(document.activeElement).toBe(document.getElementById("main"));
  });

  it("switches to Real through POST /api/mode and back to Mock (both directions)", async () => {
    await mount({ info: MOCK_INFO, modeReply: REAL_INFO });
    setMode("real");
    await waitFor(() => expect(sent("POST /api/mode").length).toBe(1));
    expect(sent("POST /api/mode")[0].body).toEqual({ source: "real" });
    await waitFor(() => expect(modeValue()).toBe("Real"));
    expect(screen.getByTestId("release-banner")).toHaveTextContent(/Mode: Real/);
    setMode("mock");
    await waitFor(() => expect(sent("POST /api/mode").length).toBe(2));
    expect(sent("POST /api/mode")[1].body).toEqual({ source: "mock" });
  });

  it("the page follows the mode: Real shows the measure-your-gateway sections, Mock the simulation", async () => {
    await mount({ info: MOCK_INFO, modeReply: REAL_INFO });
    fireEvent.click(screen.getByRole("link", { name: "Run" }));
    await screen.findByTestId("gwl-mode");
    expect(screen.getByTestId("gwl-mode")).toHaveTextContent(/You are in Mock/);
    setMode("real");
    await waitFor(() => expect(screen.getByTestId("gwl-mode")).toHaveTextContent(/You are in Real/));
  });

  it("a refused switch (409) shows the server's how-to and changes nothing", async () => {
    await mount({ info: { source: "mock", realAvailable: true, realReason: null }, modeReply: { __status: 409, body: { error: "real_not_available", message: NOT_SET, source: "mock" } } });
    setMode("real");
    await waitFor(() => expect(screen.getByTestId("mode-note")).toHaveTextContent(/OBSRUN_GW_URL/));
    expect(modeValue()).toBe("Mock");
  });

  it("when Real is not configured the Real button is aria-disabled with the how-to as its tooltip", async () => {
    await mount({ info: { source: "mock", realAvailable: false, realReason: NOT_SET } });
    const option = await waitFor(() => {
      const button = screen.getByTestId("mode-real");
      expect(button).toHaveAttribute("aria-disabled", "true");
      return button;
    });
    expect(option).toHaveAttribute("title", NOT_SET);
  });
});

describe("shell bar (STANDALONE-UI-PATTERNS sections 1 and 2)", () => {
  it("brand, mode badge, the current page pill and the TopMenu sit in header.shell-bar; <main> follows with the banner first", async () => {
    await mount({ info: MOCK_INFO, modeReply: REAL_INFO });
    const bar = document.querySelector("header.shell-bar");
    expect(bar).not.toBeNull();
    expect(bar.querySelector(".shell-brand h1")).toHaveTextContent("Larkspur Air observability run lab");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Mock");
    expect(bar.querySelector('.shell-nav a[aria-current="page"]')).toHaveTextContent("Agent run");
    expect(bar.querySelector("[data-testid=top-menu]")).toHaveClass("shell-right");
    // The Console owns the agent page's main landmark, mounted through its persistent agent host.
    await waitFor(() => expect(document.getElementById("agent-page")?.contains(document.getElementById("main"))).toBe(true));
    const main = document.getElementById("main");
    expect(main.firstElementChild).toHaveClass("console-intro");
    expect(document.getElementById("agent-page").firstElementChild).toBe(screen.getByTestId("release-banner"));
    fireEvent.click(screen.getByRole("link", { name: "Limits" }));
    const limitsMain = screen.getByRole("main");
    expect(bar.querySelector('.shell-nav a[aria-current="page"]')).toHaveTextContent("Limits");
    expect(limitsMain.firstElementChild).toBe(screen.getByTestId("release-banner"));
    setMode("real");
    await waitFor(() => expect(screen.getByTestId("mode-badge")).toHaveTextContent("Real"));
  });
});
