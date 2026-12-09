// Console first, then Show details opens the unchanged Agent + Evidence UI
// (docs/specs/2026-12-08-console-then-details.md).
import { useCallback, useEffect, useMemo, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ConsoleViews, { nextConsoleStep, startConsoleViewOf } from "./ConsoleViews";
import { runProgress } from "./ConsoleFlow";
import { AgentSlot } from "./AgentSlot";
import AgentColumn from "./AgentColumn";
import AgentRunLayout from "./AgentRunLayout";
import ShellBar from "../top-menu/ShellBar";
import TopologyView, { compactConsoleLayout, compactRouteClear, consoleLegend, consoleRoute, diagramCaption, fitConsoleRoutes, phoneLabelAt, topologyForConsole, ConsoleRouteFit } from "./TopologyView";
import { tokensOf } from "./tokenChain";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rf = vi.hoisted(() => ({ fitView: vi.fn(() => Promise.resolve(true)), setViewport: vi.fn(() => Promise.resolve(true)), getViewport: () => ({ x: 0, y: 0, zoom: 1 }), getNodes: () => [], remeasure: vi.fn() }));
const media = vi.hoisted(() => ({ compact: false, reduced: true }));

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal();
  const React = await import("react");
  const provider = ({ children }) => <div>{children}</div>;
  return {
    Background: () => null, BackgroundVariant: { Dots: "dots" }, Controls: () => <span data-testid="inherited-zoom-controls" />, getBezierPath: actual.getBezierPath, getViewportForBounds: actual.getViewportForBounds,
    Handle: () => null, MarkerType: { ArrowClosed: "arrow" }, Panel: ({ children }) => <div>{children}</div>, Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
    ReactFlow: ({ nodes = [], edges = [], nodeTypes, children }) => <div data-testid="console-topology-mock"><div><svg>{children}</svg></div><span data-testid="console-nodes">{nodes.map((n) => `${n.id}:${n.position.x},${n.position.y}:${n.data?.state || "seen"}:${n.data?.refused ? "refused" : ""}`).join(",")}</span><span data-testid="console-edges" data-edges={JSON.stringify(edges)}>{edges.map((e) => `${e.id}:${e.sourceHandle}>${e.targetHandle}:${e.data?.sag || 0}:${e.className || ""}`).join(",")}</span>{nodes.map((n) => { const Node = nodeTypes[n.type]; return <div key={n.id}><Node data={n.data} /></div>; })}</div>,
    ReactFlowProvider: provider, useNodesInitialized: () => true, useNodesState: (initial) => [initial, vi.fn(), vi.fn()], useReactFlow: () => rf, useUpdateNodeInternals: () => rf.remeasure,
  };
});
vi.mock("../diagram-kit/DiagramKit.jsx", () => ({
  ArrowNoLabel: () => null, EdgeLabels: ({ items, onSelect }) => <>{items.map((item) => <div key={item.id} data-testid={`dk-label-${item.id}`} data-state={item.dim ? "pending" : "complete"} onClick={() => onSelect(item)}>{item.text}</div>)}</>, FitOpen: ({ fitView }) => <button type="button" data-testid="passport-close-fit" onClick={() => fitView({ padding: 0.12, maxZoom: 1 })}>Close passport fit</button>,
  Passport: ({ p }) => <pre data-testid="node-passport">{JSON.stringify(p)}</pre>, PassportActions: { Provider: ({ children }) => children },
}));
vi.mock("../diagram-kit/diagramKit.js", async (importOriginal) => ({ ...await importOriginal(), DETOUR_SAG: 44, sidePoint: () => ({ x: 0, y: 0 }) }));
vi.mock("./FlowView", () => ({ useContainerFit: () => ({ current: null }) }));
vi.mock("./FlowControls", () => ({ useMediaQuery: (query) => query.includes("600px") ? media.phone : query.includes("max-width") ? media.compact : media.reduced }));

