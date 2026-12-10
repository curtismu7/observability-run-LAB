// Criterion 26 (final UI standard, 2026-12-06): the evidence column five ways, the Tokens chain and Encoder, the page-scroll chord, and the
// page holding still while a run draws. Runs in a lab that vendors agent-run/, evidence/ and diagram-kit/ (vitest + Testing Library + jsdom).
import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import EvidenceColumn from "./EvidenceColumn";
import TokensView from "./TokensView";
import MovieReel from "../evidence/MovieReel";
import SequenceView from "../evidence/SequenceView";
import AgentColumn from "./AgentColumn";
import AgentRunLayout from "./AgentRunLayout";
import { installRightDragScroll } from "./rightDragScroll";

const b64u = (v) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (header, payload) => `${b64u(header)}.${b64u(payload)}.c2ln`;
const ACCESS = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "alice", aud: "https://api.example", scope: "read", jti: "at-1", iat: 1000, exp: 4600 });
const H = (n, extra = {}) => ({ n, from: "agent", to: "gateway", title: `Step ${n}`, kind: "gateway-check", verdict: "ok", mock: true, ...extra });
const hops = [H(1, { response: { status: 200, body: { access_token: ACCESS } } }), H(2, { from: "gateway", to: "mcp" })];
const base = { hops, shown: hops, started: true, selected: null, onSelect: () => {}, working: false };

