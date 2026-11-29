import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../../App.jsx";
import { gatewayOrigin, mockServer, routeGatewayTo, sent } from "../../testUtil.js";

// Rule 19: the header Mock/Real toggle. /api/info and /api/mode are faked so both switch directions, a refused switch
// (409 with the how-to) and the Real-not-configured state are covered in isolation.
beforeEach(() => { window.location.hash = ""; try { localStorage.clear(); } catch { /* none */ } });
afterEach(cleanup);

const REAL_INFO = { source: "real", realAvailable: true, realReason: null };
const MOCK_INFO = { source: "mock", realAvailable: true, realReason: null };
const NOT_SET = "Real is not configured: no gateway URL. Set OBSRUN_GW_URL, OBSRUN_GW_APPS and at least one OBSRUN_GW_KEY_<NAME> in ~/Development/.env.";

const modeSelect = () => screen.getByTestId("mode-select");

async function mount({ info, modeReply } = {}) {
  const overrides = {};
  if (info) overrides["GET /api/info"] = () => info;
  if (modeReply) overrides["POST /api/mode"] = () => modeReply;
  mockServer(overrides);
  routeGatewayTo(gatewayOrigin());
  render(<App />);
  await screen.findByTestId("mode-select");
}

describe("rule 19: the Mock/Real toggle", () => {
  it("is in the header on every page, with the server's mode pressed", async () => {
    await mount({ info: MOCK_INFO });
    for (const name of ["Stories", "Limits", "Run"]) {
      fireEvent.click(screen.getByRole("link", { name }));
      expect(modeSelect()).toBeInTheDocument();
      expect(modeSelect()).toHaveValue("mock");
    }
  });

  it("shows Real pressed when the server defaults to Real (it is configured)", async () => {
    await mount({ info: REAL_INFO });
    await waitFor(() => expect(modeSelect()).toHaveValue("real"));
    expect(screen.getByTestId("release-banner")).toHaveTextContent(/Mode: Real/);
  });

  it("switches to Real through POST /api/mode and back to Mock (both directions)", async () => {
    await mount({ info: MOCK_INFO, modeReply: REAL_INFO });
    fireEvent.change(modeSelect(), { target: { value: "real" } });
    await waitFor(() => expect(sent("POST /api/mode").length).toBe(1));
    expect(sent("POST /api/mode")[0].body).toEqual({ source: "real" });
    await waitFor(() => expect(modeSelect()).toHaveValue("real"));
    expect(screen.getByTestId("release-banner")).toHaveTextContent(/Mode: Real/);
    fireEvent.change(modeSelect(), { target: { value: "mock" } });
    await waitFor(() => expect(sent("POST /api/mode").length).toBe(2));
    expect(sent("POST /api/mode")[1].body).toEqual({ source: "mock" });
  });

  it("the page follows the mode: Real shows the measure-your-gateway sections, Mock the simulation", async () => {
    await mount({ info: MOCK_INFO, modeReply: REAL_INFO });
    fireEvent.click(screen.getByRole("link", { name: "Run" }));
    await screen.findByTestId("gwl-mode");
    expect(screen.getByTestId("gwl-mode")).toHaveTextContent(/You are in Mock/);
    fireEvent.change(modeSelect(), { target: { value: "real" } });
    await waitFor(() => expect(screen.getByTestId("gwl-mode")).toHaveTextContent(/You are in Real/));
  });

  it("a refused switch (409) shows the server's how-to and changes nothing", async () => {
    await mount({ info: { source: "mock", realAvailable: false, realReason: NOT_SET }, modeReply: { __status: 409, body: { error: "real_not_available", message: NOT_SET, source: "mock" } } });
    fireEvent.change(modeSelect(), { target: { value: "real" } });
    await waitFor(() => expect(screen.getByTestId("mode-note")).toHaveTextContent(/OBSRUN_GW_URL/));
    expect(modeSelect()).toHaveValue("mock");
  });

  it("when Real is not configured the Real option is disabled with the how-to as its tooltip", async () => {
    await mount({ info: { source: "mock", realAvailable: false, realReason: NOT_SET } });
    const option = await waitFor(() => {
      const o = modeSelect().querySelector('option[value="real"]');
      expect(o).toBeDisabled();
      return o;
    });
    expect(option).toHaveAccessibleDescription(NOT_SET);
  });
});

describe("shell bar (STANDALONE-UI-PATTERNS.md sections 1 and 2)", () => {
  it("brand, mode badge, the current page pill and the TopMenu sit in header.shell-bar; <main> follows with the banner first", async () => {
    await mount({ info: MOCK_INFO, modeReply: REAL_INFO });
    const bar = document.querySelector("header.shell-bar");
    expect(bar).not.toBeNull();
    expect(bar.querySelector(".shell-brand h1")).toHaveTextContent("Larkspur Air observability run lab");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Mock");
    expect(bar.querySelector('.shell-nav a[aria-current="page"]')).toHaveTextContent("Agent run");
    expect(bar.querySelector("[data-testid=top-menu]")).toHaveClass("shell-right");
    const main = screen.getByRole("main");
    // rule 2 (owner 2026-11-28): the shared mode modal sits between the shell bar and <main> on open
    expect(bar.nextElementSibling).toHaveClass("mode-modal-backdrop");
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await waitFor(() => expect(document.querySelector(".mode-modal-backdrop")).toBeNull());
    expect(bar.nextElementSibling).toBe(main);
    expect(main.firstElementChild).toBe(screen.getByTestId("release-banner"));
    fireEvent.click(screen.getByRole("link", { name: "Limits" }));
    expect(bar.querySelector('.shell-nav a[aria-current="page"]')).toHaveTextContent("Limits");
    expect(main.firstElementChild).toBe(screen.getByTestId("release-banner"));
    fireEvent.change(modeSelect(), { target: { value: "real" } });
    await waitFor(() => expect(screen.getByTestId("mode-badge")).toHaveTextContent("Real"));
  });
});