const b64 = (value) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const TOKEN = [b64({ alg: "HS256", typ: "JWT" }), b64({ iss: "https://mock.example", aud: "orders", sub: "casey" }), "made-up-signature"].join(".");
const hops = [
  { n: 1, kind: "prompt", from: "browser", to: "agent", verdict: "ok", title: "Ask the agent", mock: true, request: { body: { text: "Where is my order?" } }, response: { body: { text: "Read the Company." } } },
  { n: 2, kind: "sign-in", from: "agent", to: "idp", verdict: "deny", title: "Sign-in refused", mock: true, label: "The test policy requires a different identity.", decision: { by: "Order access policy", reasons: ["The supplied sign-in request is outside the allowed audience."] }, request: { body: { access_token: TOKEN } }, response: { status: 403, body: { error: "access_denied", reason: "Order access policy: audience not allowed" } } },
];
const prompts = [
  { id: "order", text: "Where is my order?", category: "Your order" },
  { id: "unknown", text: "A very unusual request with enough words to wrap on a small screen without leaving the panel", category: "Your order" },
  { id: "refused", text: "Try the refusal", category: "Stopping cases", outcome: "DENY" },
];
const Json = ({ value, label }) => <pre aria-label={label}>{JSON.stringify(value)}</pre>;
function MountedComposer({ onFill, onAsk }) {
  const [draft, setDraft] = useState("");
  useEffect(() => { if (onFill) onFill.current = setDraft; }, [onFill]);
  return <AgentColumn agent={{ name: "Preset agent" }} composer={{ kind: "chat", value: draft, onChange: setDraft, onSubmit: () => { onAsk(draft); setDraft(""); } }} />;
}
function Agent({ turns, surface = "" }) {
  // The real AgentColumn is tested elsewhere. This stable sentinel proves ConsoleViews never moves it between React trees.
  return <section className={surface} data-testid="one-agent"><input aria-label="Persistent draft" defaultValue="" /><ol>{turns.map((t) => <li key={t.id}>{t.you}: {t.text}</li>)}</ol></section>;
}
const turns = [{ id: "one", you: "Where is my order?", text: "A long answer. ".repeat(30) }];
function fixture(overrides = {}) {
  const onAsk = vi.fn();
  const stepForward = vi.fn();
  const onSelect = vi.fn();
  const onFill = vi.fn();
  const props = {
    labId: "/console-test/", prompts, busy: false, onAsk, onFill,
    agent: <Agent turns={turns} />, shellBar: { brand: { mark: "CT", name: "Console test" } },
    layoutProps: { onStartOver: vi.fn(), evidence: <aside data-testid="details-evidence">Evidence</aside> }, details: (slot) => <main data-testid="unchanged-details">Unchanged details{slot}</main>,
    run: { hops, shown: hops, live: { shown: hops, done: true, playing: false, stepForward }, selected: null, onSelect, onClose: vi.fn(), JsonView: Json, mode: "mock", runKey: "run-one" },
    ...overrides,
  };
  const viewRun = props.run;
  const stepEnabled = nextConsoleStep({ hops: viewRun.hops, live: viewRun.live });
  const steppedAgent = props.composerStep ? <AgentColumn agent={{ name: "Step agent" }} composer={{ kind: "chat", value: "draft", onChange: vi.fn(), onSubmit: onAsk, step: { disabled: !stepEnabled, onStep: () => { if (stepEnabled) viewRun.live.stepForward(); }, title: stepEnabled ? "Reveal one entry from the current run; sends nothing" : viewRun.live?.held ? "The current step is held; answer its approval before revealing another entry" : "Available while an existing run is paused with another entry to reveal" } }} /> : props.agent;
  delete props.composerStep;
  return { ...props, onAsk, onFill, stepForward, onSelect, result: render(<ConsoleViews {...props} agent={steppedAgent} />) };
}
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); media.compact = false; media.phone = false; media.reduced = true;
  rf.fitView.mockClear(); rf.setViewport.mockClear(); rf.remeasure.mockClear(); rf.getNodes = () => [];
  window.history.replaceState(null, "", "/console-test/");
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("29.1-29.3: one persistent agent, Console default, one shell", () => {
  test("Console uses A2A's light Ping Identity shell; Details keeps the standard brand", () => {
    fixture();
    expect(screen.getByTestId("shell-bar")).toHaveClass("shell-bar--console");
    const logo = screen.getByRole("img", { name: "Ping Identity" });
    expect(logo.getAttribute("src")).toBe("./branding/ping-identity.svg");
    expect(logo.src).toBe("http://localhost:3000/console-test/branding/ping-identity.svg");
    expect(logo.src).not.toBe("http://localhost:3000/branding/ping-identity.svg");
    const shellCss = readFileSync(join(process.cwd(), "src/top-menu/top-menu.css"), "utf8");
    // This stays light under dark themes and fixes --on-box locally: the shared dark header cannot leak through.
    expect(shellCss).toMatch(/--on-box: var\(--console-shell-text\);/);
    expect(shellCss).toMatch(/\.shell-bar--console \.top-menu__row \.seg button\[aria-disabled\]:not\(\[aria-disabled="false"\]\) \{ opacity: 1; background: var\(--on-accent\); color: var\(--on-box\); \}/);
    expect(shellCss).toMatch(/\.shell-bar--console \.top-menu__row \.tbtn\s*\{\s*color: var\(--on-box\);/);
    expect(shellCss).not.toMatch(/\.shell-bar--console \.top-menu__row \.seg button\[aria-pressed="true"\] \{ color: var\(--text\);/);
    expect(shellCss).toMatch(/\.shell-bar--console \.top-menu__row \.tbtn \.ic\s*\{\s*color: var\(--on-box\);/);
    expect(screen.queryByText("Console test")).toBeNull();
    expect(readFileSync(join(process.cwd(), "src/top-menu/top-menu.css"), "utf8")).toContain(".shell-bar.shell-bar--std.shell-bar--console");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("shell-bar")).not.toHaveClass("shell-bar--console");
    expect(screen.queryByRole("img", { name: "Ping Identity" })).toBeNull();
    expect(screen.getByText("Console test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByRole("img", { name: "Ping Identity" })).toBeTruthy();
  });

  test("Console opens first, query overrides it, and the last view is remembered per lab", () => {
    expect(startConsoleViewOf("/console-test/", undefined, "")).toBe("console");
    expect(startConsoleViewOf("/console-test/", undefined, "?details=1")).toBe("details");
    expect(startConsoleViewOf("/console-test/", undefined, "?story=1")).toBe("details");
    expect(startConsoleViewOf("/console-test/", undefined, "?story=0")).toBe("console");
    for (const search of ["?classic=1", "?full=1", "?consumer=1", "?site=1"]) expect(startConsoleViewOf("/console-test/", undefined, search)).toBe("console");
    sessionStorage.setItem("agentRun.console:/console-test/", "details");
    expect(startConsoleViewOf("/other-lab/", undefined, "")).toBe("console");
    expect(startConsoleViewOf("/console-test/", undefined, "")).toBe("details");
    for (const env of ["classic", "full", "consumer", "site"]) {
      expect(startConsoleViewOf(`/query-${env}/`, env, "?details")).toBe("details");
      expect(startConsoleViewOf(`/story-${env}/`, env, "?story=1")).toBe("details");
      expect(startConsoleViewOf(`/console-${env}/`, "details", `?${env}`)).toBe("console");
      sessionStorage.setItem(`agentRun.console:/saved-${env}/`, "details");
      expect(startConsoleViewOf(`/saved-${env}/`, env, "")).toBe("details");
    }
    sessionStorage.clear();
    expect(startConsoleViewOf("/console-test/", "classic", "")).toBe("console");
    sessionStorage.setItem("agentRun.console:/console-test/", "classic");
    expect(startConsoleViewOf("/console-test/", undefined, "")).toBe("console");
  });

  test("Show details and back preserve the agent and draft; only Details offers the outer Story control", () => {
    const f = fixture({ shellBar: {
      brand: { mark: "CT", name: "Console test" },
      demoStory: { value: "demo", onChange: vi.fn() },
    } });
    const draft = screen.getByLabelText("Persistent draft");
    fireEvent.change(draft, { target: { value: "keep this unfinished draft" } });
    expect(document.querySelector('[data-testid="shell-bar"')).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Classic view" })).toBeNull();
    expect(screen.queryByTestId("story-toggle-demo")).toBeNull();
    expect(screen.queryByText("Not rendered by ConsoleViews.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("unchanged-details")).toBeTruthy();
    expect(screen.getByTestId("story-toggle-demo")).toBeInTheDocument();
    expect(screen.getByLabelText("Persistent draft")).toBe(draft);
    expect(draft.value).toBe("keep this unfinished draft");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(draft.value).toBe("keep this unfinished draft");
    expect(f.onAsk).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem("agentRun.console:/console-test/"))).toBe("console");
  });

  test("an external shell preserves its own controls and never nests its emitted destination switches", async () => {
    function ExternalShell() {
      const [current, setCurrent] = useState({ view: "console", extra: null });
      const [story, setStory] = useState("demo");
      const [locked, setLocked] = useState(false);
      const onViewChange = useCallback((view, extra) => setCurrent({ view, extra }), []);
      const labExtra = useMemo(() => ({ node: <button onClick={() => setLocked((v) => !v)}>Lab control {locked ? "locked" : "open"}</button>, sheet: <span>Phone lab control {locked ? "locked" : "open"}</span> }), [locked]);
      const demoStory = { value: story, onChange: setStory, disabledReason: locked ? "Lab workflow locked Story" : undefined };
      return <><ShellBar extra={{ node: <>{labExtra.node}{current.extra?.node}</>, sheet: <>{labExtra.sheet}{current.extra?.sheet}</> }} brand={{ mark: "CT", name: "External Console test" }} demoStory={current.view === "details" ? demoStory : undefined} />
        <ConsoleViews externalHeader onViewChange={onViewChange} labId="/external-console/" prompts={[]} agent={<Agent turns={[]} />}
          shellBar={{ brand: { mark: "CT", name: "External Console test" } }} layoutProps={{ onStartOver: vi.fn(), evidence: <aside>Evidence</aside> }}
          details={(slot) => <main data-testid="unchanged-details">Unchanged details{slot}</main>} run={{ hops: [], shown: [], mode: "mock", JsonView: Json }} /> </>;
    }
    render(<ExternalShell />);
    expect(document.querySelectorAll('[data-testid="shell-bar"]').length).toBe(1);
    expect(await screen.findByRole("button", { name: "Lab control open" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    expect(screen.getByText("Phone lab control open")).toBeTruthy();
    expect(screen.queryByTestId("story-toggle-demo")).toBeNull();
    screen.getByTestId("extra-view-switch-sheet").focus();
    fireEvent.click(screen.getByTestId("extra-view-switch-sheet"));
    expect(screen.queryByTestId("menu-sheet")).toBeNull();
    expect(screen.getByRole("button", { name: "Menu" })).toHaveFocus();
    expect(await screen.findByTestId("unchanged-details")).toBeTruthy();
    await screen.findByRole("button", { name: "Console view" });
    expect(document.querySelectorAll('[data-testid="shell-bar"]').length).toBe(1);
    expect(screen.queryByRole("button", { name: "Show details" })).toBeNull();
    expect(screen.getByRole("button", { name: "Console view" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("story-toggle-story"));
    expect(screen.getByTestId("story-toggle-story")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getAllByRole("button", { name: "Lab control open" })[0]);
    expect(screen.getByRole("button", { name: "Lab control locked" })).toBeTruthy();
    expect(screen.getByTestId("story-toggle-story")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("story-toggle-story")).toHaveAttribute("title", "Lab workflow locked Story");
    expect(screen.queryByRole("button", { name: "Show details" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByTestId("extra-view-switch-sheet"));
    expect(screen.queryByTestId("menu-sheet")).toBeNull();
    await screen.findByRole("button", { name: "Show details" });
    expect(screen.queryByRole("button", { name: "Console view" })).toBeNull();
    expect(screen.queryByTestId("story-toggle-demo")).toBeNull();
    expect(screen.getByRole("button", { name: "Lab control locked" })).toBeTruthy();
  });

  test("the unchanged Details page's AgentSlot receives the persistent agent AND its run layout", () => {
    fixture({ details: <main data-testid="slot-details"><AgentSlot /></main>, layoutProps: { evidence: <aside data-testid="details-evidence">Evidence</aside> } });
    const agent = screen.getByTestId("one-agent");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    const page = screen.getByTestId("slot-details");
    expect(within(page).getByTestId("one-agent")).toBe(agent);
    expect(within(page).getByTestId("agent-run")).toContainElement(agent);
    expect(within(page).getByTestId("details-evidence")).toBeTruthy();
    expect(within(page).getByTestId("agent-split").getAttribute("aria-label")).toBe("Agent column width");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("one-agent")).toBe(agent);
  });

  test("legacy element Details wrapper receives one full persistent placement layout", () => {
    const legacy = <main data-testid="legacy-details"><AgentSlot /></main>;
    fixture({ details: legacy });
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getAllByTestId("agent-run")).toHaveLength(1);
    expect(screen.getAllByTestId("agent-split")).toHaveLength(1);
    expect(screen.getByTestId("details-evidence")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getAllByTestId("agent-run")).toHaveLength(1);
    expect(screen.queryByTestId("details-evidence")).toBeNull();
  });

  test.each([
    ["at the root", <AgentRunLayout agent={<AgentSlot />} />],
    ["inside a wrapper", <main><AgentRunLayout agent={<AgentSlot />} /></main>],
  ])("an element that already owns a whole layout %s is refused instead of nesting placement controllers", (_where, invalid) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => fixture({ details: invalid })).toThrow(/must wrap <AgentSlot/);
  });

  test("a saved Details width cannot constrain Console Chat at desktop widths", () => {
    // The sized Details selector has three classes, an attribute and two :not()s. Console must outrank it,
    // including its flex basis; width alone would leave the saved basis constraining the grid item.
    const consoleCss = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
    const sized = ".console-view .work[data-agent-sized] .agentcol:not(.agentcol--floating):not(.agentcol--window)";
    expect(consoleCss).toContain(`${sized} { flex: 1 1 auto; width: 100%; max-width: 100%;`);
    // The saved docked geometry must not turn a shared floating/windowed agent back into a static block.
    expect(consoleCss).toContain(".console-view .agentcol:not(.agentcol--floating):not(.agentcol--window) { position: static; width: 100%; height: 100%; }");
    expect(consoleCss).not.toMatch(/\.console-view \.agentcol \{ position: static/);
  });

  test("the reserved fourth track is a gap and seven tracks fit the grid's inner content box", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    // React emits an empty attribute for the desktop tracks and omits it in compact mode.
    expect(css).toContain(".console-grid[data-seven-tracks=\"\"] > .console-trace { grid-column: 5; }");
    expect(css).toContain(".console-grid[data-seven-tracks=\"\"] > .console-tokens { grid-column: 7; }");
    expect(css).toContain(".console-grid > .console-chat, .console-grid > .console-trace, .console-grid > .console-tokens { border-left: 1px solid var(--console-border); }");
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    fixture();
    const grid = document.querySelector(".console-grid");
    expect(grid.style.gridTemplateColumns).toBe("260px 12px minmax(240px, 3fr) 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)");
    expect(grid.querySelectorAll(":scope > section")).toHaveLength(4);
    expect(grid.querySelectorAll(":scope > .console-resize")).toHaveLength(2);
    expect(document.querySelector(".console-resize-spacer")).toBeNull();
  });

  test("the page width goes primarily to default Chat instead of a 1600px shell or the evidence minimums", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    expect(css.match(/\.console-view \{[\s\S]*?max-width: ([^;]+);/)?.[1]).toBe("none");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return this.classList.contains("console-grid") ? 2100 : 0; } });
    fixture();
    expect(document.querySelector(".console-grid").style.gridTemplateColumns)
      .toBe("260px 12px minmax(240px, 3fr) 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)");
  });

  test("Chat-only agent overrides never follow its shared host into Details, the phone sheet or outer Story", async () => {
    fixture({ composerStep: true });
    const host = await waitFor(() => {
      const attached = document.querySelector(".console-agent");
      expect(attached).not.toBeNull();
      return attached;
    });
    expect(host).toHaveClass("console-agent");
    expect(host).toHaveAttribute("data-flow", "console");
    const agent = screen.getByTestId("agent-column");
    // AgentSlot moves this same mounted agent outside the page's Console root.
    // The layout it is moved into must carry the scope, and surrender it in Details.
    expect(host.closest(".console-view")).toBe(screen.getByTestId("agent-run"));
    expect(screen.getByTestId("agent-run")).toHaveAttribute("data-flow", "console");
    expect(host.querySelector(".agentcol__dock").matches('[data-flow="console"] *')).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(host.closest(".console-view")).toBeNull();
    expect(screen.getByTestId("agent-run")).toHaveAttribute("data-flow", "details");
    expect(screen.getByTestId("agent-run")).not.toHaveClass("console-view");
    expect(host.querySelector(".agentcol__dock").matches('[data-flow="console"] *')).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(host.closest(".console-view")).toBe(screen.getByTestId("agent-run"));
    expect(host.closest(".work")).toBe(screen.getByTestId("agent-run"));
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(",").map((s) => s.trim()));
    const compact = selectors.filter((s) => s.includes('data-flow="console"'));
    expect(compact.length).toBeGreaterThan(30);
    // The same persistent host matches while Console and surrenders every Chat-only
    // rule in Details; the transparent wrapper and detached controls remain covered.
    expect(compact.every((s) => s.startsWith('[data-flow="console"]') || s.startsWith('.console-view [data-flow="console"]'))).toBe(true); // includes the moved host, phone-sheet detach and outer Story
    expect(selectors.filter((s) => /(^|\s)\.console-agent(?:\s|$|[:.[])/.test(s))).toEqual([".console-agent"]);
  });

  test("System dark uses the explicit Dark palette, including nested Chat and evidence", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const declarations = (selector) => {
      const rule = css.match(new RegExp(`${selector} \\{([^}]+)\\}`));
      expect(rule, `missing ${selector}`).toBeTruthy();
      return rule[1].replace(/\s+/g, " ").trim();
    };
    // Nothing outside the Console changes: System only follows the OS, Light always opts out, Dark always opts in.
    expect(declarations(':root:not\\(\\[data-theme="light"\\]\\) \\.console-view')).toBe(declarations(':root\\[data-theme="dark"\\] \\.console-view'));
    // Pale actor cards and luminous Console text must never mix. Both dark paths choose dark actor surfaces.
    expect(declarations(':root:not\\(\\[data-theme="light"\\]\\) \\.console-view \\.console-diagram \\.tp-node\\[data-console="true"\\]'))
      .toBe(declarations(':root\\[data-theme="dark"\\] \\.console-view \\.console-diagram \\.tp-node\\[data-console="true"\\]'));
    expect(declarations(':root\\[data-theme="dark"\\] \\.console-view \\.console-diagram \\.tp-node\\[data-console="true"\\]'))
      .toContain("--console-actor-fill: #1b3450");
    // Pop-outs live beside the Console so they must read the shell palette, not inherit .console-view aliases.
    const modalPalette = css.match(/\/\* The modal is a sibling[\s\S]*?\.console-modal \{([^}]+)\}/)?.[1].replace(/\s+/g, " ").trim();
    expect(modalPalette).toContain('--console-card: var(--surface)');
    expect(modalPalette).toContain('--console-text: var(--text)');
    expect(css).not.toContain('--console-text: initial');
  });

  test("Console removes Start over and fold controls but Details retains the same persistent agent and recovery controls", () => {
    fixture({ agent: <AgentColumn agent={{ name: "Recovery agent" }} composer={{ kind: "chat", onSubmit: vi.fn() }} /> });
    // jsdom has no ancestor layout or visibility inheritance; read the Console-scoped declaration explicitly.
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    expect(css).toMatch(/\[data-flow="console"][^{]*\.agentcol__startover,\n[\s\S]*?\{ display: none; \}/);
    expect(css).toMatch(/\[data-flow="console"][^{]*\.agentcol__fold \{ display: none; \}/);
    expect(screen.queryByTestId("start-over")).toBeNull();
    expect(screen.queryByTestId("agent-status")).toBeNull();
    expect(screen.getByTestId("agent-column")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.queryByTestId("start-over")).toBeNull(); // current details Start over is the Top Menu Reset
    const fold = screen.getByRole("button", { name: "Fold the agent" });
    expect(fold).toBeVisible();
    fireEvent.click(fold);
    const restore = screen.getByRole("button", { name: /Show the agent — Recovery agent/ });
    expect(restore).toBeInTheDocument();
    const agent = screen.getByTestId("agent-column");
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("agent-column")).toBe(agent);
    expect(agent).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("composer-input")).toBeInTheDocument();
    expect(localStorage.getItem("agent-run.folded:/console-test/")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByRole("button", { name: /Show the agent — Recovery agent/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Show the agent — Recovery agent/ }));
    expect(agent).not.toHaveAttribute("hidden");
  });
});

describe("Console optional props, held runs and neutral actors", () => {
  test("omitted prompt, shell and layout props render a usable empty Console", () => {
    const ask = vi.fn();
    expect(() => render(<ConsoleViews labId="optional-console" onAsk={ask} agent={<Agent turns={[]} />} run={{ hops: [], shown: [] }} details={<main />} />)).not.toThrow();
    expect(screen.getByTestId("console-no-prompts")).toHaveTextContent("Type a message in Chat instead.");
    expect(screen.getByTestId("one-agent")).toBeInTheDocument();
  });
  test("a held approval blocks a new preset even when the lab is not busy; answering resumes presets", () => {
    const held = { ...hops[1], n: 2, verdict: "held", title: "Approval needed" };
    const alreadyRecorded = [hops[0]];
    const f = fixture({ busy: false, run: { hops: [...alreadyRecorded, held], shown: [...alreadyRecorded, held], live: { shown: [...alreadyRecorded, held], done: false, playing: false, held: true }, mode: "mock", runKey: "held-run" } });
    const preset = screen.getByTestId("console-prompt-order");
    expect(preset).toHaveAttribute("aria-disabled", "true");
    expect(preset).toHaveAttribute("title", "Answer the pending approval before starting another run");
    fireEvent.click(preset);
    expect(f.onAsk).not.toHaveBeenCalled();
    f.result.rerender(<ConsoleViews {...f} run={{ ...f.run, live: { ...f.run.live, done: true, held: false } }} />);
    fireEvent.click(preset);
    expect(f.onAsk).toHaveBeenCalledOnce();
  });
  test("the diagram retains its supplied actors in the resizable canvas before a run", () => {
    fixture({ graph: { nodes: [{ id: "agent", label: "Travel agent" }], edges: [] }, run: { hops: [], shown: [], live: { shown: [], done: true, playing: false } } });
    expect(screen.getByTestId("console-diagram-canvas")).toContainElement(screen.getByRole("button", { name: "Travel agent: show details" }));
  });

  test("a supplied graph draws its neutral default before a run, after Start over and across mode changes", () => {
    const graph = {
      nodes: [{ id: "browser", label: "Customer" }, { id: "agent", label: "Travel agent" }, { id: "idp", label: "Sign-in service" }, { id: "api", label: "Trips service" }],
      edges: [
        { source: "browser", target: "agent" },
        { source: "agent", target: "idp" },
        { source: "agent", target: "api" },
      ],
    };
    const f = fixture({ graph, run: { hops: [], shown: [], live: { shown: [], done: true, playing: false }, mode: "mock", runKey: "before" } });
    const expectNeutral = () => {
      expect(screen.queryByTestId("topology-empty")).toBeNull();
      expect(screen.getByTestId("console-empty-run")).toHaveTextContent("Only the steps the run actually reports");
      expect(screen.getByTestId("console-nodes")).toHaveTextContent("browser:0,0:idle");
      expect(screen.getByTestId("console-nodes")).toHaveTextContent("api:720,0:idle");
      expect(screen.getByRole("button", { name: "Travel agent: show details" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Trips service: show details" })).toBeInTheDocument();
      expect(screen.getByTestId("console-edges")).toHaveTextContent("h-1");
      expect(screen.getByTestId("console-edges")).toHaveTextContent("h-3");
      expect(screen.getByTestId("console-edges")).toHaveTextContent("tp-edge--future");
      expect(screen.getByTestId("console-edges")).not.toHaveTextContent(/tp-edge--now|tp-edge--deny/);
      expect(screen.queryByText(/1\. |2\. |Ask$|Push$|Token$/)).toBeNull();
      expect(screen.queryByTestId("console-progress-status")).toBeNull();
      expect(screen.getByTestId("tokens-empty")).toHaveTextContent("No token has been carried yet");
      for (const id of ["1", "2", "3"]) expect(screen.getByTestId(`dk-label-h-${id}`)).toHaveAttribute("data-state", "pending");
      expect(screen.getByTestId("console-edges")).not.toHaveTextContent(/undefined/);
      expect(document.querySelectorAll('[data-testid^="dk-label-h"][data-state="complete"]')).toHaveLength(0);
      expect(document.querySelectorAll('[data-testid^="tp-node-"][data-state="deny"]')).toHaveLength(0);
    };
    expectNeutral();
    f.result.rerender(<ConsoleViews {...f} run={{ ...f.run, runKey: "reset", mode: "real" }} />);
    expectNeutral();
  });

  test("actor-only and self-edge supplied graphs keep every actor neutral before a run", () => {
    for (const edges of [[], [{ source: "agent", target: "agent" }]]) {
      fixture({ graph: { nodes: [{ id: "browser", label: "Customer" }, { id: "agent", label: "One agent" }], edges }, run: { hops: [], shown: [], live: { shown: [], done: true, playing: false }, mode: "mock", runKey: "actors-only" } });
      expect(screen.queryByTestId("topology-empty")).toBeNull();
      expect(screen.getByRole("button", { name: "Customer: show details" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "One agent: show details" })).toBeInTheDocument();
      expect(screen.getByTestId("console-nodes")).toHaveTextContent("browser:0,0:idle");
      expect(screen.getByTestId("console-nodes")).toHaveTextContent("agent:240,0:idle");
      expect(screen.getByTestId("console-edges")).toBeEmptyDOMElement();
      expect(screen.getByTestId("tokens-empty")).toHaveTextContent("No token has been carried yet");
      expect(screen.queryByTestId("console-progress-status")).toBeNull();
      cleanup();
    }
  });

  test("an expanded failed Activity row outranks the generic expanded-row success color", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const failed = css.match(/\.console-trace li\[data-verdict="deny"\], \.console-trace li\[data-verdict="error"\]([^{}]*)\{([^}]+)\}/);
    expect(failed).not.toBeNull();
    expect(failed[1]).toContain(', .console-trace__list > li[data-verdict="deny"]:has(details[open]), .console-trace__list > li[data-verdict="error"]:has(details[open]) ');
    expect(failed[2]).toMatch(/border-left-color:\s*var\(--console-guard\)/);
    fixture();
    fireEvent.click(screen.getByRole("button", { name: "Expand step 2" }));
    const row = document.querySelector('.console-trace li[data-verdict="deny"]');
    expect(row.querySelector("details").open).toBe(true);
  });

  test("generic actors use the registry and a supplied graph keeps its domain wording", () => {
    fixture();
    expect(screen.getByRole("button", { name: "Agent: show details" })).toBeInTheDocument();
    expect(within(screen.getByTestId("tp-node-agent")).getByRole("button")).toHaveTextContent("Agent");
    expect(screen.getByTestId("tp-node-agent").getAttribute("data-role")).toBe("The AI agent. It plans the call and asks the back end to run a tool for the customer.");
    expect(screen.queryByRole("button", { name: "Personal agent: show details" })).toBeNull();
    fixture({ run: { hops: [...hops, { n: 3, from: "agent", to: "api", kind: "poppy-session-call", verdict: "ok", title: "Call" }], shown: [], live: { shown: [], done: true, playing: false }, mode: "mock" }, graph: { nodes: [{ id: "browser" }, { id: "agent" }, { id: "api" }], edges: [] } });
    expect(screen.getByRole("button", { name: "Resource server: show details" })).toBeInTheDocument();
    cleanup();
    fixture({ graph: { nodes: [{ id: "browser", label: "Customer" }, { id: "agent", label: "Refund specialist", sub: "Acting for the customer" }, { id: "idp", label: "Sign-in service" }, { id: "api", label: "Orders service" }], edges: [] } });
    expect(screen.getByRole("button", { name: "Customer: show details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refund specialist: show details" })).toBeInTheDocument();
    expect(within(screen.getByTestId("tp-node-agent")).getByText("Acting for the customer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Orders service: show details" })).toBeInTheDocument();
  });
  test("the token pop-out forwards the run's expected actor", () => {
    const tokenHops = [{ ...hops[0], response: { body: { access_token: TOKEN } } }];
    const expectAct = vi.fn(() => true);
    fixture({ run: { hops: tokenHops, shown: tokenHops, live: { shown: tokenHops, done: true, playing: false }, selected: null, onSelect: vi.fn(), JsonView: Json, expectAct, mode: "real" } });
    fireEvent.click(screen.getByRole("button", { name: "Pop out token 1" }));
    expect(within(screen.getByRole("dialog")).getByTestId("tokens-detail-act")).toHaveTextContent("No act claim: this token should name the agent acting for the user, and it does not.");
    expect(expectAct).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String), raw: TOKEN }));
  });
});