beforeEach(() => { try { localStorage.clear(); } catch { /* none */ } window.history.replaceState({}, "", "/"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("five views in every agent lab", () => {
  it("offers all five in order by default, Tokens without a JsonView, and opens on Sequence", () => {
    render(<EvidenceColumn {...base} />);
    const tabs = within(screen.getByTestId("evidence-tabs")).getAllByRole("button").map((b) => b.dataset.view);
    expect(tabs).toEqual(["sequence", "reel", "topology", "tokens", "flow"]);
    expect(screen.getByTestId("evpanel")).toHaveAttribute("data-view", "sequence");
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("tokens-view")).toBeTruthy();
  });

  it("the one-row strip (aside.reel-vertical) rides under Topology and Tokens only, as a focusable labelled region", () => {
    render(<EvidenceColumn {...base} />);
    const strip = () => document.querySelector(".evcol__canvas > aside.reel-vertical");
    expect(strip()).toBeNull();
    fireEvent.click(screen.getByTestId("evtab-tokens"));
    expect(strip()).not.toBeNull();
    const region = within(strip()).getByRole("region", { name: /Steps of this run/ });
    expect(region).toHaveAttribute("tabindex", "0");
    fireEvent.click(screen.getByTestId("evtab-topology"));
    expect(strip()).not.toBeNull();
    fireEvent.click(screen.getByTestId("evtab-reel"));
    expect(strip()).toBeNull();
  });
});

describe("Run record toggle", () => {
  it("is off by default and remembered per lab (behind the lab-proxy every lab shares one origin)", () => {
    window.history.replaceState({}, "", "/lab-a/");
    render(<EvidenceColumn {...base} />);
    const toggle = screen.getByTestId("toggle-run-record");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("run-record")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId("run-record")).toBeTruthy();
    expect(localStorage.getItem("cal.ev.record:/lab-a/")).toBe("on");
    cleanup();
    window.history.replaceState({}, "", "/lab-b/");
    render(<EvidenceColumn {...base} />);
    expect(screen.getByTestId("toggle-run-record")).toHaveAttribute("aria-pressed", "false");
    cleanup();
    window.history.replaceState({}, "", "/lab-a/#chat");
    render(<EvidenceColumn {...base} />);
    expect(screen.getByTestId("toggle-run-record")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("run-record")).toBeTruthy();
  });
});

describe("a refused or held run reads the same everywhere (aeroguard-agent-governance-LAB hop shapes)", () => {
  // shapes from aeroguard's decision.test.js (gateway refusal; human-in-the-loop with two held hops, holds: "terminal")
  const plan = (n) => H(n, { from: "agent", to: "llm", kind: "llm-plan", response: { body: { tool_calls: [{ name: "get_weather" }] } } });
  const deny = [plan(1),
    H(2, { from: "agent", to: "gateway", kind: "gateway-check", verdict: "deny", response: { body: { error: "policy_denied" } } }),
    H(3, { from: "gateway", to: "agent", kind: "tool-refused", verdict: "deny", answers: 2, response: { body: { dispatched: false, refused_by: "gateway" } } })];
  const hold = [plan(1),
    H(2, { from: "agent", to: "authorize", kind: "authorize-decision", response: { body: { decision: "HITL_REQUIRED" } } }),
    H(3, { from: "authorize", to: "agent", kind: "step-up", verdict: "held" }),
    H(4, { from: "agent", to: "gateway", kind: "tool-held", verdict: "held" })];
  const words = () => [...screen.getByTestId("run-record").querySelectorAll(".rr__out")].map((c) => c.textContent.replace("●", "").trim());
  // The reel keeps the kit's verdict words (lanes.js: "denied", "held"); it must carry the same status as the Run record row and the banner.
  const stage = () => { const v = screen.getByTestId("reel-stage").querySelector(".rl2-verdict"); return [v.textContent, v.dataset.state]; };
  const state = (n) => screen.getByTestId(`rr-row-${n}`).querySelector(".rr__out").dataset.state;

  it("a deny run: banner REFUSED, the deciding hops read Refused in the Run record and the reel, nothing reads Allowed", () => {
    window.history.replaceState({}, "", "/aeroguard/");
    localStorage.setItem("cal.ev.record:/aeroguard/", "on");
    render(<EvidenceColumn {...base} hops={deny} shown={deny} selected={3} decision={{ outcome: "DENY", text: "Refused by the gateway." }} defaultView="reel" />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("REFUSED");
    expect(words()).toEqual(["Sent", "Refused", "Refused"]);
    expect(words()).not.toContain("Allowed");
    expect(stage()).toEqual(["denied", "bad"]);
    expect(state(3)).toBe("bad");
    expect(screen.getByTestId("verdict-banner").dataset.verdict).toBe("deny");
    expect(screen.getByTestId("frame-2").dataset.verdict).toBe("deny");
  });

  it("a terminal hold run: banner WAITING FOR APPROVAL, the held hops read Held, nothing reads Allowed, and the reel walks to the last hold", () => {
    window.history.replaceState({}, "", "/aeroguard/");
    localStorage.setItem("cal.ev.record:/aeroguard/", "on");
    function Col() {
      const [sel, setSel] = useState(3);
      return <EvidenceColumn {...base} hops={hold} shown={hold} selected={sel} onSelect={setSel} holds="terminal" decision={{ outcome: "HOLD", text: "Needs a person." }} defaultView="reel" />;
    }
    render(<Col />);
    expect(screen.getByTestId("verdict-banner")).toHaveTextContent("WAITING FOR APPROVAL");
    expect(words()).toEqual(["Sent", "Sent", "Held", "Held"]);
    expect(stage()).toEqual(["held", "warn"]);
    expect(state(3)).toBe("warn");
    expect(screen.getByTestId("verdict-banner").dataset.verdict).toBe("wait");
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Movie reel controls" })).getByRole("button", { name: "Next step" }));
    expect(screen.getByTestId("reel-stage").querySelector(".rl2-n--big").textContent).toBe("4");
    expect(stage()).toEqual(["held", "warn"]);
  });
});

describe("Tokens: the chain, the decoder and the Encoder", () => {
  it("a hop revealed during a run never takes away the token the visitor clicked", () => {
    const second = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "bob", jti: "at-2" });
    const third = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "carol", jti: "at-3" });
    const one = [hops[0], H(2, { response: { status: 200, body: { access_token: second } } })];
    const { rerender } = render(<TokensView shown={one} selected={1} onSelect={() => {}} />);
    expect(screen.getByTestId("token-card-1")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("token-card-2"));
    expect(screen.getByTestId("token-card-2")).toHaveAttribute("aria-pressed", "true");
    rerender(<TokensView shown={[...one, H(3, { response: { status: 200, body: { access_token: third } } })]} selected={1} onSelect={() => {}} />);
    expect(screen.getByTestId("token-card-2")).toHaveAttribute("aria-pressed", "true");
    rerender(<TokensView shown={[...one, H(3, { response: { status: 200, body: { access_token: third } } })]} selected={3} onSelect={() => {}} />);
    expect(screen.getByTestId("token-card-3")).toHaveAttribute("aria-pressed", "true");
  });

  it("a run with no tokens says so and still offers Decode your own token and the Encoder, with no empty cards", () => {
    render(<TokensView shown={[H(1)]} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("tokens-empty")).toHaveTextContent(/No token/);
    expect(screen.getByText("Decode your own token")).toBeTruthy();
    expect(screen.queryByTestId(/^token-card-/)).toBeNull();
    fireEvent.click(screen.getByTestId("tokens-mode-encode"));
    expect(screen.getByTestId("tokens-encoder")).toBeTruthy();
    expect(screen.getByTestId("encoder-claims").value).toMatch(/"sub"/);
  });

  it("a token that does not decode gets a card that says so with its raw text; the rest of the chain still draws", () => {
    const bad = "eyJub3QganNvbg.eyJhbHNvIG5vdA.c2ln";
    render(<TokensView shown={[H(1, { request: { body: { assertion: bad } } }), ...hops]} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("token-card-1")).toHaveTextContent(/could not be read/i);
    expect(screen.getByTestId("token-card-1")).toHaveTextContent(bad);
    expect(screen.getByTestId("token-card-2")).toHaveTextContent("Access token");
  });

  it("a token the lab masks is listed as masked and never decoded", () => {
    const shown = [H(1, { request: { headers: { authorization: `Bearer ${ACCESS.slice(0, 20)}…` } } }), ...hops];
    render(<TokensView shown={shown} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("token-card-1")).toHaveTextContent(/masked/i);
    expect(screen.queryByTestId("token-card-2")).toBeNull();
    expect(document.body.textContent).not.toContain("alice");
  });

  it("WebCrypto unavailable: the throwaway key is off with the reason, and keep and none still work", async () => {
    vi.stubGlobal("crypto", {});
    render(<TokensView shown={hops} selected={null} onSelect={() => {}} />);
    fireEvent.click(screen.getByTestId("tokens-mode-encode"));
    const throwaway = screen.getByRole("radio", { name: /throwaway/i });
    expect(throwaway).toBeDisabled();
    expect(screen.getByTestId("encoder-no-crypto")).toHaveTextContent(/secure/i);
    expect(screen.getByTestId("encoder-note")).toHaveTextContent(/Unchanged/);
    fireEvent.click(screen.getByRole("radio", { name: /alg: none/i }));
    await waitFor(() => expect(screen.getByTestId("encoder-note")).toHaveTextContent(/alg none/));
  });

  it("never fetches while encoding, even when signing with a throwaway key", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(<TokensView shown={hops} selected={null} onSelect={() => {}} />);
    fireEvent.click(screen.getByTestId("tokens-mode-encode"));
    fireEvent.change(screen.getByTestId("encoder-claims"), { target: { value: JSON.stringify({ sub: "mallory" }) } });
    await waitFor(() => expect(screen.getByTestId("encoder-note")).toHaveTextContent(/Tampered/));
    fireEvent.click(screen.getByRole("radio", { name: /throwaway/i }));
    await waitFor(() => expect(screen.getByTestId("encoder-note")).toHaveTextContent(/throwaway key/), { timeout: 5000 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the page scrolls, not the panels", () => {
  const ev = (type, init) => { const e = new MouseEvent(type, { bubbles: true, cancelable: true, ...init }); document.body.dispatchEvent(e); return e; };
  it("a right click alone keeps the browser's menu; the left-then-right drag scrolls and swallows the click", () => {
    const panel = document.createElement("div");
    panel.className = "fullscreen--fixed";
    let top = 100;
    Object.defineProperty(panel, "scrollTop", { configurable: true, get: () => top, set: (v) => { top = v; } });
    document.body.appendChild(panel);
    const off = installRightDragScroll();
    try {
      expect(ev("mousedown", { button: 2, buttons: 2 }).defaultPrevented).toBe(false);
      expect(ev("contextmenu", { button: 2, buttons: 2 }).defaultPrevented).toBe(false);
      window.dispatchEvent(new MouseEvent("mouseup", { button: 2, buttons: 0 }));
      ev("mousedown", { button: 0, buttons: 1, clientY: 200 });
      expect(ev("mousedown", { button: 2, buttons: 3, clientY: 200 }).defaultPrevented).toBe(true);
      expect(ev("contextmenu", { button: 2, buttons: 3 }).defaultPrevented).toBe(true);
      const move = new MouseEvent("mousemove", { bubbles: true, cancelable: true, buttons: 3, clientY: 150 });
      window.dispatchEvent(move);
      expect(top).toBe(150);
      expect(document.documentElement.classList.contains("rds-dragging")).toBe(true);
      window.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0 }));
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      window.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
    } finally {
      off();
      panel.remove();
    }
    expect(document.documentElement.classList.contains("rds-dragging")).toBe(false);
  });

  it("a macOS Ctrl+click (left button down, ctrlKey) still opens the menu", () => {
    const off = installRightDragScroll();
    try {
      ev("mousedown", { button: 0, buttons: 1, ctrlKey: true });
      expect(ev("contextmenu", { button: 0, buttons: 1, ctrlKey: true }).defaultPrevented).toBe(false);
      window.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0 }));
    } finally { off(); }
  });

  it("a fresh right press on its own after a chord clears the swallow (button index mapped to its buttons bit)", () => {
    const off = installRightDragScroll();
    try {
      ev("mousedown", { button: 0, buttons: 1 });
      ev("mousedown", { button: 2, buttons: 3 });
      // the release events are lost (the pointer left the window), then a plain right press opens the menu
      ev("mousedown", { button: 2, buttons: 2 });
      expect(ev("contextmenu", { button: 2, buttons: 2 }).defaultPrevented).toBe(false);
      expect(ev("mousedown", { button: 1, buttons: 4 }).defaultPrevented).toBe(false);
    } finally { off(); }
  });

  it("during the chord no other window capture listener (React Flow's box drag and pane pan) sees the moves", () => {
    const off = installRightDragScroll();
    const flow = vi.fn();
    window.addEventListener("mousemove", flow, true);
    window.addEventListener("pointermove", flow, true);
    try {
      ev("mousedown", { button: 0, buttons: 1, clientY: 200 });
      ev("mousedown", { button: 2, buttons: 3, clientY: 200 });
      window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, buttons: 3, clientY: 150 }));
      expect(flow).not.toHaveBeenCalled();
      window.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0 }));
    } finally {
      window.removeEventListener("mousemove", flow, true);
      window.removeEventListener("pointermove", flow, true);
      off();
    }
  });

  it("the release reaches React Flow's window capture listener, so its box drag or pan ends instead of following a buttonless pointer", () => {
    const off = installRightDragScroll();
    const up = vi.fn();
    const drag = vi.fn();
    window.addEventListener("mouseup", up, true);
    window.addEventListener("mousemove", drag, true);
    try {
      ev("mousedown", { button: 0, buttons: 1, clientY: 200 });
      ev("mousedown", { button: 2, buttons: 3, clientY: 200 });
      window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, buttons: 3, clientY: 150 }));
      window.dispatchEvent(new MouseEvent("mouseup", { button: 2, buttons: 1 }));
      window.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0 }));
      expect(up).toHaveBeenCalledTimes(2);
      // the left button's release would also make a click: still swallowed
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      window.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      // any move React Flow sees after the release has no button held, so it is never a drag
      for (const call of drag.mock.calls) expect(call[0].buttons).toBe(0);
    } finally {
      window.removeEventListener("mouseup", up, true);
      window.removeEventListener("mousemove", drag, true);
      off();
    }
  });
});