// ConsumerViews' tab memory and Story are not a dependency of ConsoleViews. Keep the topology fit
// adapter and independent component tests covered by the other shared suites.
describe("required Console teaching", () => {
  test("a header, four steps, collapsed API guide and run-backed trace subtitles teach without changing evidence", () => {
    fixture({ intro: {
      title: "Poppy · Your personal agent", summary: "Your agent makes a signed request for you.",
      steps: [{ label: "You ask", text: "Tell Poppy what you need." }, { label: "Poppy calls", text: "The Company receives a signed request." }, { label: "Gateways check", text: "Each request passes policy." }, { label: "You inspect", text: "See the recorded evidence." }],
      apis: [{ term: "poppy.json", description: "The Company’s public connection instructions.", example: "GET https://company.example/.well-known/poppy.json" }, { term: "Poppy-Session", description: "Poppy’s signature on this request." }],
      help: { href: "#why", label: "More about Poppy" },
      step: (hop) => hop.kind === "sign-in" ? "Approve access on the identity provider’s own page." : undefined,
    } });
    expect(screen.getByRole("heading", { name: "Poppy · Your personal agent" })).toBeTruthy();
    expect(screen.getByText("Your agent makes a signed request for you.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "More about Poppy" }).getAttribute("href")).toBe("#why");
    expect(screen.getByText("The Company’s public connection instructions.")).not.toBeVisible();
    fireEvent.click(screen.getByText("Understand the APIs"));
    expect(screen.getByText("GET https://company.example/.well-known/poppy.json")).toBeVisible();
    expect(screen.getByText("The Company’s public connection instructions.")).toBeVisible();
    expect(screen.getByText("Poppy’s signature on this request.")).toBeVisible();
    const row = screen.getByTestId("console-trace-2");
    fireEvent.click(within(row).getByRole("button", { name: "Expand step 2: Approve access on the identity provider’s own page." }));
    fireEvent.click(within(row).getByRole("button", { name: "Response", exact: true }));
    expect(within(row).getByText(/access_denied/)).toBeTruthy();
  });
  test("a mounted composer retains its own editable draft across the filled-then-sent run", () => {
    const ask = vi.fn();
    const f = fixture({ agent: <MountedComposer onAsk={ask} /> });
    expect(f.onAsk).not.toHaveBeenCalled(); // Free typing uses this composer's existing Send engine only.
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "My own request" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith("My own request");
    expect(screen.getByTestId("composer-input")).toHaveValue("");
  });

  test("the complete teaching layer has neutral defaults; a preset fills the composer then sends once", async () => {
    const fill = vi.fn();
    const setDraft = { current: null };
    fill.mockImplementation((text) => setDraft.current?.(text));
    const f = fixture({ onFill: fill, agent: <MountedComposer onFill={setDraft} onAsk={vi.fn()} /> });
    expect(screen.getByRole("heading", { name: "Agent Console" })).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "How the agent works" })).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("Understand the APIs")).toBeInTheDocument();
    expect(document.querySelector(".console-api-guide").open).toBe(false);
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(fill).toHaveBeenCalledTimes(1);
    expect(fill).toHaveBeenCalledWith("Where is my order?");
    expect(f.onAsk).toHaveBeenCalledTimes(1);
    expect(f.onAsk).toHaveBeenCalledWith("Where is my order?");
    expect(fill.mock.invocationCallOrder[0]).toBeLessThan(f.onAsk.mock.invocationCallOrder[0]);
    expect(screen.getByTestId("composer-input")).toHaveValue("Where is my order?");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Type my own request" } });
    expect(f.onAsk).toHaveBeenCalledTimes(1);
  });
});

describe("Console route placement", () => {
  test("repeated or supplied phone operations retain automatic collision-avoiding placement", () => {
    const steps = [{ n: 1, kind: "poppy-discovery" }, { n: 2, kind: "poppy-session-call" }, { n: 3, kind: "poppy-session-call" }];
    const first = phoneLabelAt(steps[1], steps, false, true);
    const second = phoneLabelAt(steps[2], steps, false, true);
    expect(first).toBeUndefined();
    expect(second).toBeUndefined();
    expect(phoneLabelAt(steps[1], steps, true, true)).toBeUndefined();
    expect(phoneLabelAt(steps[0], steps, false, true)).toEqual({ x: 286, y: 74 });
    expect(phoneLabelAt(steps[0], steps)).toBeUndefined();
  });

  test("Poppy-only phone detours and actor names are opt-in; generic two-actor routes do not change", () => {
    const reply = { n: 1, kind: "agent-reply", from: "agent", to: "browser" };
    const signIn = { n: 2, kind: "redirect-sign-in", from: "browser", to: "idp" };
    expect(consoleRoute(reply, true, [reply], true)).toEqual({ s: "l", t: "r", straight: true });
    const ordinary = [{ n: 1, kind: "request", from: "agent", to: "browser" }, reply];
    expect(consoleRoute(reply, true, ordinary, true)).toEqual({ s: "l", t: "r", straight: true }); // Existing named route ordering wins.
    expect(consoleRoute(reply, true, [reply], true, true)).toEqual({ s: "t", t: "t", sag: 68 });
    expect(consoleRoute(signIn, true, [signIn], true, true)).toEqual({ s: "l", t: "l", sag: 72 });
    // Canonical already had these named routes; the flag adds the phone detours, not a new generic map.
    const named = [
      { hop: { n: 3, kind: "poppy-session-call", from: "agent", to: "api" }, route: { s: "r", t: "r", sag: 16 } },
      { hop: { n: 4, kind: "par", from: "agent", to: "idp" }, route: { s: "l", t: "r", straight: true } },
    ];
    for (const { hop, route } of named) {
      expect(consoleRoute(hop, true, [hop], true)).toEqual(route);
      expect(consoleRoute(hop, true, [hop], true, true)).toEqual(route);
    }
    expect(consoleRoute(reply, true, [reply, signIn], true, true)).toEqual({ s: "t", t: "t", sag: 68 });
    expect(consoleRoute(ordinary[1], true, ordinary, true)).toEqual({ s: "l", t: "r", straight: true });
    expect(consoleRoute(ordinary[1], true, ordinary, true, true)).toEqual({ s: "t", t: "t", sag: 68 });
    expect(consoleRoute(signIn, true, [reply, signIn], true, true)).toEqual({ s: "l", t: "l", sag: 72 });
    const generic = [
      { n: 1, kind: "request", from: "agent", to: "api" },
      { n: 2, kind: "response", from: "api", to: "agent" },
      { n: 3, kind: "request", from: "agent", to: "api" },
      { n: 4, kind: "response", from: "api", to: "agent" },
    ];
    for (const steps of [generic, generic.map((hop, index) => ({ ...hop, n: index + 11 }))]) {
      const before = steps.map((hop) => consoleRoute(hop, true, steps));
      expect(steps.map((hop) => consoleRoute(hop, true, steps, false, true))).toEqual(before);
      expect(new Set(before.map((route) => `${route.s}>${route.t}:${route.sag}`)).size).toBe(4);
    }
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    expect(css).toMatch(/\.console-intro__head \{\s*grid-area: intro;/);
    expect(css).toMatch(/\.console-journey \{\s*grid-area: journey;/);
    expect(css).toMatch(/\.console-summary \{\s*grid-area: summary;/);
    expect(css).toMatch(/\.console-api-guide \{\s*grid-area: guide;/);
  });

  test("Poppy's actor captions and phone detours require the ConsoleViews opt-in", () => {
    const steps = [
      { n: 1, kind: "prompt", from: "browser", to: "agent", title: "Ask" },
      { n: 2, kind: "redirect-sign-in", from: "browser", to: "idp", title: "Sign in" },
      { n: 3, kind: "agent-reply", from: "agent", to: "browser", title: "Answer" },
    ];
    const run = { hops: steps, shown: steps, live: { shown: steps, done: true, playing: false }, JsonView: Json, mode: "mock" };
    media.compact = true;
    media.phone = true;
    fixture({ run });
    expect(screen.getByRole("button", { name: "Browser: show details" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "You: show details" })).toBeNull();
    expect(screen.getByTestId("console-edges").textContent).not.toContain("h3:s-t>t-t:68");
    cleanup();
    fixture({ run, poppyFlow: true });
    expect(screen.getAllByTestId("dk-label-h3")[0]).toHaveTextContent("Answer");
    expect(phoneLabelAt(steps[2], steps, false, true)).toEqual({ x: 130, y: -58 });
    expect(screen.getByRole("button", { name: "You: show details" })).toBeInTheDocument();
    expect(screen.getByTestId("tp-node-agent")).toHaveAttribute("data-role", "Poppy · your agent");
    expect(screen.getByTestId("console-edges").textContent).toContain("h2:s-l>t-l:72");
    expect(screen.getByTestId("console-edges").textContent).toContain("h3:s-t>t-t:68");
  });

  test("a desktop contract keeps the whole teaching intro compact without hiding any copy", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const compact = css.match(/@media \(min-width: 1101px\) \{([\s\S]*?)\n\}/)?.[1] || "";
    expect(compact).toContain('grid-template-areas: "intro intro" "journey journey" "summary guide"');
    expect(compact).toContain("grid-template-columns: minmax(0, 1fr) minmax(300px, .75fr)");
    expect(compact).toContain(".console-journey { grid-area: journey; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 8px; }");
    expect(compact).toContain("font-size: 24px");
    expect(compact).toContain(".console-summary, .console-api-guide { align-self: start; margin: 0; border: 0; padding: 0; }");
    expect(css).not.toMatch(/\.console-journey span\s*\{[^}]*display:\s*none/);
  });
});

describe("Console flow, details and adjustable working widths", () => {
  test("Poppy's approved request-flow geometry requires the opt-in; defaults stay balanced", () => {
    const cast = ["browser", "agent", "idp", "api"];
    expect(compactConsoleLayout(cast, false, false, true)).toEqual({
      browser: { x: 0, y: 0 }, agent: { x: 300, y: 0 }, api: { x: 600, y: 0 }, idp: { x: 225, y: 170 },
    });
    expect(compactConsoleLayout(cast)).toEqual({
      browser: { x: 0, y: 0 }, agent: { x: 240, y: 0 }, idp: { x: 480, y: 0 }, api: { x: 720, y: 0 },
    });
  });

  test("the expanded agent passport stays readable instead of inheriting the collapsed actor width", () => {
    fixture();
    const actor = screen.getByTestId("tp-node-agent");
    fireEvent.click(within(actor).getByRole("button", { name: "Agent: show details" }));
    expect(actor).toHaveClass("dk-open");
    expect(actor.getAttribute("data-role")).toBe("The AI agent. It plans the call and asks the back end to run a tool for the customer.");
    expect(actor).toContainElement(screen.getByTestId("node-passport"));
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const selector = ".console-diagram .tp-node[data-console=\"true\"].dk-open";
    const desktop = css.match(new RegExp(`${selector.replaceAll("[", "\\[").replaceAll("]", "\\]")} \\{([^}]+)\\}`))?.[1] || "";
    expect(desktop).toContain("width: 300px");
    expect(desktop).toContain("max-width: 300px");
    const phone = css.slice(css.indexOf("@media (max-width: 600px) {")).split("@media (min-width: 1181px)")[0];
    const narrow = phone.match(new RegExp(`${selector.replaceAll("[", "\\[").replaceAll("]", "\\]")} \\{([^}]+)\\}`))?.[1] || "";
    expect(narrow).toContain("max-width: 300px");
    expect(narrow).toContain("padding: 10px 14px");
  });

  test("the legend distinguishes pending and revealed states and adds stopped or held states only from those records", () => {
    expect(consoleLegend([])).toEqual([{ id: "pending", label: "Not yet revealed" }]);
    expect(consoleLegend([hops[0]]).map((item) => item.id)).toEqual(["pending", "complete"]);
    const stopped = { ...hops[1], verdict: "deny" };
    const held = { ...hops[1], verdict: "held" };
    expect(consoleLegend([stopped]).map((item) => item.id)).toContain("refused");
    expect(consoleLegend([held]).map((item) => item.id)).toContain("held");
    expect(consoleLegend([held]).map((item) => item.id)).not.toContain("refused");
    fixture();
    fireEvent.click(screen.getByText("How to read this request flow"));
    const legend = screen.getByLabelText("Request flow legend");
    expect(within(legend).getByText("Not yet revealed")).toHaveAttribute("data-kind", "pending");
    expect(within(legend).getByText("Revealed / completed")).toHaveAttribute("data-kind", "complete");
    expect(within(legend).getByText("Refused")).toHaveAttribute("data-kind", "refused");
    expect(within(legend).queryByText("Approval / waiting")).toBeNull();
  });

  test("generic compact runs keep short labels and distinct measured request/response corridors", () => {
    const steps = [
      { n: 1, kind: "request", from: "agent", to: "mcp", title: "MCP client sends MCP server an MCP message", label: "initialize" },
      { n: 2, kind: "response", from: "mcp", to: "agent", title: "MCP server answers MCP client", label: "Response" },
      { n: 3, kind: "request", from: "agent", to: "mcp", title: "MCP client sends MCP server an MCP message", label: "tools/list" },
      { n: 4, kind: "response", from: "mcp", to: "agent", title: "MCP server answers MCP client", label: "Response" },
      { n: 5, kind: "request", from: "agent", to: "mcp", title: "MCP client sends MCP server an MCP message", label: "tools/call" },
      { n: 6, kind: "response", from: "mcp", to: "agent", title: "MCP server answers MCP client", label: "Response" },
    ];
    expect(steps.map((hop) => diagramCaption(hop, true))).toEqual(["initialize", "Response", "tools/list", "Response", "tools/call", "Response"]);
    expect(diagramCaption({ kind: "sign-in", title: "Consent", label: "alex.morgan lets concierge-agent act for them" })).toBe("Consent");
    expect(diagramCaption({ kind: "request", title: "A meaningful fallback" })).toBe("A meaningful fallback");
    expect(diagramCaption({ kind: "prompt", title: "A long prompt title", label: "Not used" })).toBe("Ask");
    const drawnBeforeSixth = steps.slice(0, 5);
    const routes = steps.map((hop) => consoleRoute(hop, true, steps.slice(0, hop.n)));
    expect(new Set(routes.map((route) => `${route.s}>${route.t}:${route.sag}`)).size).toBe(steps.length);
    // Cloned hops never depend on object identity; an unrevealed seventh hop cannot alter geometry.
    steps.forEach((hop, i) => expect(consoleRoute({ ...hop }, true, [...drawnBeforeSixth, hop])).toEqual(routes[i]));
    expect(consoleRoute(steps[4], true, drawnBeforeSixth)).toEqual(routes[4]);
    const poppy = { n: 1, kind: "poppy-session-call", from: "agent", to: "api", title: "Signed call" };
    expect(consoleRoute(poppy, true, [poppy], false, true)).toEqual({ s: "r", t: "r", sag: 60 });
    for (const route of routes) {
      expect(route.straight).not.toBe(true);
      expect(compactRouteClear(route, { x: 0, y: 0 }, { x: 200, y: 0 }, { width: 150, height: 58.25 }, [{ x: 0, y: 0 }, { x: 200, y: 0 }])).toBe(true);
    }
    expect(consoleRoute({ kind: "request", from: "agent", to: "api" }, true, [])).toBeNull();
    expect(consoleRoute({ kind: "prompt", from: "browser", to: "agent" }, true, [])).toEqual({ s: "r", t: "l", straight: true });
    fixture({ graph: {
      nodes: [{ id: "agent", label: "Acme agent" }, { id: "mcp", label: "Domain server" }],
      edges: [{ source: "agent", target: "mcp", id: "h1" }],
    }, run: fixtureRun({ hops: [steps[0]], shown: [steps[0]] }) });
    expect(screen.getByTestId("dk-label-h1")).toHaveTextContent("MCP client sends MCP server an MCP message");
    expect(screen.getByTestId("dk-label-h1")).not.toHaveTextContent("initialize");
  });

  test("a phone reflows Poppy's four actors into two aligned rows with bounded call corridors", () => {
    media.compact = true;
    media.phone = true;
    const steps = [
      { n: 1, kind: "prompt", from: "browser", to: "agent", verdict: "ok", title: "Ask" },
      { n: 2, kind: "poppy-discovery", from: "agent", to: "api", verdict: "ok", title: "Discover" },
      { n: 3, kind: "par", from: "agent", to: "idp", verdict: "ok", title: "Push" },
      { n: 4, kind: "redirect-sign-in", from: "browser", to: "idp", verdict: "ok", title: "Sign in" },
      { n: 5, kind: "code-exchange", from: "agent", to: "idp", verdict: "ok", title: "Token" },
      { n: 6, kind: "poppy-session-call", from: "agent", to: "api", verdict: "ok", title: "Signed call" },
      { n: 7, kind: "agent-reply", from: "agent", to: "browser", verdict: "ok", title: "Answer" },
    ];
    const mounted = fixture({ poppyFlow: true, run: { hops: steps, shown: steps, live: { shown: steps, done: true, playing: false }, selected: null, onSelect: vi.fn(), JsonView: Json, mode: "mock" } });
    expect(compactConsoleLayout(["browser", "agent", "idp", "api"], true, true, true)).toEqual({
      browser: { x: 0, y: 0 }, agent: { x: 140, y: 0 }, idp: { x: 0, y: 150 }, api: { x: 140, y: 150 },
    });
    expect(compactConsoleLayout(["browser", "agent", "gateway"], true, true)).toEqual({
      browser: { x: 0, y: 0 }, agent: { x: 200, y: 0 }, gateway: { x: 200, y: 170 },
    });
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("browser:0,0");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("agent:140,0");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("idp:0,150");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("api:140,150");
    expect(screen.getByTestId("console-edges")).toHaveTextContent("h2:s-r>t-r:16");
    expect(screen.getByTestId("console-edges")).toHaveTextContent("h6:s-r>t-r:24");
    expect(screen.getByTestId("console-edges")).toHaveTextContent("h7:s-t>t-t:68");
    const supplied = { ...mounted, graph: {
      nodes: [{ id: "browser", x: 0, y: 0 }, { id: "agent", x: 300, y: 0 }, { id: "gateway", x: 600, y: 0 }],
      edges: [{ id: "h1", source: "browser", target: "agent" }, { id: "h2", source: "agent", target: "gateway" }],
    } };
    mounted.result.rerender(<ConsoleViews {...supplied} />);
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("browser:0,0");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("agent:200,0");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("gateway:200,170");
    expect(screen.queryByTestId("inherited-zoom-controls")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Fit View" })).toHaveLength(1);
    const geometry = compactConsoleLayout(["browser", "agent", "idp", "api"], true, true, true);
    const tablet = compactConsoleLayout(["browser", "agent", "idp", "api"], true, false, true);
    expect(tablet).toEqual({
      browser: { x: 0, y: 0 }, agent: { x: 200, y: 0 }, idp: { x: 0, y: 150 }, api: { x: 200, y: 150 },
    });
    for (const stepsToCheck of [steps, steps.map((step) => ({ ...step, n: step.n + 7 }))]) {
      for (const hop of stepsToCheck) {
        const route = consoleRoute(hop, true, stepsToCheck, true, true) || { s: "r", t: "l" };
        const actors = Object.values(geometry).map((point) => ({ ...point, width: 140, height: 58.25 }));
        const at = (name) => ({ ...geometry[name], width: 140, height: 58.25 });
        expect(compactRouteClear(route, at(hop.from), at(hop.to), { width: 140, height: 58.25 }, actors), `${hop.kind} must miss every phone actor`).toBe(true);
      }
    }
    // The full seven-route loop above rejects route interiors crossing any actor, including
    // unrelated cards and bent endpoints that bounding-box-only fitting would miss.
    const atTablet = (name) => ({ ...tablet[name], width: 150, height: 58.25 });
    expect(compactRouteClear(consoleRoute({ kind: "code-exchange", from: "agent", to: "idp" }, true), atTablet("agent"), atTablet("idp"), { width: 150, height: 58.25 }, Object.values(tablet).map((point) => ({ ...point, width: 150, height: 58.25 }))), "the direct Token corridor is clear").toBe(true);
    expect(consoleRoute({ kind: "prompt", from: "browser", to: "agent" }, true)).toEqual({ s: "r", t: "l", straight: true });
    expect(consoleRoute({ kind: "agent-reply", from: "agent", to: "browser" }, true)).toEqual({ s: "l", t: "r", straight: true });
    expect(consoleRoute({ kind: "par", from: "agent", to: "idp" }, true)).toEqual({ s: "l", t: "r", straight: true });
    expect(consoleRoute({ kind: "code-exchange", from: "agent", to: "idp" }, true, steps)).toEqual({ s: "l", t: "t", straight: true });
  });

  test("the desktop diagram and Chat leave room for the composer while narrower views retain reading space", () => {
    fixture();
    expect(screen.getByRole("separator", { name: "Diagram height" })).toHaveAttribute("aria-valuenow", "280");
    expect(document.querySelector(".console-grid").style.getPropertyValue("--console-workspace-height")).toBe("420px");
    media.compact = true;
    cleanup();
    fixture();
    expect(screen.getByRole("separator", { name: "Diagram height" })).toHaveAttribute("aria-valuenow", "360");
    expect(screen.getByRole("separator", { name: "Resize Agent activity height" })).toHaveAttribute("aria-valuenow", "600");
  });

  test("an unchanged initial measurement still applies the first desktop template", () => {
    // Deliberately below the desktop threshold: the initializer alone must not accidentally pass this regression.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1180 : 0; });
    let notify;
    vi.stubGlobal("ResizeObserver", class { constructor(callback) { notify = callback; } observe() {} disconnect() {} });
    fixture();
    const grid = document.querySelector(".console-grid");
    expect(grid).toHaveAttribute("data-seven-tracks");
    expect(grid.style.gridTemplateColumns).toBe("260px 12px minmax(240px, 3fr) 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)");
    // The original symptom must exist before and after an identical size notification.
    act(() => { notify([]); });
    expect(grid).toHaveAttribute("data-seven-tracks");
    expect(grid.style.gridTemplateColumns).toBe("260px 12px minmax(240px, 3fr) 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)");
  });

  test("a direct resize through compact and stacked layouts keeps only row resizing active", async () => {
    const measured = { width: 1180 };
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? measured.width : 0; });
    // The suite supplies the media query through its FlowControls mock; exercise resizing through its window fallback.
    vi.stubGlobal("ResizeObserver", undefined);
    const resize = vi.spyOn(window, "addEventListener");
    const listener = () => resize.mock.calls.filter(([name, fn]) => name === "resize" && String(fn).includes("setTotal")).at(-1)?.[1]?.();
    media.compact = false;
    fixture();
    const chat = screen.getByRole("separator", { name: "Resize Chat and Agent activity" });
    const evidence = screen.getByRole("separator", { name: "Resize Agent activity and Token chain" });
    expect(document.querySelector(".console-grid")).toHaveAttribute("data-seven-tracks");
    expect(chat).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(chat, { key: "Home" });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(240);

    measured.width = 1068;
    await act(async () => { listener(); });
    await waitFor(() => expect(document.querySelector(".console-grid")).toHaveAttribute("data-seven-tracks"));
    expect(chat).toHaveAttribute("tabindex", "0");
    expect(evidence).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(chat, { key: "ArrowRight" });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(264);

    measured.width = 1034;
    media.compact = true;
    await act(async () => { listener(); });
    await waitFor(() => expect(chat).toHaveAttribute("tabindex", "-1"));
    expect(evidence).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(chat, { key: "ArrowLeft" });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(264);
    media.compact = false;
  });

  test("a narrower compact row keeps its panels and both splitters active", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1068 : 0; });
    fixture();
    expect(document.querySelector(".console-grid")).toHaveAttribute("data-seven-tracks");
    expect(document.querySelector(".console-grid").style.gridTemplateColumns).toBe("260px 12px minmax(240px, 3fr) 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)");
    expect(screen.getByRole("separator", { name: "Resize Chat and Agent activity" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("separator", { name: "Resize Agent activity and Token chain" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("region", { name: "Chat" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Agent activity" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Active Tokens" })).toBeInTheDocument();
  });

  test("stacked content removes the explicit tracks and disables both splitters", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1034 : 0; });
    media.compact = true;
    fixture();
    expect(document.querySelector(".console-grid")).not.toHaveAttribute("data-seven-tracks");
    expect(screen.getByRole("separator", { name: "Resize Chat and Agent activity", hidden: true })).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("separator", { name: "Resize Agent activity and Token chain", hidden: true })).toHaveAttribute("tabindex", "-1");
  });

  test("a saved Activity/Token split and a legacy split both survive a remount", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 2000 : 0; });
    localStorage.setItem("agentRun.console-widths:/console-test/", JSON.stringify({ chat: 520, share: 63 }));
    const f = fixture();
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Agent activity and Token chain" }), { key: "ArrowRight" });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).share).toBe(68);
    f.result.unmount();
    localStorage.setItem("agentRun.console-widths:/console-test/", JSON.stringify({ chat: 500, trace: 360, tokens: 240 }));
    fixture();
    expect(screen.getByRole("separator", { name: "Resize Agent activity and Token chain" })).toHaveAttribute("aria-valuenow", "60");
  });

  test("collapse controls point at the panel body they disclose", () => {
    fixture();
    const toggle = screen.getByRole("button", { name: "Collapse Agent activity" });
    expect(document.getElementById(toggle.getAttribute("aria-controls"))).toHaveClass("console-panel-body");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Expand Agent activity" })).toHaveAttribute("aria-expanded", "false");
  });
  test("React Flow hop labels and states come from the run, and only a revealed card selects its evidence", () => {
    const f = fixture({ run: { hops, shown: [hops[0]], live: { shown: [hops[0]], done: false, playing: false }, selected: 1, onSelect: vi.fn(), JsonView: Json, mode: "mock" } });
    expect(screen.getAllByTestId(/dk-label-h/)).toHaveLength(2);
    expect(screen.getByTestId("dk-label-h1")).toHaveAttribute("data-state", "complete");
    expect(screen.getByTestId("dk-label-h2")).toHaveAttribute("data-state", "pending");
    expect(screen.queryByRole("progressbar", { name: "Request progress" })).toBeNull();
    expect(screen.getByTestId("console-progress-status")).toHaveTextContent("Step 1 of 2 · Up next: Sign-in refused");
    expect(screen.getByTestId("topology-canvas")).toBeInTheDocument();
    expect(within(screen.getByTestId("dk-label-h2")).queryByRole("button")).toBeNull(); // An unrevealed route has no actionable label.
    expect(f.onSelect?.mock?.calls || []).toHaveLength(0);
    expect(f.run.onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("dk-label-h1"));
    expect(f.run.onSelect).toHaveBeenCalledWith(1);
  });

  test("progress distinguishes a completed run from a refused one without inventing a hop", () => {
    const successful = [{ ...hops[0], verdict: "ok" }];
    const f = fixture({ run: { hops: successful, shown: successful, live: { shown: successful, done: true, playing: false }, JsonView: Json, mode: "mock" } });
    expect(screen.getByTestId("console-progress-status")).toHaveTextContent("Run complete · 1 of 1 steps · Complete");
    f.result.unmount();
    fixture();
    expect(screen.getByTestId("console-progress-status")).toHaveTextContent("Run stopped at step 2 of 2 · Refused");
  });

  test("an issuer wait reports Waiting for you, never complete", () => {
    const waiting = [hops[0], { ...hops[1], verdict: "obligation" }];
    fixture({ run: { hops: waiting, shown: waiting, live: { shown: waiting, done: false, playing: false }, JsonView: Json, mode: "real" } });
    expect(screen.getByTestId("console-progress-status")).toHaveTextContent("Step 2 of 2 · Waiting for you");
  });

  test("a future hold does not pre-announce an approval wait", () => {
    const futureHeld = [hops[0], { ...hops[1], verdict: "held" }];
    fixture({ run: { hops: futureHeld, shown: [futureHeld[0]], live: { shown: [futureHeld[0]], done: false, playing: false }, JsonView: Json, mode: "mock" } });
    expect(screen.getByTestId("console-progress-status")).toHaveTextContent("Up next: Sign-in refused");
    expect(screen.getByTestId("console-progress-status")).not.toHaveTextContent("Waiting");
  });

  test("Console hides Show each step but Details retains the switch and conversation host", () => {
    const f = fixture({ agent: <AgentColumn agent={{ name: "Named agent" }} composer={{ kind: "chat", onSubmit: vi.fn() }} /> });
    const agent = screen.getByTestId("agent-column");
    expect(screen.queryByRole("switch", { name: "Show each step" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(screen.getByRole("switch", { name: "Show each step" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Show each step" }));
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(screen.getByTestId("agent-column")).toBe(agent);
    expect(screen.queryByRole("switch", { name: "Show each step" })).toBeNull();
    expect(f.onAsk).not.toHaveBeenCalled();
  });

  test("Chat and the shared evidence splitter resize from the keyboard; Preset prompts does not", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    const f = fixture();
    // Seven tracks remain, but A2A's pattern has one control between the two evidence panels.
    await waitFor(() => expect(document.querySelector(".console-grid").style.gridTemplateColumns).toBe("260px 12px minmax(240px, 3fr) 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)"));
    const chat = screen.getByRole("separator", { name: "Resize Chat and Agent activity" });
    const evidence = screen.getByRole("separator", { name: "Resize Agent activity and Token chain" });
    expect(screen.getAllByRole("separator").filter((e) => e.classList.contains("console-resize"))).toHaveLength(2);
    expect(document.querySelector(".console-prompts + .console-resize + .console-chat + .console-trace")).not.toBeNull();
    expect(document.querySelector(".console-trace + .console-evidence-splitter + .console-tokens")).not.toBeNull();
    fireEvent.keyDown(evidence, { key: "ArrowRight" });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).share).toBe(55);
    expect(document.querySelector(".console-grid").style.gridTemplateColumns).toContain("minmax(220px, 1.1fr) 12px minmax(220px, 0.9fr)");
    expect(evidence).toHaveAttribute("aria-valuetext", "55% Agent activity, 45% Token chain");
    fireEvent.keyDown(evidence, { key: "Home" });
    expect(evidence).toHaveAttribute("aria-valuenow", evidence.getAttribute("aria-valuemin"));
    fireEvent.keyDown(evidence, { key: "End" });
    expect(evidence).toHaveAttribute("aria-valuenow", evidence.getAttribute("aria-valuemax"));
    fireEvent.doubleClick(evidence);
    expect(evidence).toHaveAttribute("aria-valuenow", "50");
    expect(f.onAsk).not.toHaveBeenCalled();
    fireEvent.keyDown(chat, { key: "End" });
    expect(Number(chat.getAttribute("aria-valuenow")) + 260 + 220 + 220 + 36).toBeLessThanOrEqual(1400);
  });

  test("the Chat separator sets Chat's exact width and persists it without resizing the prompt rail", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    fixture();
    const splitter = screen.getByRole("separator", { name: "Resize Chat and Agent activity" });
    fireEvent.keyDown(splitter, { key: "Home" });
    expect(document.querySelector(".console-grid").style.gridTemplateColumns)
      .toBe("260px 12px 240px 12px minmax(220px, 1fr) 12px minmax(220px, 1fr)");
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(240);
    fireEvent.keyDown(splitter, { key: "ArrowRight", shiftKey: true });
    expect(splitter).toHaveAttribute("aria-valuenow", "336");
    expect(document.querySelector(".console-grid").style.gridTemplateColumns).toContain("260px 12px 336px 12px");
    expect(localStorage.getItem("agentRun.console-widths:/console-test/")).toContain('"chat":336');
    fireEvent.doubleClick(splitter);
    expect(document.querySelector(".console-grid").style.gridTemplateColumns).toContain("minmax(240px, 3fr)");
  });

  test("like A2A, the evidence separator follows its pointer and trades space between both panels", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    const realComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, ...args) => {
      const styles = realComputedStyle(element, ...args);
      return element.classList.contains("console-grid") ? new Proxy(styles, { get: (target, property) => property === "gridTemplateColumns" ? "260px 12px 580px 12px 260px 12px 260px" : Reflect.get(target, property, target) }) : styles;
    });
    const f = fixture();
    const splitter = screen.getByRole("separator", { name: "Resize Agent activity and Token chain" });
    splitter.setPointerCapture = vi.fn();
    fireEvent(splitter, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100 }));
    // A2A listens on the window: a captured drag keeps working after it leaves the handle.
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientX: 152 }));
    fireEvent.pointerUp(window);
    expect(splitter).toHaveAttribute("aria-valuenow", "60");
    expect(splitter).toHaveAttribute("aria-valuetext", "60% Agent activity, 40% Token chain");
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).share).toBe(60);
    fireEvent(splitter, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100 }));
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientX: 108 }));
    fireEvent.pointerUp(window);
    expect(splitter).toHaveAttribute("aria-valuenow", "51.54");
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).share).toBe(51.54);
    fireEvent.doubleClick(splitter);
    expect(splitter).toHaveAttribute("aria-valuenow", "50");
    expect(f.onAsk).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Activity and Active tokens resize vertically by keyboard and pointer, persist separately and collapse safely", () => {
    const f = fixture();
    const grid = document.querySelector(".console-grid");
    const trace = screen.getByRole("separator", { name: "Resize Agent activity height" });
    const tokens = screen.getByRole("separator", { name: "Resize Active Tokens height" });
    expect(trace).toHaveAttribute("aria-valuenow", "420");
    fireEvent.keyDown(trace, { key: "ArrowDown" });
    expect(trace).toHaveAttribute("aria-valuenow", "460");
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("460px");
    expect(screen.getByRole("region", { name: "Agent activity" }).style.getPropertyValue("--console-panel-height")).toBe("460px");
    expect(screen.getByRole("region", { name: "Active Tokens" }).style.getPropertyValue("--console-panel-height")).toBe("420px");
    expect(localStorage.getItem("agentRun.console-height:/console-test/:Agent activity")).toBe("460");
    fireEvent.keyDown(tokens, { key: "End" });
    expect(tokens).toHaveAttribute("aria-valuenow", "900");
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("900px");
    fireEvent.keyDown(tokens, { key: "Home" });
    expect(tokens).toHaveAttribute("aria-valuenow", "200");
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("460px");
    expect(screen.getByRole("region", { name: "Active Tokens" }).style.getPropertyValue("--console-panel-height")).toBe("200px");
    expect(screen.getByRole("region", { name: "Agent activity" }).style.getPropertyValue("--console-panel-height")).toBe("460px");
    trace.setPointerCapture = vi.fn();
    fireEvent(trace, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientY: 100 }));
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientY: 180 }));
    fireEvent.pointerUp(window);
    expect(trace).toHaveAttribute("aria-valuenow", "540");
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("540px");
    expect(screen.getByRole("region", { name: "Agent activity" }).style.getPropertyValue("--console-panel-height")).toBe("540px");
    expect(screen.getByRole("region", { name: "Active Tokens" }).style.getPropertyValue("--console-panel-height")).toBe("200px");
    fireEvent.doubleClick(trace);
    expect(trace).toHaveAttribute("aria-valuenow", "420");
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("420px");
    fireEvent.keyDown(trace, { key: "ArrowDown", shiftKey: true });
    expect(trace).toHaveAttribute("aria-valuenow", "500");
    fireEvent.click(screen.getByRole("button", { name: "Collapse Agent activity" }));
    expect(trace).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("one-agent")).toBeInTheDocument();
    fireEvent.keyDown(trace, { key: "ArrowDown" });
    expect(trace).toHaveAttribute("aria-valuenow", "500");
    fireEvent.click(screen.getByRole("button", { name: "Collapse Active Tokens" }));
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("44px");
    expect(screen.getByRole("region", { name: "Agent activity" }).getAttribute("data-collapsed")).toBe("true");
    expect(screen.getByRole("region", { name: "Active Tokens" }).getAttribute("data-collapsed")).toBe("true");
    expect(screen.getByRole("button", { name: "Expand Agent activity" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand Active Tokens" })).toBeInTheDocument();
    expect(f.onAsk).not.toHaveBeenCalled();
  });

  test("oversized parked content scrolls in its own slot without a fixed dock cap clipping Send or Jump to latest", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const base = readFileSync(join(process.cwd(), "src/agent-run/agent-run.css"), "utf8");
    // Keep the generic bounded dock for standalone agents and pop-out windows;
    // exclude only the two Console host shapes (which are not dock ancestors).
    expect(base).toContain('.agentcol__dock:not([data-flow="console"] *)');    expect(base).not.toMatch(/(^|\n)\s*\.agentcol__dock \{[^}]*max-height/);
    const workspace = css.match(/^\.console-grid \{([^}]*)\}/m)?.[1] || "";
    expect(workspace).toMatch(/height: var\(--console-workspace-height, var\(--console-row-height, 600px\)\)/);
    const rule = css.match(/\.console-view \[data-flow="console"\] \.agentcol__dock \{([^}]*)\}/)?.[1] || "";
    const body = css.match(/\.console-view \[data-flow="console"\] \.agentcol__body \{([^}]*)\}/)?.[1] || "";
    const parked = css.match(/\.console-view \[data-flow="console"\] \.agentcol__beat, \.console-view \[data-flow="console"\] \.agentcol__panel \{([^}]*)\}/)?.[1] || "";
    // Only the parked content is capped and scrollable. The dock itself must not
    // clip the absolutely anchored jump pill (#1143; Console standard section 2).
    expect(rule).toMatch(/display: flex/);
    expect(rule).toMatch(/flex: 0 1 auto/);
    expect(rule).not.toMatch(/(?:^|;)\s*max-height\s*:/);
    expect(rule).not.toMatch(/(?:^|;)\s*overflow\s*:/);
    expect(body).toMatch(/flex: 1 0 10rem/);
    expect(body).toMatch(/min-height: 10rem/);
    expect(parked).toMatch(/flex: 0 1 auto/);
    expect(parked).toMatch(/min-height: 0/);
    expect(parked).toMatch(/max-height: calc\(100dvh - 16rem\)/);
    expect(parked).toMatch(/overflow-y: auto/);
  });

  test("small or collapsed evidence leaves Chat and saved evidence sizes independently usable", () => {
    localStorage.setItem("agentRun.console-height:/console-test/:Agent activity", "200");
    localStorage.setItem("agentRun.console-height:/console-test/:Active Tokens", "200");
    fixture();
    const grid = document.querySelector(".console-grid");
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("200px");
    expect(grid.style.getPropertyValue("--console-workspace-height")).toBe("420px");
    fireEvent.click(screen.getByRole("button", { name: "Collapse Agent activity" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Active Tokens" }));
    expect(grid.style.getPropertyValue("--console-row-height")).toBe("44px");
    expect(grid.style.getPropertyValue("--console-workspace-height")).toBe("420px");
    for (const name of ["Agent activity", "Active Tokens"]) {
      expect(screen.getByRole("region", { name })).toHaveAttribute("data-collapsed", "true");
    }
    expect(screen.getByTestId("one-agent")).toBeInTheDocument();
    expect(screen.getByLabelText("Persistent draft")).toBeInTheDocument();
    cleanup();
    localStorage.setItem("agentRun.console-height:/console-test/:Agent activity", "700");
    fixture();
    expect(document.querySelector(".console-grid").style.getPropertyValue("--console-workspace-height")).toBe("700px");
  });

  test("stacked Chat grows around a tall embedded approval instead of overflowing the next panel", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const stacked = css.slice(css.indexOf("@media (max-width: 1100px) {"), css.indexOf("/* Actor surfaces stay opaque"));
    const chat = stacked.match(/\.console-chat \{([^}]*)\}/)?.[1] || "";
    expect(chat).toMatch(/(?:^|;)\s*height:\s*auto\s*;/);
    expect(chat).toMatch(/(?:^|;)\s*min-height:\s*520px\s*;/);
    expect(chat).not.toMatch(/(?:^|;)\s*height:\s*520px\s*;/);
  });

  test("stacked evidence retains its own useful height instead of collapsing to the shared row minimum", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(700);
    fixture();
    expect(document.querySelector(".console-grid").hasAttribute("data-seven-tracks")).toBe(false);
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    expect(css).toContain(".console-grid > .console-collapsible { height: min(var(--console-panel-height, 600px), var(--console-row-height, 600px)); }");
    expect(css).toContain('.console-grid:not([data-seven-tracks]) > .console-collapsible:not([data-collapsed="true"]) { height: var(--console-panel-height, 600px); }');
    expect(css).toContain('.console-grid:not([data-seven-tracks]) > .console-collapsible[data-collapsed="true"] { height: max(44px, var(--console-row-height, 44px)); }');
    expect(css).toContain('.console-view [data-flow="console"] { height: auto; flex: 1; }');
    const trace = screen.getByRole("region", { name: "Agent activity" });
    const tokens = screen.getByRole("region", { name: "Active Tokens" });
    fireEvent.click(screen.getByRole("button", { name: "Collapse Agent activity" }));
    fireEvent.click(screen.getByRole("button", { name: "Collapse Active Tokens" }));
    expect(document.querySelector(".console-grid").style.getPropertyValue("--console-row-height")).toBe("44px");
    for (const panel of [trace, tokens]) {
      expect(panel).toHaveAttribute("data-collapsed", "true");
      expect(panel.style.getPropertyValue("--console-panel-height")).toBe("420px");
    }
  });

  test("the diagram resizes vertically and evidence panels collapse without remounting Chat", () => {
    const f = fixture();
    const agent = screen.getByTestId("one-agent");
    const height = screen.getByRole("separator", { name: "Diagram height" });
    expect(screen.getByTestId("console-diagram-canvas").style.height).toBe("280px");
    fireEvent.keyDown(height, { key: "ArrowUp" });
    expect(height).toHaveAttribute("aria-valuenow", "240");
    fireEvent.keyDown(height, { key: "ArrowDown" });
    expect(height).toHaveAttribute("aria-valuenow", "280");
    fireEvent.keyDown(height, { key: "End" });
    expect(height).toHaveAttribute("aria-valuenow", "720");
    fireEvent.keyDown(height, { key: "Home" });
    expect(height).toHaveAttribute("aria-valuenow", "160");
    expect(screen.getByTestId("console-diagram-canvas")).toHaveStyle({ height: "160px" });
    fireEvent.keyDown(height, { key: "ArrowUp" });
    expect(height).toHaveAttribute("aria-valuenow", "160");
    height.setPointerCapture = vi.fn();
    fireEvent(height, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientY: 500 }));
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientY: 640 }));
    fireEvent.pointerUp(window, { clientY: 640 });
    expect(height).toHaveAttribute("aria-valuenow", "300");
    expect(screen.getByTestId("console-diagram-canvas").style.height).toBe("300px");
    for (const [name, evidenceTestId] of [["Agent activity", "console-trace-1"], ["Active Tokens", `console-token-${tokensOf(hops)[0].idx}`]]) {
      const panel = screen.getByRole("region", { name });
      fireEvent.click(within(panel).getByRole("button", { name: `Collapse ${name}` }));
      expect(panel).toHaveAttribute("data-collapsed", "true");
      expect(within(panel).queryByTestId(evidenceTestId)).toBeNull();
      expect(screen.getByRole("separator", { name: "Resize Agent activity and Token chain" })).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByTestId("one-agent")).toBe(agent);
    }
    for (const name of ["Agent activity", "Active Tokens"]) fireEvent.click(within(screen.getByRole("region", { name })).getByRole("button", { name: `Expand ${name}` }));
    expect(screen.getByRole("separator", { name: "Resize Agent activity and Token chain" })).toBeTruthy();
    expect(screen.getByTestId("one-agent")).toBe(agent);
    expect(f.onAsk).not.toHaveBeenCalled();
    expect(f.stepForward).not.toHaveBeenCalled();
  });

  test("a saved width is bounded and a drag never sends or expands evidence", () => {
    localStorage.setItem("agentRun.console-widths:/console-test/", JSON.stringify({ chat: 99999, trace: -4, tokens: null }));
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    const f = fixture();
    const chat = screen.getByRole("separator", { name: "Resize Chat and Agent activity" });
    expect(Number(chat.getAttribute("aria-valuenow")) + 260 + 220 + 220 + 36).toBeLessThanOrEqual(1400);
    chat.setPointerCapture = vi.fn();
    fireEvent(chat, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100 })); // jsdom's PointerEvent omits button.
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientX: 40 }));
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(604);
    expect(f.onAsk).not.toHaveBeenCalled();
  });

  test("an unsaved elastic Chat starts each keyboard step at the rendered track, including at the maximum", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    const realComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, ...args) => {
      const styles = realComputedStyle(element, ...args);
      return element.classList.contains("console-grid") ? new Proxy(styles, { get: (target, property) => property === "gridTemplateColumns" ? "260px 12px 664px 12px 220px 12px 220px" : Reflect.get(target, property, target) }) : styles;
    });
    const f = fixture();
    const chat = screen.getByRole("separator", { name: "Resize Chat and Agent activity" });
    expect(chat).toHaveAttribute("aria-valuenow", "664"); // At this width the 60% track clamps to the evidence minimums.
    fireEvent.keyDown(chat, { key: "ArrowLeft" });
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(640);
    expect(chat).toHaveAttribute("aria-valuenow", "640");
    fireEvent.doubleClick(chat);
    fireEvent.keyDown(chat, { key: "End" });
    expect(chat).toHaveAttribute("aria-valuenow", "664");
    // End still expands a narrower elastic Chat to its maximum.
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(664);
    expect(f.onAsk).not.toHaveBeenCalled();
  });

  test("an unsaved elastic Chat starts its drag at the rendered track, not its maximum", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function () { return this.classList.contains("console-grid") ? 1400 : 0; });
    const realComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, ...args) => {
      const styles = realComputedStyle(element, ...args);
      return element.classList.contains("console-grid") ? new Proxy(styles, { get: (target, property) => property === "gridTemplateColumns" ? "260px 12px 580px 12px 510px 12px 510px" : Reflect.get(target, property, target) }) : styles;
    });
    const f = fixture();
    const chat = screen.getByRole("separator", { name: "Resize Chat and Agent activity" });
    expect(chat).toHaveAttribute("aria-valuenow", "580");
    expect(chat).toHaveAttribute("aria-valuemax", "664");
    chat.setPointerCapture = vi.fn();
    fireEvent(chat, new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100 }));
    fireEvent(window, new MouseEvent("pointermove", { bubbles: true, clientX: 160 }));
    fireEvent.pointerUp(window);
    expect(JSON.parse(localStorage.getItem("agentRun.console-widths:/console-test/")).chat).toBe(640);
    expect(chat).toHaveAttribute("aria-valuenow", "640");
    expect(f.onAsk).not.toHaveBeenCalled();
  });
});