describe("during a run the page holds still", () => {
  it("does not scroll the page while the newest turn is working, and nudges it once the run ends", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 900, bottom: 1300, left: 0, right: 400, width: 400, height: 400, x: 0, y: 900, toJSON() {} });
    const scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
    window.scrollBy = scrollBy;
    const agent = { name: "Agent" };
    const composer = { kind: "chat", onSubmit: () => {} };
    const turns = (extra) => [{ id: 1, you: "Book it" }, { id: 2, text: "", ...extra }];
    const { rerender } = render(<AgentColumn agent={agent} composer={composer} turns={turns({ working: true, steps: [H(1)] })} />);
    scrollBy.mockClear();
    rerender(<AgentColumn agent={agent} composer={composer} turns={turns({ working: true, steps: [H(1), H(2)] })} />);
    rerender(<AgentColumn agent={agent} composer={composer} turns={turns({ working: true, steps: [H(1), H(2), H(3)] })} />);
    expect(scrollBy).not.toHaveBeenCalled();
    act(() => { rerender(<AgentColumn agent={agent} composer={composer} turns={turns({ working: false, text: "Booked.", steps: [H(1), H(2), H(3)] })} />); });
    expect(scrollBy).toHaveBeenCalled();
  });
});

// Lane colours are decoration (criterion 26): the Tokens Encoded/Decoded text is set in --text and the lane colour marks the part (an
// underline, a section's left border). No raw hex outside the token palette.
describe("Tokens encoded and decoded text is readable", () => {
  it("no tkc-raw or tkc-dec rule sets its text colour from a lane, and none carries a hex fallback", () => {
    const css = fs.readFileSync([path.join(process.cwd(), "src", "agent-run", "agent-run.css"), path.join(process.cwd(), "web", "src", "agent-run", "agent-run.css")].find((p) => fs.existsSync(p)), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]*\.tkc-(?:raw|dec)[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(3);
    for (const [, sel, body] of rules) {
      expect(body, sel).not.toMatch(/(?:^|;)\s*color:\s*(?:var\(--lane|currentColor)/);
      expect(body, sel).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
  });
  it("a token with exp but no iat says when it expires, never \"lives 0 s\" or \"no expiry\"", () => {
    const t = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "bob", scope: "read", jti: "at-9", exp: 2000000000 });
    render(<TokensView shown={[H(1, { response: { status: 200, body: { access_token: t } } })]} selected={null} onSelect={() => {}} />);
    const card = screen.getByTestId("token-card-1");
    expect(card.textContent).not.toMatch(/lives 0 s|no expiry/);
    expect(card.textContent).toMatch(/expires 2033-05-18 03:33 UTC/);
  });
});

// Mock v2 acceptance (2026-12-06), findings 3, 7 and 10.
describe("round 2 (mock v2 acceptance)", () => {
  const css = () => fs.readFileSync(path.join(process.cwd(), "src", "agent-run", "agent-run.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
  const rules = (sel) => [...css().matchAll(new RegExp(`${sel}[^{,]*\\{([^}]*)\\}`, "g"))].map((m) => m[1]).join(";");

  it("Tokens: the lifetime bar, the chain numbers and the chosen card are never the accent red (no token here failed a check)", () => {
    render(<TokensView shown={hops} selected={null} onSelect={() => {}} />);
    const card = screen.getByTestId("token-card-1");
    const badge = card.querySelector(".tkc-card__top > span");
    expect(badge.className).toBe("tkc-num"); // not the lab's .step-num, which a lab may paint in its accent
    expect(rules("\\.tkc-num")).not.toMatch(/accent/);
    expect(rules("\\.tkc-life__bar")).not.toMatch(/accent/);
    expect(rules('\\.tkc-card\\[aria-pressed="true"\\]')).not.toMatch(/accent/);
    // and it outranks the shared pressed-button underline (.evcol button[aria-pressed="true"]: an accent line), which a bare
    // .tkc-card[aria-pressed] lost to in the browser
    expect(css()).toMatch(/\.evcol \.tkc-card\[aria-pressed="true"\][^{]*\{[^}]*box-shadow: 0 0 0 1px var\(--text\)/);
  });

  it("Sequence's actor boxes keep their 3 px lane outline inside the evidence column (owner, 2026-12-06): never thinned there", () => {
    expect(rules("\\.evcol \\.sq-lbox")).toMatch(/stroke-width: 3/);
    expect(rules("\\.evcol \\.sq-lbox")).not.toMatch(/stroke-width: 1\.5/);
    // and in full lane colour (owner, 2026-12-06: "remove the filter"): no saturate() greys the outlines, actors, lifelines or notes
    expect(css()).not.toMatch(/\.evcol \.sq-[a-z]+[^{]*\{[^}]*saturate\(/);
  });

  it("Full screen never sits on a row of its own: before a run it stays at the end of the view-tab row, which never wraps it away", () => {
    render(<EvidenceColumn hops={[]} shown={[]} started={false} selected={null} onSelect={() => {}} />);
    const fs1 = screen.getByTestId("evidence-fullscreen");
    expect(fs1.parentElement.className).toBe("evcol__tabend");
    expect(rules("\\.evcol__tabrow")).toMatch(/flex-wrap: nowrap/);
    expect(rules("\\.evcol__tabrow > \\.evtabs")).toMatch(/flex: 1 1 0/);
    expect(rules("\\.evcol__tabend")).toMatch(/flex: none/);
  });

  it("Full screen in Sequence's toolbar and the step detail stays on the first line: its own end group, beside a wrapping group", () => {
    render(<EvidenceColumn {...base} selected={1} />);
    const bar = screen.getByRole("toolbar", { name: "Sequence controls" });
    const fsBtn = within(bar).getByTestId("evidence-fullscreen");
    expect(fsBtn.parentElement.className).toBe("sq-bar__end");
    expect(bar.querySelector(":scope > .sq-bar__main")).not.toBeNull();
    const detailFs = screen.getByTestId("detail-fullscreen");
    expect(detailFs.parentElement.className).toBe("sdp__end");
    const ev = fs.readFileSync(path.join(process.cwd(), "src", "evidence", "evidence.css"), "utf8").replace(/\s+/g, " ");
    expect(ev).toMatch(/\.sq-bar__main \{[^}]*flex: 1 1 0/);
    expect(ev).toMatch(/\.sq-bar__end \{[^}]*flex: none/);
    expect(ev).toMatch(/\.sdp__headmain \{[^}]*flex: 1 1 0/);
    expect(ev).toMatch(/\.sdp__end \{[^}]*flex: none/);
    // on a phone the main group dissolves into the header so its controls take the full width under the title line, not one per line
    expect(ev).toMatch(/@media \(max-width: 600px\) \{[^@]*\.sdp__headmain \{ display: contents; \}[^@]*\.sdp__headmain > \.ev-spacer \{ order: 3; flex: 0 0 100%/);
  });

  it("storage per lab: the labId the lab gives AgentRunLayout keys the Run record, Sequence's zoom, text size and speed, and the fold", () => {
    window.history.replaceState({}, "", "/"); // a lab at the origin root that passes its own id
    render(<AgentRunLayout labId="/poppy-demo/" agent={<AgentColumn agent={{ initials: "A", name: "Agent" }} turns={[]} starter={{ title: "Hi", blurb: "x" }} composer={{ kind: "chat", onSubmit: () => {} }} />}
      evidence={<EvidenceColumn {...base} />} />);
    fireEvent.click(screen.getByTestId("toggle-run-record"));
    expect(localStorage.getItem("cal.ev.record:/poppy-demo/")).toBe("on");
    expect(localStorage.getItem("cal.ev.record:/")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "large text" }));
    expect(localStorage.getItem("cal.ev.seq.font:/poppy-demo/")).toBe("large");
    expect(localStorage.getItem("cal.ev.seq.zoom2:/poppy-demo/")).toBe("fit");
    expect(localStorage.getItem("cal.ev.seq.font")).toBeNull();
    fireEvent.click(screen.getByLabelText("Fold the agent"));
    expect(localStorage.getItem("agent-run.folded:/poppy-demo/")).toBe("true");
    expect(localStorage.getItem("agent-run.folded:/")).toBeNull();
  });

  it("storage per lab without a labId: the page path's first segment, as before", () => {
    window.history.replaceState({}, "", "/lab-z/");
    render(<EvidenceColumn {...base} />);
    fireEvent.click(screen.getByRole("button", { name: "small text" }));
    expect(localStorage.getItem("cal.ev.seq.font:/lab-z/")).toBe("small");
  });
});

// Kit round 3 (owner, 2026-12-06): no red outside primary actions and refusals, the Tokens switch names, the reel's sender lane, and in the
// light theme the agent's outlines darker and thicker.
describe("kit round 3", () => {
  const read = (dir, f) => fs.readFileSync(path.join(process.cwd(), "src", dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
  const ev = () => read("evidence", "evidence.css");
  const ar = () => read("agent-run", "agent-run.css");
  const bodies = (src, sel) => [...src.matchAll(new RegExp(`(?:^|\\})\\s*([^{}]*${sel}[^{}]*)\\{([^}]*)\\}`, "g"))];

  it("Sequence: the selected row keeps its lane colour with a heavier line, never --accent", () => {
    for (const src of [ev(), ar()]) {
      for (const [, sel, body] of bodies(src, '\\.sq-row\\[data-on="true"\\]')) expect(body, sel).not.toMatch(/accent/);
      for (const [, sel, body] of bodies(src, "\\.sq-head--on")) expect(body, sel).not.toMatch(/accent/);
    }
    const msg = (src) => bodies(src, '\\.sq-row\\[data-on="true"\\] \\.sq-msg').map((m) => m[2]).join(";");
    expect(msg(ev())).toMatch(/stroke-width: 4/);
    expect(msg(ar())).toMatch(/stroke-width: 4/);
    expect(msg(ev())).not.toMatch(/(?:^|;)\s*stroke:/);
    // a failed (error) step is drawn as a refusal, as Topology and Flow draw it (stepStroke)
    expect(ev()).toMatch(/\.sq-row:is\(\[data-verdict="deny"\], \[data-verdict="error"\]\) \.sq-msg, [^{]*\{ stroke: var\(--status-deny\); \}/);
  });

  it("Tokens: the tool switch reads Run's tokens | Try a change (test ids kept)", () => {
    render(<TokensView shown={hops} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("tokens-mode-decode")).toHaveTextContent(/^Run's tokens$/);
    expect(screen.getByTestId("tokens-mode-encode")).toHaveTextContent(/^Try a change$/);
    expect(screen.queryByRole("button", { name: /Encoder|Decoder/ })).toBeNull();
  });

  it("Movie reel: each filmstrip card takes its sender's lane, never the receiver's", () => {
    render(<MovieReel hops={hops} selected={null} onSelect={() => {}} strip />);
    expect(screen.getByTestId("frame-1").style.getPropertyValue("--lane")).toBe("var(--lane-agent)");
    expect(screen.getByTestId("frame-2").style.getPropertyValue("--lane")).toBe("var(--lane-gateway)");
    expect(screen.getByTestId("frame-1").dataset.lane).toBe("agent");
  });

  it("light theme: the agent's outlines are darker (--lane-agent-line) and at least 2.5 px; dark resets them", () => {
    render(<SequenceView hops={hops} shown={hops} selected={null} onSelect={() => {}} />);
    expect(screen.getByTestId("actor-agent").dataset.lane).toBe("agent");
    expect(document.querySelector('.sq-lane[data-actor="agent"]').dataset.lane).toBe("agent");
    const src = ev();
    // the light block (shared by Sequence, the reel, Topology and Flow) darkens the agent's stroke
    const light = bodies(src, "\\.sq, \\.rl2, \\.rl2-strip, \\.tp-canvas, \\.flow ").map((m) => m[2]).join(";");
    expect(light).toMatch(/--sq-stroke-agent: var\(--lane-agent-line, #a35800\);/);
    // thicker where the outline was thinner than 2.5 px: the actor chip and the filmstrip card's lane edge
    const chip = bodies(src, '\\.sq-actor\\[data-lane="agent"\\]').filter((m) => !/dark|data-theme/.test(m[1]));
    expect(chip.map((m) => m[2]).join(";")).toMatch(/border-width: 2\.5px/);
    const card = bodies(src, '\\.rl2-thumb\\[data-lane="agent"\\]').filter((m) => !/dark|data-theme/.test(m[1]));
    expect(card.map((m) => m[2]).join(";")).toMatch(/border-top-width: 2\.5px; border-top-color: var\(--lane-stroke/);
    // width and colour only, never the border-top shorthand: a skipped agent card keeps its dashed edge
    expect(card.map((m) => m[2]).join(";")).not.toMatch(/border-top:/);
    // one step thicker than the other lanes: Sequence's agent actor and lifeline boxes 4 (others 3), in their lane stroke
    expect(src).toMatch(/\.sq-lbox \{ stroke: var\(--lane-stroke, var\(--lane\)\); \}/);
    expect(src).toMatch(/(?:^|\}) \.sq-lane\[data-lane="agent"\] \.sq-lbox \{ stroke-width: 4; \}/);
    expect(src).toMatch(/:root\[data-theme="dark"\] \.sq-lane\[data-lane="agent"\] \.sq-lbox \{ stroke-width: 3; \}/);
    expect(src).toMatch(/:root:not\(\[data-theme="light"\]\) \.sq-lane\[data-lane="agent"\] \.sq-lbox \{ stroke-width: 3; \}/);
    // and it outranks the evidence column's .evcol .sq-lbox (0,2,0) with (0,3,0)
    expect(ar()).toMatch(/\.evcol \.sq-lbox \{ stroke-width: 3; \}/);
    // Topology and Flow: the agent box 4 px in light (others 3), 3 px again in both dark blocks
    expect(ar()).toMatch(/(?:^|\}) \.tp-node\[data-lane="agent"\], \.flow \.fnode\[data-lane="agent"\] \{ border-width: 4px; \}/);
    expect(ar()).toMatch(/:root\[data-theme="dark"\] :is\(\.tp-node\[data-lane="agent"\], \.flow \.fnode\[data-lane="agent"\]\) \{ border-width: 3px; \}/);
    expect(ar()).toMatch(/:root:not\(\[data-theme="light"\]\) :is\(\.tp-node\[data-lane="agent"\], \.flow \.fnode\[data-lane="agent"\]\) \{ border-width: 3px; \}/);
    // dark: both dark blocks put the chip and the card back and reset the stroke to the lane colour
    expect(src).toMatch(/:root\[data-theme="dark"\] \.sq-actor\[data-lane="agent"\] \{ border-width: 1px; \}/);
    expect(src).toMatch(/:root:not\(\[data-theme="light"\]\) \.sq-actor\[data-lane="agent"\] \{ border-width: 1px; \}/);
    expect(src).toMatch(/:root\[data-theme="dark"\] \.rl2-thumb\[data-lane="agent"\] \{ border-top-width: 2px; border-top-color: var\(--lane\); \}/);
    expect(src).toMatch(/:root:not\(\[data-theme="light"\]\) \.rl2-thumb\[data-lane="agent"\] \{ border-top-width: 2px; border-top-color: var\(--lane\); \}/);
    expect(src).toMatch(/:root\[data-theme="dark"\] :is\([^)]*\) \{[^}]*--sq-stroke-agent: initial;/);
  });
});