describe("29.4-29.7: run-backed diagram, prompts, trace, tokens and Step", () => {
  test("a narrow Console uses a compact two-column React Flow layout with revealed step labels", () => {
    media.compact = true;
    const fourActors = hops.map((hop, n) => ({ ...hop, n: n + 1, kind: "prompt", verdict: "ok" })).concat([
      { n: 3, from: "idp", to: "browser", kind: "par", verdict: "ok", title: "Return" },
      { n: 4, from: "browser", to: "api", kind: "poppy-session-call", verdict: "ok", title: "Call" },
    ]);
    fixture({ run: { hops: fourActors, shown: fourActors, live: { shown: fourActors, done: true, playing: false }, JsonView: Json, mode: "mock" } });
    expect(screen.getByTestId("topology-canvas")).toHaveAttribute("data-compact", "true");
    expect(screen.getAllByTestId(/dk-label-h/)).toHaveLength(4);
    expect(screen.getByTestId("dk-label-h4")).toHaveTextContent("Signed call");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("browser:0,0");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("agent:200,0");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("idp:200,170");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent("api:0,170");
  });

  test("inline Trace keeps request and response independently disclosed; its pop-out keeps full evidence", () => {
    const f = fixture();
    const entry = screen.getByTestId("console-trace-1");
    fireEvent.click(within(entry).getByRole("button", { name: "Expand step 1", exact: true }));
    const request = within(entry).getByRole("button", { name: "Request", exact: true });
    const response = within(entry).getByRole("button", { name: "Response", exact: true });
    expect(request).toHaveAttribute("aria-expanded", "false");
    expect(response).toHaveAttribute("aria-expanded", "false");
    expect(within(entry).queryByLabelText("Step 1 request", { exact: true })).toBeNull();
    fireEvent.click(request);
    expect(request).toHaveAttribute("aria-expanded", "true");
    expect(within(entry).getByLabelText("Step 1 request", { exact: true })).toBeTruthy();
    expect(response).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(response);
    expect(request).toHaveAttribute("aria-expanded", "false");
    expect(within(entry).getByLabelText("Step 1 response", { exact: true })).toBeTruthy();
    expect(f.onAsk).not.toHaveBeenCalled();
    fireEvent.click(within(entry).getByRole("button", { name: "Pop out step 1", exact: true }));
    const modal = screen.getByRole("dialog");
    expect(within(modal).getByLabelText("Step 1 request", { exact: true })).toBeTruthy();
    expect(within(modal).getByLabelText("Step 1 response", { exact: true })).toBeTruthy();
    expect(within(modal).getByRole("button", { name: "Next step" })).toBeTruthy();
    fireEvent.keyDown(modal, { key: "Escape" });
    expect(within(entry).getByRole("button", { name: "Response", exact: true })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    expect(within(entry).getByRole("button", { name: "Response", exact: true })).toHaveAttribute("aria-expanded", "true");
    f.result.rerender(<ConsoleViews {...f} run={{ ...f.run, runKey: "run-two" }} />);
    expect(screen.queryByTestId("step-detail")).toBeNull();
  });

  test("future step routes are dim and not labelled; the refuser and its exact policy reason are named", () => {
    const g = topologyForConsole(hops, [hops[0]]);
    expect(g.edges.map((e) => e.id)).toEqual(["h1", "h2"]);
    expect(g.edges[0].revealed).toBe(true);
    expect(g.edges[1].revealed).toBe(false);
    const f = fixture();
    expect(screen.getByTestId("console-refusal").textContent).toContain("Order access policy");
    expect(screen.getByTestId("console-refusal").textContent).toContain("audience not allowed");
    expect(screen.getByTestId("console-nodes").textContent).toMatch(/idp:\d+,\d+:deny:refused/);
    expect(f.onAsk).not.toHaveBeenCalled();
  });

  test.each([
    ["a bare node", <button type="button" key="extra">Only one lab extra</button>],
    ["node and sheet", { node: <button type="button">Only one lab extra</button>, sheet: <button type="button">Only one sheet extra</button> }],
  ])("Console composes a lab's %s header extra once in the bar and phone sheet", async (_label, extra) => {
    fixture({ shellBar: { brand: { mark: "CT", name: "Console test" }, extra } });
    const barExtra = screen.getByRole("button", { name: "Only one lab extra" });
    expect(barExtra.parentElement.querySelectorAll('[data-testid="extra-view-switch"]').length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("button", { name: "Only one lab extra" })).toHaveLength(1);
    fireEvent.click(screen.getByTestId("menu-button"));
    const sheet = screen.getByTestId("menu-sheet");
    // ConsumerViews deliberately gives a bare node no mobile-sheet copy; { node, sheet } supplies both.
    expect(within(sheet).getAllByRole("button", { name: _label === "a bare node" ? "Show details" : "Only one sheet extra" })).toHaveLength(1);
    expect(within(sheet).getAllByRole("button", { name: "Show details" })).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="shell-bar"]')).toHaveLength(1);
  });

  test("a new React Flow fit callback does not undo a visitor's positions after a completed route fit", async () => {
    const firstFit = vi.fn(() => Promise.resolve(true));
    const nextFit = vi.fn(() => Promise.resolve(true));
    const props = { graphKey: "pair|1,2|1|0,0 240,0", remeasure: vi.fn(), nodeIds: "browser\0agent" };
    const f = render(<ConsoleRouteFit {...props} fit={firstFit} />);
    await waitFor(() => expect(firstFit).toHaveBeenCalledOnce());
    // Let the transaction commit before React Flow replaces its object after an ordinary node-store update.
    await new Promise(requestAnimationFrame);
    f.rerender(<ConsoleRouteFit {...props} fit={nextFit} remeasure={vi.fn()} />);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(nextFit).not.toHaveBeenCalled();
  });

  test("a later future hop on the same actor pair invalidates an already completed route fit", async () => {
    const fit = vi.fn(() => Promise.resolve(true));
    const remeasure = vi.fn();
    const f = render(<ConsoleRouteFit graphKey="pair|1,2|1|0,0 240,0" fit={fit} remeasure={remeasure} nodeIds={"browser\0agent"} />);
    await waitFor(() => expect(fit).toHaveBeenCalledOnce());
    f.rerender(<ConsoleRouteFit graphKey="pair|1,2|1|0,0 240,0" fit={fit} remeasure={remeasure} nodeIds={"browser\0agent"} />);
    await new Promise(requestAnimationFrame);
    expect(fit).toHaveBeenCalledOnce();
    // The cast, revealed hop and node geometry are unchanged; the ordered future route has gained hop 3.
    f.rerender(<ConsoleRouteFit graphKey="pair|1,2,3|1|0,0 240,0" fit={fit} remeasure={remeasure} nodeIds={"browser\0agent"} />);
    await waitFor(() => expect(fit).toHaveBeenCalledTimes(2));
    expect(remeasure).toHaveBeenCalledWith(["browser", "agent"]);
  });

  test("automatic fitting waits for a stale short route to be replaced by the full detour", async () => {
    const root = document.createElement("div");
    Object.defineProperties(root, { clientWidth: { value: 1510 }, clientHeight: { value: 250 } });
    root.getBoundingClientRect = () => ({ left: 0, top: 0 });
    document.body.append(root);
    const route = document.createElementNS("http://www.w3.org/2000/svg", "path");
    route.setAttribute("class", "react-flow__edge-path");
    route.getBBox = vi.fn(() => ({ x: 220, y: 103, width: 240, height: 44 }));
    root.append(route);
    rf.getNodes = () => [0, 1].map((x) => ({ position: { x: x * 240, y: 103 }, measured: { width: 150, height: 44 } }));
    const pending = fitConsoleRoutes(rf, root, { expectedPaths: 1 });
    // A first sample is not enough to fit; only replace geometry once it has been observed.
    for (let i = 0; i < 3 && route.getBBox.mock.calls.length === 0; i += 1) await new Promise(requestAnimationFrame);
    expect(route.getBBox).toHaveBeenCalled();
    expect(rf.setViewport).not.toHaveBeenCalled();
    route.getBBox = vi.fn(() => ({ x: 220, y: -135, width: 440, height: 326 }));
    await waitFor(() => expect(rf.setViewport).toHaveBeenCalled());
    expect(await pending).toBe(true);
    const viewport = rf.setViewport.mock.calls[0][0];
    expect(-135 * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(0);
    // Standalone geometry has no owning canvas transaction; that owner alone exposes data-fit.
    expect(root.dataset.fit).toBeUndefined();
  });

  test("a phone's minimum zoom keeps painted actor boxes and labels inside its own canvas", async () => {
    const root = document.createElement("div");
    Object.defineProperties(root, { clientWidth: { value: 400 }, clientHeight: { value: 360 } });
    root.getBoundingClientRect = () => ({ left: 0, top: 0 });
    const initial = { x: 40, y: -20, zoom: 1 };
    rf.getViewport = () => initial;
    // Screen rectangles are the graph boxes transformed by the current viewport. The route is
    // graph geometry; fitting must combine both in graph space, never add these coordinates raw.
    const boxes = [{ x: -20, y: 180, width: 120, height: 56 }, { x: 140, y: 180, width: 120, height: 56 }];
    for (const box of boxes) {
      const node = document.createElement("div"); node.className = "react-flow__node";
      node.getBoundingClientRect = () => ({ left: box.x * initial.zoom + initial.x, top: box.y * initial.zoom + initial.y, width: box.width * initial.zoom, height: box.height * initial.zoom }); root.append(node);
    }
    const route = document.createElementNS("http://www.w3.org/2000/svg", "path"); route.classList.add("react-flow__edge-path");
    route.getBBox = vi.fn(() => ({ x: 0, y: 0, width: 260, height: 210 })); root.append(route);
    expect(await fitConsoleRoutes(rf, root, { expectedPaths: 1, minZoom: 1 })).toBe(true);
    const viewport = rf.setViewport.mock.calls.at(-1)[0];
    expect(viewport.zoom).toBe(1);
    for (const box of [...boxes, { x: 0, y: 0, width: 260, height: 210 }]) {
      expect(box.x + viewport.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width + viewport.x).toBeLessThanOrEqual(400);
      expect(box.y + viewport.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height + viewport.y).toBeLessThanOrEqual(360);
    }
  });

  test("compact fitting centers the full fractional graph bounds without discarding boundary pixels", async () => {
    const root = document.createElement("div");
    Object.defineProperties(root, { clientWidth: { value: 305 }, clientHeight: { value: 450 } });
    root.getBoundingClientRect = () => ({ left: 0, top: 0 });
    for (const [x, y, width] of [[0, 0, 120], [140, 0, 120], [0, 150, 120], [140, 150, 140.546875]]) {
      const node = document.createElement("div"); node.className = "react-flow__node";
      node.getBoundingClientRect = () => ({ left: x + 32, top: y + 122, width, height: 56 }); root.append(node);
    }
    const route = document.createElementNS("http://www.w3.org/2000/svg", "path"); route.classList.add("react-flow__edge-path");
    route.getBBox = vi.fn(() => ({ x: 0, y: 0, width: 280.546875, height: 206 })); root.append(route);
    expect(await fitConsoleRoutes(rf, root, { expectedPaths: 1, minZoom: 1 })).toBe(true);
    const viewport = rf.setViewport.mock.calls.at(-1)[0];
    // Even symmetric padding at zoom 1 centers fractional graph bounds in the full canvas.
    expect(viewport).toEqual({ x: (305 - 280.546875) / 2 + 4, y: 51, zoom: 1 });
    expect(140 + 140.546875 + viewport.x).toBeLessThanOrEqual(305);
  });

  test("Details Topology fits a painted detour route above the node boxes instead of clipping it", async () => {
    const root = document.createElement("div");
    Object.defineProperties(root, { clientWidth: { value: 1510 }, clientHeight: { value: 250 } });
    root.getBoundingClientRect = () => ({ left: 0, top: 0 });
    const route = document.createElementNS("http://www.w3.org/2000/svg", "path");
    route.setAttribute("class", "react-flow__edge-path");
    route.getBBox = vi.fn(() => ({ x: 220, y: -35, width: 4040, height: 225 }));
    root.append(route);
    const setViewport = vi.fn(() => Promise.resolve(true));
    const fitted = await fitConsoleRoutes({ getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport,
      getNodes: () => [0, 1, 2, 3].map((x) => ({ position: { x: x * 240, y: 103 }, measured: { width: 150, height: 44 } })),
    }, root, { expectedPaths: 1 });
    expect(fitted).toBe(true);
    await waitFor(() => expect(setViewport).toHaveBeenCalledOnce());
    const viewport = setViewport.mock.calls[0][0];
    // Old node-only fitting leaves this arc at y=-48; the painted route must be wholly visible.
    expect(route.getBBox).toHaveBeenCalled();
    expect(-35 - 13).toBeLessThan(0);
    expect(viewport.zoom).toBeLessThan(0.35);
    for (const [x, y] of [[220, -35], [4260, -35], [220, 190], [4260, 190]]) {
      expect(x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(-0.01);
      expect(x * viewport.zoom + viewport.x).toBeLessThanOrEqual(1510.01);
      expect(y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(-0.01);
      expect(y * viewport.zoom + viewport.y).toBeLessThanOrEqual(250.01);
    }
  });

  test("the diagram legend consumes its own row instead of pushing the renderer below the canvas", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    const container = css.match(/\.console-diagram__canvas\s*\{([^}]+)\}/)?.[1];
    const child = css.match(/\.console-diagram__canvas\s*>\s*\.tp-canvas\s*\{([^}]+)\}/)?.[1];
    const phone = css.match(/@media \(max-width: 600px\)\s*\{([\s\S]*)/)?.[1];
    expect(container).toContain("display: grid");
    expect(container).toContain("grid-template-rows: auto minmax(0, 1fr)");
    expect(child).toContain("height: auto");
    expect(child).toContain("min-height: 0");
    expect(phone).not.toContain('.console-diagram .tp-canvas[data-compact="true"] { height: 100%; }');
  });

  test("a supported short Console canvas still fits every painted actor and route", async () => {
    const root = document.createElement("div");
    Object.defineProperties(root, { clientWidth: { value: 400 }, clientHeight: { value: 160 } });
    root.getBoundingClientRect = () => ({ left: 0, top: 0 });
    for (const [x, y, width] of [[-20, 0, 120], [140, 0, 120], [-20, 150, 120], [140, 150, 140]]) {
      const node = document.createElement("div"); node.className = "react-flow__node";
      node.getBoundingClientRect = () => ({ left: x, top: y, width, height: 56 }); root.append(node);
    }
    const route = document.createElementNS("http://www.w3.org/2000/svg", "path"); route.classList.add("react-flow__edge-path");
    route.getBBox = vi.fn(() => ({ x: -20, y: 0, width: 300, height: 206 })); root.append(route);
    expect(await fitConsoleRoutes(rf, root, { expectedPaths: 1, minZoom: 0.2 })).toBe(true);
    const viewport = rf.setViewport.mock.calls.at(-1)[0];
    expect(viewport.zoom).toBeLessThan(0.85);
    for (const box of [{ x: -20, y: 0, width: 300, height: 206 }]) {
      expect(box.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(0);
      expect(box.y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(0);
      expect((box.x + box.width) * viewport.zoom + viewport.x).toBeLessThanOrEqual(400.01);
      expect((box.y + box.height) * viewport.zoom + viewport.y).toBeLessThanOrEqual(160.01);
    }
  });

  test("mixed prompt categories keep uncategorized lab prompts visible without inventing a category", () => {
    const f = fixture({ prompts: [prompts[0], prompts[2], { id: "custom", text: "Try a custom request" }] });
    const panel = screen.getByRole("region", { name: "Preset prompts" });
    const groups = within(panel).getAllByRole("group");
    expect(within(groups[0]).getByRole("button", { name: "Try a custom request" })).toBeTruthy();
    expect(within(panel).getByRole("group", { name: "Prompts" })).toBe(groups[0]);
    expect(within(panel).queryByRole("option", { name: "Other prompts" })).toBeNull();
    fireEvent.change(within(panel).getByLabelText("Category"), { target: { value: "Stopping cases" } });
    expect(within(panel).getByRole("button", { name: prompts[2].text })).toBeTruthy();
    fireEvent.click(within(groups[0]).getByRole("button", { name: "Try a custom request" }));
    expect(f.onFill).toHaveBeenCalledWith("Try a custom request");
  });

  test("used presets retain a subtle stateful highlight, including while busy, and remain rerunnable", () => {
    const f = fixture({ usedPrompts: ["  where is   my ORDER?  "] });
    const order = screen.getByRole("button", { name: "Where is my order? (used)" });
    expect(order).toHaveAttribute("aria-pressed", "true");
    expect(order).toHaveClass("console-prompt--used");
    expect(order).toHaveAttribute("title", "Already used — run again");
    expect(screen.getByTestId("console-prompt-unknown")).toHaveAttribute("aria-pressed", "false");
    f.result.rerender(<ConsoleViews {...f} busy />);
    expect(order).toHaveAttribute("aria-pressed", "true");
    expect(order).toHaveClass("console-prompt--used");
    f.result.rerender(<ConsoleViews {...f} />);
    fireEvent.click(order);
    expect(f.onFill).toHaveBeenCalledWith("Where is my order?");
    expect(readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8")).toContain('.console-prompt[aria-pressed="true"]');
  });

  test("full Trace pop-out request and response stay fully rendered", () => {
    fixture();
    fireEvent.click(within(screen.getByTestId("console-trace-1")).getByRole("button", { name: "Pop out step 1", exact: true }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Request", exact: true })).toBeTruthy();
    expect(within(dialog).getByLabelText("Step 1 request", { exact: true })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Next step" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "RFC info", exact: true })).toBeTruthy();
  });

  test("future tokens, Trace navigation and node passport evidence stay sealed until revealed", () => {
    const f = fixture({ run: fixtureRun({ shown: [hops[0]], live: { shown: [hops[0]], done: false, playing: false, held: true, stepForward: vi.fn() } }), composerStep: true });
    expect(screen.queryByTestId("console-trace-2")).toBeNull();
    expect(screen.queryByRole("button", { name: /Expand access token/ })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Active Tokens" })).getByLabelText("0 active tokens")).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("console-trace-1")).getByRole("button", { name: /Expand step 1/ }));
    expect(within(screen.getByTestId("console-trace-1")).queryByRole("button", { name: "Next step" })).toBeNull();
    expect(within(screen.getByTestId("console-trace-1")).getByRole("button", { name: "Response", exact: true })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/audience not allowed/)).toBeNull();
    const flow = screen.getByTestId("dk-label-h1");
    fireEvent.click(flow);
    expect(flow.textContent).not.toContain("audience not allowed");
    expect(flow.textContent).not.toContain(TOKEN);
    const step = screen.getByRole("button", { name: "Step" });
    expect(step).toHaveAttribute("aria-disabled", "true");
    expect(step.title).toMatch(/held|approval/i);
    fireEvent.click(step);
    expect(f.run.live.stepForward).not.toHaveBeenCalled();
  });

  test("equivalent shown arrays preserve disclosures and close only genuinely stale evidence", () => {
    const f = fixture();
    fireEvent.click(within(screen.getByTestId("console-trace-2")).getByRole("button", { name: /Expand step 2/ }));
    fireEvent.click(within(screen.getByTestId("console-trace-2")).getByRole("button", { name: "Response", exact: true }));
    f.result.rerender(<ConsoleViews {...f} run={{ ...f.run, shown: hops.map((h) => ({ ...h })) }} />);
    expect(screen.getByTestId("console-trace-2").querySelector("details").open).toBe(true);
    expect(screen.getByRole("button", { name: "Response", exact: true })).toHaveAttribute("aria-expanded", "true");
    f.result.rerender(<ConsoleViews {...f} run={{ ...f.run, shown: [hops[0]] }} />);
    expect(screen.queryByTestId("console-trace-2")).toBeNull();
    expect(screen.queryByRole("button", { name: "Response", exact: true })).toBeNull();
  });

  test("a run reset closes Console detail pop-outs instead of showing stale run evidence", () => {
    const f = fixture();
    fireEvent.click(within(screen.getByTestId("console-trace-2")).getByRole("button", { name: "Pop out step 2" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    f.result.rerender(<ConsoleViews {...f} run={{ ...f.run, runKey: "run-two", shown: [hops[0]] }} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("solely uncategorized prompts need no redundant selector or synthetic label", () => {
    const f = fixture({ prompts: [{ id: "one", text: "Use the lab's own prompt" }] });
    const panel = screen.getByRole("region", { name: "Preset prompts" });
    expect(within(panel).queryByLabelText("Category")).toBeNull();
    expect(within(panel).getByRole("group", { name: "Prompts" })).toBeTruthy();
    expect(within(panel).queryByText("Other prompts")).toBeNull();
    expect(within(panel).queryByRole("option", { name: "Other prompts" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Use the lab's own prompt" }));
    expect(f.onFill).toHaveBeenCalledWith("Use the lab's own prompt");
    expect(f.onAsk).toHaveBeenCalledWith("Use the lab's own prompt");
  });

  test("uncategorized prompts never merge with a supplied Other prompts category", () => {
    fixture({ prompts: [prompts[0], { ...prompts[2], category: "Other prompts" }, { id: "uncategorized", text: "An uncategorized prompt" }] });
    const panel = screen.getByRole("region", { name: "Preset prompts" });
    expect(within(panel).getByRole("group", { name: "Prompts" })).toBeTruthy();
    expect(within(panel).getAllByRole("option").map((el) => el.textContent)).toEqual(["Your order", "Other prompts"]);
    expect(within(panel).getByRole("button", { name: "An uncategorized prompt" })).toBeTruthy();
    expect(within(panel).getAllByRole("button")).toHaveLength(2);
  });

  test("only lab-supplied prompt categories appear, and choosing one fills the controlled draft then sends", () => {
    const f = fixture();
    const panel = screen.getByRole("region", { name: "Preset prompts" });
    expect(within(panel).getByLabelText("Category")).toHaveValue("Your order");
    expect(within(panel).getAllByRole("button")).toHaveLength(2);
    fireEvent.change(within(panel).getByLabelText("Category"), { target: { value: "Stopping cases" } });
    expect(within(panel).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByText("Try next")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: prompts[2].text }));
    expect(f.onFill).toHaveBeenCalledWith(prompts[2].text);
    // Busy locks the whole preset action; only free-typed text waits for composer Send.
    f.result.rerender(<ConsoleViews {...f} busy />);
    fireEvent.click(within(panel).getByRole("button", { name: prompts[2].text }));
    expect(f.onFill).toHaveBeenCalledTimes(1);
  });

  test("collapsed trace and token rows keep their pop-out buttons outside the hidden disclosure", () => {
    fixture();
    const trace = within(screen.getByTestId("console-trace-2")).getByRole("button", { name: "Pop out step 2" });
    const token = within(screen.getByTestId("console-token-1")).getByRole("button", { name: "Pop out token 1" });
    for (const [row, button] of [["console-trace-2", trace], ["console-token-1", token]]) {
      expect(screen.getByTestId(row).querySelector("details")?.open).toBe(false);
      expect(button.closest("details")).toBeNull();
      expect(button.previousElementSibling).toBeNull();
      expect(button.nextElementSibling?.tagName).toBe("DETAILS");
    }
  });

  test("Trace and token pop-outs are bounded Console modals with accessible dismissal and focus return", async () => {
    fixture();
    const opener = screen.getByRole("button", { name: "Pop out step 2" });
    opener.focus(); // testing-library click does not emulate the browser's pointer-focus step
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Trace step 2: Sign-in refused" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("console-modal");
    expect(dialog).toHaveAttribute("data-console-modal", "");
    expect(dialog.previousElementSibling).toHaveClass("console-modal-scrim");
    expect(screen.getByTestId("console-view")).toHaveAttribute("inert");
    expect(document.querySelector(".shell-bar")).toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: "Exit full screen" })).toBeNull();
    const close = within(dialog).getByRole("button", { name: "Close", exact: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    close.focus();
    fireEvent.keyDown(close, { key: "Tab" });
    expect(within(dialog).getAllByRole("button")[0]).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.getByTestId("console-view")).not.toHaveAttribute("inert");
    expect(document.querySelector(".shell-bar")).not.toHaveAttribute("inert");
  });

  test("each real trace row expands inline and pops out its redacted request and denial response", () => {
    const f = fixture();
    const row = screen.getByTestId("console-trace-2");
    expect(within(row).queryByText(/access_denied/)).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Pop out step 2" }));
    expect(within(screen.getByRole("dialog", { name: "Trace step 2: Sign-in refused" })).getByText(/access_denied/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
    fireEvent.click(within(row).getByRole("button", { name: /Expand step 2/ }));
    fireEvent.click(within(row).getByRole("button", { name: "Response", exact: true }));
    expect(within(row).getByText(/access_denied/)).toBeTruthy();
    expect(f.onSelect).toHaveBeenCalledWith(2);
    fireEvent.click(within(row).getByRole("button", { name: "Pop out step 2" }));
    const dialog = screen.getByRole("dialog", { name: "Trace step 2: Sign-in refused" });
    expect(dialog).toBeTruthy();
    expect(within(dialog).getByText(/access_denied/)).toBeTruthy();
    expect(within(dialog).getByText(/audience not allowed/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close", exact: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("full Trace pop-out Prev/Next moves both its open hop and the shared selection", () => {
    const f = fixture();
    fireEvent.click(within(screen.getByTestId("console-trace-1")).getByRole("button", { name: "Pop out step 1", exact: true }));
    const detail = within(screen.getByRole("dialog")).getByTestId("step-detail");
    fireEvent.click(within(detail).getByRole("button", { name: "Next step" }));
    expect(screen.getByRole("dialog", { name: "Trace step 2: Sign-in refused" })).toBeTruthy();
    expect(f.run.onSelect).toHaveBeenLastCalledWith(2);
    expect(within(screen.getByRole("dialog")).getByText(/access_denied/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Previous step" }));
    expect(screen.getByRole("dialog", { name: "Trace step 1: Ask the agent" })).toBeTruthy();
    expect(f.run.onSelect).toHaveBeenLastCalledWith(1);
  });

  test("the shown token is decoded to its actual header, claims and raw form, and can pop out", () => {
    expect(tokensOf(hops)[0].payload.sub).toBe("casey");
    fixture();
    const panel = screen.getByRole("region", { name: "Active Tokens" });
    expect(within(panel).getByText("MOCK")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: /Pop out token 1/ }));
    expect(within(screen.getByRole("dialog", { name: /Active token 1/ })).getByText("casey")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close", exact: true }));
    fireEvent.click(within(panel).getByRole("button", { name: /Expand access token/ }));
    expect(within(panel).getByLabelText(/Header: how it is signed/).textContent).toContain("HS256");
    expect(within(panel).getByLabelText(/Claims: what it says/).textContent).toContain("casey");
    expect(within(panel).getByLabelText(/The token as sent/).textContent).toContain(TOKEN);
    fireEvent.click(within(panel).getByRole("button", { name: /Pop out token 1/ }));
    expect(screen.getByRole("dialog", { name: /Active token 1/ })).toBeTruthy();
  });

  test("a token pop-out follows the selected step instead of retaining its original token", async () => {
    const second = [b64({ alg: "HS256", typ: "JWT" }), b64({ iss: "https://second.example", aud: "delegated-orders", sub: "delegated-casey" }), "second-signature"].join(".");
    const withSecond = [...hops, { ...hops[1], n: 3, kind: "token-exchange", from: "agent", to: "orders", title: "Call orders", request: { body: { grant_type: "client_credentials" } }, response: { body: { access_token: second } } }];
    const f = fixture({ run: fixtureRun({ hops: withSecond, shown: withSecond, selected: 3 }) });
    fireEvent.click(screen.getByRole("button", { name: "Pop out token 1" }));
    let dialog = screen.getByRole("dialog", { name: "Active token 1: Access token" });
    expect(within(dialog).getByTestId("tokens-detail")).toHaveTextContent("casey");
    await waitFor(() => expect(within(dialog).getByTestId("tokens-detail")).not.toHaveTextContent('"sub":"delegated-casey"'));
    fireEvent.click(within(dialog).getByTestId("token-card-2"));
    expect(f.run.onSelect).toHaveBeenCalledWith(3);
    dialog = screen.getByRole("dialog", { name: `Active token 2: ${tokensOf(withSecond)[1].role}` });
    await waitFor(() => expect(within(dialog).getByTestId("tokens-detail")).toHaveTextContent('"sub":"delegated-casey"'));
    fireEvent.click(within(dialog).getByRole("button", { name: "Step 3: returned as access_token" }));
    expect(within(dialog).getByTestId("tokens-detail")).toHaveTextContent("delegated-casey");
    expect(within(dialog).getByRole("cell", { name: "Subject: who the token is about." })).toBeInTheDocument();
    expect(within(dialog).queryByRole("cell", { name: /^casey$/ })).toBeNull();
  });

  test.each(["mock", "real"])("a %s preset publishes the controlled fill before the existing composer callback without a Send double", (mode) => {
    const dispatch = vi.fn();
    function Host() {
      const [draft, setDraft] = useState("");
      const ask = (text) => { dispatch(text); setDraft(""); };
      return <ConsoleViews labId={`/peer-${mode}/`} prompts={prompts} run={fixtureRun({ mode })} onFill={setDraft} onAsk={ask}
        agent={<AgentColumn agent={{ name: "Peer" }} composer={{ kind: "chat", value: draft, onChange: setDraft, onSubmit: () => ask(draft) }} />} />;
    }
    render(<Host />);
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(prompts[0].text);
    expect(screen.getByRole("textbox")).toHaveValue("");
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(dispatch).toHaveBeenCalledTimes(2);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "peer input" } });
    fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
    expect(dispatch).toHaveBeenLastCalledWith("peer input");
    expect(dispatch).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(dispatch).toHaveBeenCalledTimes(4);
    expect(dispatch).toHaveBeenLastCalledWith(prompts[0].text);
    fireEvent.click(screen.getByRole("button", { name: "Send", exact: true }));
    expect(dispatch).toHaveBeenCalledTimes(4); // not a blank or stale-DOM second send
  });

  test("a preset overrides a peer composer draft before its direct text engine dispatches", () => {
    const dispatch = vi.fn();
    function Host() {
      const [draft, setDraft] = useState("earlier typed text");
      const ask = (text) => { dispatch(text); setDraft(""); };
      return <ConsoleViews labId="/first-preset/" prompts={prompts} run={fixtureRun()} onFill={setDraft} onAsk={ask}
        agent={<AgentColumn agent={{ name: "Peer" }} composer={{ kind: "chat", value: draft, onChange: setDraft, onSubmit: () => ask(draft) }} />} />;
    }
    render(<Host />);
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(prompts[0].text);
  });

  test.each(["mock", "real"])("a %s preset sends once per available press across view switching and remount", (mode) => {
    const f = fixture({ run: fixtureRun({ mode }), details: <main><AgentSlot /></main> });
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(f.onAsk).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    fireEvent.click(screen.getByRole("button", { name: "Console view" }));
    f.result.rerender(<ConsoleViews {...f} busy />);
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(f.onAsk).toHaveBeenCalledTimes(1);
    f.result.rerender(<ConsoleViews {...f} />);
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    expect(f.onAsk).toHaveBeenCalledTimes(2);
    f.result.unmount();
    fixture({ run: fixtureRun({ mode }) });
    expect(screen.getByTestId("console-prompt-order")).not.toHaveAttribute("aria-disabled", "true");
  });

  test("a partially revealed tokenless run does not claim that the whole run carries no tokens", () => {
    fixture({ run: fixtureRun({ shown: [hops[0]] }) });
    expect(screen.getByTestId("tokens-empty")).not.toHaveTextContent("This run carries no tokens.");
  });

  test("an optional supply of no prompts, shell or layout does not prevent rendering", () => {
    fixture({ prompts: undefined, shellBar: undefined, layoutProps: undefined });
    expect(screen.getByTestId("console-no-prompts")).toBeInTheDocument();
  });

  // This copy exists beside ConsoleViews after ordinary single-kit vendoring.
  const readmeTest = existsSync(join(dirname(fileURLToPath(import.meta.url)), "README.md")) ? test : test.skip;
  readmeTest("the vendored README supplies TopMenu's structured mode control and forwards expectAct to its run", () => {
    const readme = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "README.md"), "utf8");
    expect(readme).toContain("mode: { value: mode, onChange: onModeChange }");
    expect(readme).toContain("runKey, JsonView, mode, expectAct");
  });

  test("the token pop-out uses the lab's act expectation", () => {
    fixture({ run: fixtureRun({ selected: hops[1], expectAct: () => true }) });
    fireEvent.click(screen.getByTestId("console-prompt-order"));
    fireEvent.click(screen.getByRole("button", { name: "Pop out token 1" }));
    expect(within(screen.getByRole("dialog")).getByTestId("token-act-1")).toHaveAttribute("data-state", "missing");
  });

  test("a self-hop refusal and its diagram state name the same actual node", () => {
    const self = { ...hops[1], n: 1, from: "mcp", to: "mcp", title: "Tool call refused" };
    fixture({ run: fixtureRun({ hops: [self], shown: [self] }) });
    expect(screen.getByTestId("console-refusal")).toHaveTextContent("Refused at mcp");
    expect(screen.getByTestId("console-nodes")).toHaveTextContent(/mcp:[^:]+:deny:refused/);
  });

  test("a refusal on a self-hop is reported as refused, never as Run complete", () => {
    const run = [
      { n: 1, from: "agent", to: "gateway", verdict: "ok" },
      { n: 2, from: "gateway", to: "gateway", verdict: "deny", title: "Policy check" },
      { n: 3, from: "gateway", to: "agent", verdict: "ok" },
    ];
    const progress = runProgress({ hops: run, shown: run });
    expect(progress.state).toBe("refused");
    expect(progress.status).toBe("Run stopped at step 1 of 2");
  });

  test("the Details wrapper around the agent adds no box of its own", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    expect(css).toMatch(/^\.console-agent--standard \{ display: contents; \}/m);
  });

  test("a later revealed hop never reclassifies an earlier refusal as Run complete", () => {
    const initial = [hops[0], hops[1], { ...hops[0], n: 3, verdict: "ok", title: "Report recorded" }];
    for (const verdict of ["deny", "error"]) {
      const sequence = initial.map((hop, i) => i === 1 ? { ...hop, verdict } : hop);
      fixture({ run: fixtureRun({ hops: sequence, shown: sequence }) });
      expect(screen.getByTestId("console-progress-status")).not.toHaveTextContent("Run complete");
      expect(screen.getByTestId("console-progress-status")).toHaveTextContent("Refused");
      cleanup();
    }
  });

  test("Console actor defaults come from the neutral actor registry, not a specific lab", () => {
    fixture({ run: fixtureRun({ hops: [hops[0], { ...hops[1], verdict: "ok" }] }) });
    expect(screen.getByRole("button", { name: "Agent: show details" })).toHaveTextContent("Agent");
    expect(screen.queryByRole("button", { name: /Poppy|Personal agent|Company API/ })).toBeNull();
  });

  test("a supplied graph keeps its precise neutral actor names and descriptions", () => {
    fixture({ graph: {
      nodes: [{ id: "browser", label: "Customer" }, { id: "agent", label: "Acme travel agent" }, { id: "api", label: "Booking service" }],
      edges: [{ source: "browser", target: "agent", id: "h1" }, { source: "agent", target: "api", id: "h2" }],
    } });
    expect(screen.getByRole("button", { name: "Acme travel agent: show details" })).toBeInTheDocument();
    expect(screen.queryByText("Poppy · your agent")).toBeNull();
  });

  test("a lab-wired composer Step advances the supplied reveal exactly once and never sends", () => {
    expect(nextConsoleStep({ hops, live: { done: false, playing: false, paused: true, index: 0, shown: [hops[0]], stepForward: () => {} } })).toBe(true);
    expect(nextConsoleStep({ hops: [...hops, { ...hops[0], n: 3, verdict: "skip" }, { ...hops[1], n: 4, verdict: "ok" }], live: { done: false, playing: false, shown: [...hops, { n: 3, verdict: "skip" }], stepForward: () => {} } })).toBe(true);
    // A paused adapter may hide some of the hook's entries, but its revealed cursor must describe that same partial view.
    expect(nextConsoleStep({ hops: [...hops, { ...hops[0], n: 3 }], live: { done: false, playing: false, revealed: 1, shown: [hops[0]], stepForward: () => {} } })).toBe(true);
    expect(nextConsoleStep({ hops, live: { done: false, playing: false, revealed: 2, shown: [hops[0]], stepForward: () => {} } })).toBe(false);
    expect(nextConsoleStep({ hops, live: { done: true, playing: false, shown: hops, stepForward: () => {} } })).toBe(false);
    expect(nextConsoleStep({ hops, live: { done: false, playing: false, held: true, shown: [hops[0]], stepForward: () => {} } })).toBe(false);
    const f = fixture({ run: { ...fixtureRun(), live: { shown: [hops[0]], done: false, playing: false, paused: true, index: 0, stepForward: vi.fn() } }, composerStep: true });
    const composer = screen.getByTestId("composer-input").closest("form");
    expect(within(composer).getByRole("button", { name: "Step", exact: true })).toHaveAttribute("title", expect.stringMatching(/Reveal one entry/));
    fireEvent.click(within(composer).getByRole("button", { name: "Step", exact: true }));
    expect(f.run.live.stepForward).toHaveBeenCalledTimes(1);
    expect(f.onAsk).not.toHaveBeenCalled();
  });
  test("Step never invokes the lab callback while disabled, and trailing skipped entries do not enable it", () => {
    const skipped = { ...hops[0], n: 3, verdict: "skip" };
    expect(nextConsoleStep({ hops: [...hops, skipped], live: { done: false, playing: false, paused: true, index: 1, shown: hops, stepForward: () => {} } })).toBe(false);
    expect(nextConsoleStep({ hops: [...hops, skipped, { ...hops[0], n: 4 }], live: { done: false, playing: false, paused: true, index: 1, shown: hops, stepForward: () => {} } })).toBe(true);
    const f = fixture({ run: { ...fixtureRun(), live: { shown: hops, done: false, playing: true, paused: false, index: 1, stepForward: vi.fn() } }, composerStep: true });
    const step = within(screen.getByTestId("composer-input").closest("form")).getByRole("button", { name: "Step", exact: true });
    expect(step).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(step);
    expect(f.run.live.stepForward).not.toHaveBeenCalled();
    expect(f.onAsk).not.toHaveBeenCalled();
  });
});

describe("empty, error and narrow-view contracts", () => {
  test("an empty run supplies no invented trace, token, diagram or Step action", () => {
    fixture({ run: fixtureRun({ hops: [], shown: [] }), prompts: [], composerStep: true });
    expect(screen.getByTestId("console-empty-run")).toBeTruthy();
    expect(screen.getByTestId("tokens-empty").textContent).toMatch(/No token/);
    expect(screen.getByTestId("console-no-prompts")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Step" }).getAttribute("aria-disabled")).toBe("true");
  });
  test("Fit View clears the diagram resize hit target", () => {
    const css = readFileSync(join(process.cwd(), "src/agent-run/console.css"), "utf8");
    expect(css).toMatch(/\.console-diagram \.react-flow__panel\.react-flow__controls \{[^}]*margin: 12px 12px 22px;/);
  });
  test("a supplied diagram draws neutral actors and future routes before a run and after Reset", () => {
    const f = fixture({
      run: fixtureRun({ hops: [], shown: [] }),
      graph: {
        nodes: [{ id: "browser", label: "Traveller", x: 0, y: 0 }, { id: "agent", label: "Larkspur agent", x: 240, y: 0 }, { id: "api", label: "Travel service", x: 480, y: 0 }],
        edges: [{ id: "h1", source: "browser", target: "agent" }, { id: "h2", source: "agent", target: "api" }],
      },
      shellBar: { onReset: vi.fn(), brand: { mark: "LA", name: "Larkspur" } },
    });
    expect(screen.getByTestId("console-empty-run")).toHaveTextContent("Ask the agent a question");
    expect(screen.getByTestId("console-nodes").textContent).toBe("browser:0,0:idle:,agent:240,0:idle:,api:480,0:idle:");
    expect(screen.getByTestId("console-edges").textContent).toBe("h-1:s-r>t-l:0:tp-edge tp-edge--console tp-edge--future,h-2:s-r>t-l:0:tp-edge tp-edge--console tp-edge--future");
    expect(screen.getByRole("button", { name: "Larkspur agent: show details" })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("reset"));
    expect(f.shellBar.onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("console-empty-run")).toHaveTextContent("Ask the agent a question");
  });
  test("unreported supplied routes remain neutral while the run's actual route is revealed", () => {
    fixture({
      run: fixtureRun({ hops: [hops[0], { ...hops[1], n: 3 }], shown: [hops[0], { ...hops[1], n: 3 }] }),
      graph: {
        nodes: [{ id: "browser", label: "Traveller" }, { id: "agent", label: "Larkspur agent" }, { id: "api", label: "Travel service" }, { id: "idp", label: "Identity provider" }],
        edges: [{ id: "h1", source: "browser", target: "agent" }, { id: "h2", source: "agent", target: "idp" }, { id: "unreported", source: "agent", target: "api" }],
      },
    });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges.find((e) => e.id === "h1").className).not.toContain("future");
    expect(edges.find((e) => e.id === "h-2").className).toContain("future");
    expect(edges.find((e) => e.id === "h3").className).not.toContain("future"); // associated by its actual reported route
    expect(new Set(edges.map((e) => e.id)).size).toBe(edges.length);
    expect(edges.find((e) => e.id === "h-2").style["--lane"]).toBe("var(--console-unused-edge)");
  });
  test("hidden hops stay neutral on an empty or partial supplied graph", () => {
    const report = [hops[0], { ...hops[1], n: 3, verdict: "deny" }];
    for (const graph of [
      { nodes: [{ id: "browser" }, { id: "agent" }, { id: "api" }], edges: [] },
      { nodes: [{ id: "agent" }], edges: [{ id: "self", source: "agent", target: "agent" }] },
      { nodes: [{ id: "browser" }, { id: "agent" }, { id: "api" }], edges: [{ id: "h3", source: "agent", target: "api" }] },
    ]) {
      fixture({ run: fixtureRun({ hops: report, shown: [] }), graph });
      const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
      expect(edges.length).toBeGreaterThan(0);
      expect(edges.every((edge) => edge.className.includes("tp-edge--future"))).toBe(true);
      expect(edges.every((edge) => edge.style["--lane"] === "var(--console-unused-edge)")).toBe(true);
      cleanup();
    }
  });
  test("a numbered supplied route cannot borrow evidence from a same-numbered self or skipped hop", () => {
    for (const verdict of ["deny", "skip"]) {
      const isolated = { n: 4, from: "agent", to: "agent", verdict, title: "Gateway-only decision" };
      fixture({ run: fixtureRun({ hops: [isolated], shown: [isolated] }), graph: {
        nodes: [{ id: "browser", label: "Traveller" }, { id: "agent", label: "Agent" }, { id: "api", label: "Resource" }],
        edges: [{ id: "h4", source: "browser", target: "agent" }, { id: "h4", source: "agent", target: "api" }],
      } });
      const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
      expect(edges).toHaveLength(2);
      expect(new Set(edges.map((edge) => edge.id)).size).toBe(2);
      expect(edges.every((edge) => edge.className.includes("tp-edge--future"))).toBe(true);
      expect(edges.every((edge) => edge.style["--lane"] === "var(--console-unused-edge)")).toBe(true);
      expect(screen.queryByTestId("dk-label-h4")).toBeNull();
      cleanup();
    }
  });
  test("repeated and leading-zero numbered aliases remain unique and cannot reveal route geometry", () => {
    const report = { ...hops[0], n: 1, from: "browser", to: "agent", title: "Actual request" };
    fixture({ run: fixtureRun({ hops: [report], shown: [report] }), graph: {
      nodes: [{ id: "browser" }, { id: "agent" }, { id: "api" }],
      edges: [
        { id: "h1", source: "browser", target: "agent" }, { id: "h1", source: "agent", target: "api" },
        { id: "h01", source: "browser", target: "agent" }, { id: "h001", source: "browser", target: "agent" },
      ],
    } });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges).toHaveLength(4);
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(4);
    expect(edges.find((edge) => edge.id === "h1").className).not.toContain("future");
    expect(edges.filter((edge) => edge.id !== "h1").every((edge) => edge.className.includes("tp-edge--future"))).toBe(true);
    for (const edge of edges.filter((edge) => edge.id !== "h1")) {
      expect(screen.getByTestId(`dk-label-${edge.id}`)).toBeEmptyDOMElement();
      expect(screen.getByTestId(`dk-label-${edge.id}`)).toHaveAttribute("data-state", "pending");
      expect(within(screen.getByTestId(`dk-label-${edge.id}`)).queryByRole("button")).toBeNull();
    }
    expect(screen.getByTestId("dk-label-h1")).toHaveTextContent("Ask");
    fireEvent.click(screen.getByTestId("dk-label-h1"));
    expect(JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges")).filter((edge) => edge.className.includes("tp-edge--now")).map((edge) => edge.id)).toEqual(["h1"]);
  });
  test("a numbered edge never borrows a same-numbered hop from different actors", () => {
    const report = { ...hops[0], n: 1, from: "agent", to: "api", title: "Actual service request" };
    fixture({ run: fixtureRun({ hops: [report], shown: [report] }), graph: {
      nodes: [{ id: "browser" }, { id: "agent" }, { id: "api" }],
      edges: [{ id: "h1", source: "browser", target: "agent" }],
    } });
    const [edge] = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edge.id).toBe("h-1");
    expect(edge.className).toContain("tp-edge--future");
    expect(edge.style["--lane"]).toBe("var(--console-unused-edge)");
    expect(screen.getByTestId("dk-label-h-1")).toBeEmptyDOMElement();
    expect(screen.getByTestId("dk-label-h-1")).toHaveAttribute("data-state", "pending");
    expect(within(screen.getByTestId("dk-label-h-1")).queryByRole("button")).toBeNull();
  });
  test("arbitrary and missing edge ids keep the existing route association without duplicating a reported hop", () => {
    const calls = [
      { ...hops[0], n: 1, from: "browser", to: "agent" },
      { ...hops[1], n: 2, from: "agent", to: "browser", verdict: "deny" },
      { ...hops[0], n: 3, from: "browser", to: "agent" },
    ];
    fixture({
      run: fixtureRun({ hops: calls, shown: [calls[1]] }),
      graph: {
        nodes: [{ id: "browser", label: "Traveller" }, { id: "agent", label: "Agent" }],
        edges: [{ source: "agent", target: "browser" }, { id: "h3", source: "browser", target: "agent" }, { id: "legacy", source: "browser", target: "agent" }],
      },
    });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges.map((edge) => edge.id)).toEqual(["h2", "h3", "h1"]);
    expect(edges.find((edge) => edge.id === "h1").className).toContain("future");
    expect(edges.find((edge) => edge.id === "h2").className).toContain("tp-edge--deny");
    expect(edges.find((edge) => edge.id === "h3").className).toContain("future");
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(3);
  });
  test.each(["later", undefined])("an explicit numbered edge consumes its hop before a %s same-route edge", (id) => {
    const calls = [{ ...hops[0], n: 1, from: "browser", to: "agent", title: "first" }, { ...hops[0], n: 2, from: "browser", to: "agent", title: "second" }];
    fixture({
      run: fixtureRun({ hops: calls, shown: [calls[0]] }),
      graph: { nodes: [{ id: "browser" }, { id: "agent" }], edges: [{ id: "h1", source: "browser", target: "agent" }, { id, source: "browser", target: "agent" }] },
    });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges.map((edge) => edge.id)).toEqual(["h1", "h2"]);
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(2);
    expect(edges.find((edge) => edge.id === "h1").className).not.toContain("future");
    expect(edges.find((edge) => edge.id === "h2").className).toContain("future");
  });
  test("a reported numbered edge wins even after an earlier same-route arbitrary edge", () => {
    const calls = [{ ...hops[0], n: 1, from: "browser", to: "agent" }, { ...hops[0], n: 2, from: "browser", to: "agent" }];
    fixture({
      run: fixtureRun({ hops: calls, shown: calls }),
      graph: { nodes: [{ id: "browser" }, { id: "agent" }], edges: [{ id: "earlier", source: "browser", target: "agent" }, { id: "h1", source: "browser", target: "agent" }] },
    });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges.map((edge) => edge.id)).toEqual(["h2", "h1"]);
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(2);
  });
  test("arbitrary edge ids on a partial run neither borrow nor duplicate another report", () => {
    const calls = [{ ...hops[0], n: 1, from: "browser", to: "agent" }, { ...hops[1], n: 2, from: "agent", to: "api" }];
    fixture({
      run: fixtureRun({ hops: calls, shown: [calls[0]] }),
      graph: { nodes: [{ id: "browser" }, { id: "agent" }, { id: "api" }], edges: [{ id: "legacy", source: "browser", target: "agent" }, { source: "agent", target: "api" }] },
    });
    const edges = JSON.parse(screen.getByTestId("console-edges").getAttribute("data-edges"));
    expect(edges.map((edge) => edge.id)).toEqual(["h1", "h2"]);
    expect(edges.find((edge) => edge.id === "h1").className).not.toContain("future");
    expect(edges.find((edge) => edge.id === "h2").className).toContain("future");
  });
  test("no token decoder output invents a raw value for a masked token", () => {
    const masked = [{ ...hops[1], verdict: "ok", request: { body: { access_token: "eyJhbGciOiJIUzI1NiJ9…" } } }];
    fixture({ run: fixtureRun({ hops: masked, shown: masked }) });
    expect(screen.getByText(/Masked by the lab/)).toBeTruthy();
    expect(screen.queryByText(TOKEN)).toBeNull();
  });
});
// This comparison belongs to the canonical mirror. Downstream copies are independent
// standalones: their own pin suite checks the copied bytes against agent-run.sha256,
// and they have no sibling shared/ source tree for this test to read.
const canonicalRoot = join(process.cwd(), "../..", "shared/agent-run");
const canonicalCopy = existsSync(join(canonicalRoot, "ConsoleViews.jsx"))
  && existsSync(join(process.cwd(), "../..", "test/agent-ui-mocks-vendored.test.mjs"));
(canonicalCopy ? test : test.skip)("wiring keeps every pinned Console source byte-identical, with current hashes and honest docs", async () => {
  const crypto = await import("node:crypto");
  const sha = (path) => crypto.createHash("sha256").update(readFileSync(path)).digest("hex");
  const source = (name) => join(canonicalRoot, name);
  const changed = ["AgentColumn.jsx", "AgentSlot.jsx", "ConsoleFlow.jsx", "ConsoleViews.jsx", "ConsoleViews.test.jsx", "FullScreen.jsx", "TopologyView.jsx", "console.css", "fullScreen.test.jsx", "useConsoleWidths.js"];
  for (const name of changed) {
    expect(sha(source(name)), `${name} copy`).toBe(sha(join(process.cwd(), "src/agent-run", name)));
  }
  const pinned = new Set();
  for (const line of readFileSync(source("agent-run.sha256"), "utf8").split("\n")) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (match) {
      pinned.add(match[2]);
      expect(sha(source(match[2])), match[2]).toBe(match[1]);
    }
  }
  for (const name of changed) expect(pinned.has(name), `${name} remains pinned`).toBe(true);
  const mock = readFileSync(join(process.cwd(), "src/mocks/ConsoleMock.jsx"), "utf8");
  expect(mock).toContain("flowControls={liveControl}");
  expect(mock).not.toContain("verdict: \"held\"");
  const readme = readFileSync(source("README.md"), "utf8");
  expect(readme).toContain('import ConsoleViews, { nextConsoleStep } from "./agent-run/ConsoleViews.jsx"');
  expect(readme).toContain("then calls `onAsk(text)` at once");
  expect(readme).not.toContain("fill only, then Send");
  expect(readme).toContain("2026-12-08-console-then-details.md");
});

function fixtureRun(overrides = {}) {
  return { hops, shown: hops, live: { shown: hops, done: true, playing: false, stepForward: vi.fn() }, selected: null, onSelect: vi.fn(), onClose: vi.fn(), JsonView: Json, mode: "mock", runKey: "run-one", ...overrides };
}
