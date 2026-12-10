import { Children, isValidElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import ShellBar from "../top-menu/ShellBar.jsx";
import { AgentHoldContext, AgentSlotProvider, AgentSlot } from "./AgentSlot";
import { ConsumerViewContext } from "./consumerView";
import StepDetailPanel from "../evidence/StepDetailPanel.jsx";
import AgentRunLayout from "./AgentRunLayout";
import FullScreen from "./FullScreen";
import ViewSwitch from "./ViewSwitch";
import { runProgress } from "./ConsoleFlow";
import TopologyView from "./TopologyView";
import useConsoleWidths, { useDiagramHeight, useEvidenceHeight } from "./useConsoleWidths";
import { useMediaQuery } from "./FlowControls";
import TokensView, { RawToken } from "./TokensView";
import { tokensOf } from "./tokenChain";
import { norm } from "./tryNext.js";
import "./console.css";

export const consoleViewKey = (labId) => `agentRun.console:${labId}`;
export function startConsoleViewOf(labId, env, search = globalThis.location?.search || "") {
  try {
    const q = new URLSearchParams(search);
    if (q.has("details") || q.get("story") === "1") return "details";
    if (["classic", "full", "consumer", "site"].some((key) => q.has(key))) return "console";
  } catch { /* no address bar */ }
  try {
    const stored = sessionStorage.getItem(consoleViewKey(labId));
    const kept = ["console", "details"].includes(stored) ? stored : JSON.parse(stored || "null");
    if (["console", "details"].includes(kept)) return kept;
  } catch { /* no storage, or an older plain-text value */ }
  return ["classic", "full", "consumer", "site"].includes(env) ? "console" : ["console", "details"].includes(env) ? env : "console";
}
function useConsoleView(labId) {
  const [view, setView] = useState(() => {
    try { return startConsoleViewOf(labId, import.meta.env?.VITE_START_VIEW); } catch { return startConsoleViewOf(labId); }
  });
  const go = useCallback((next) => {
    if (!["console", "details"].includes(next)) return;
    setView(next);
    try { sessionStorage.setItem(consoleViewKey(labId), JSON.stringify(next)); } catch { /* this page only */ }
  }, [labId]);
  return [view, go];
}

// A banner quotes the run, never a guessed policy. Different protocol adapters record this at their own hop.
export function refusalOf(hops = []) {
  const hop = hops.find((h) => h?.verdict === "deny");
  if (!hop) return null;
  const body = hop.response?.body && typeof hop.response.body === "object" ? hop.response.body : {};
  const reason = hop.decision?.reasons?.filter(Boolean).join("; ") || body.error_description || body.reason || hop.label || hop.narrative;
  const policy = hop.decision?.by || hop.policy || body.policy;
  const bodyReason = body.error_description || body.reason;
  const detailedReason = [reason, bodyReason && !reason?.includes(bodyReason) ? bodyReason : null].filter(Boolean).join("; ");
  return { hop, policy, reason: [policy, policy && detailedReason !== policy && detailedReason ? ` — ${detailedReason}` : !policy ? detailedReason : ""].filter(Boolean).join("") || hop.title };
}

// Step is an action on the lab's existing reveal controller. No fetch, ask, replay, local hop index or other cursor.
export const nextConsoleStep = ({ hops = [], live = {} } = {}) => {
  const revealed = live.revealed ?? live.shown?.length ?? 0;
  return !live.done && !live.playing && !live.held && revealed < (live.total ?? hops.length)
    && hops.slice(revealed).some((hop) => hop?.verdict !== "skip") && typeof live.stepForward === "function";
};

function ConsolidatedToken({ token, mode, JsonView, onPop }) {
  return (
    <li className="console-token" data-testid={`console-token-${token.idx}`}>
      <button type="button" className="console-pop" onClick={onPop} aria-label={`Pop out token ${token.idx}`}>↗<span className="sr-only">Pop out token {token.idx}</span></button>
      <details>
        <summary role="button" tabIndex={0} aria-label={`Expand ${token.role.toLowerCase()}`}><span>{token.idx}. {token.role}</span></summary>
        <div className="console-token__evidence">
          {!token.payload && <p>{token.masked ? "Masked by the lab: not decoded on this page" : "Could not be read"}{token.unreadable && <code>{token.raw}</code>}</p>}
          {token.payload && <>
            {token.raw ? <RawToken raw={token.raw} /> : <p>The raw token is redacted in this mode; its decoded header and claims are below.</p>}
            {JsonView && <div className="tk-diff__cols"><JsonView value={token.header} label="Header: how it is signed" testId="console-token-header" /><JsonView value={token.payload} label="Claims: what it says" testId="console-token-claims" /></div>}
          </>}
          {mode === "mock" && <p className="console-mock">MOCK · from this lab’s example run. Decoding is not signature verification.</p>}
        </div>
      </details>
    </li>
  );
}

function TraceEntry({ hop, hops, expanded, onExpand, onPop, JsonView, labId, explanation }) {
  return (
    <li data-verdict={hop.verdict} data-testid={`console-trace-${hop.n}`}>
      <button type="button" className="console-pop" aria-label={`Pop out step ${hop.n}`} title={explanation} onClick={onPop}>↗<span className="sr-only">Pop out step {hop.n}</span></button>
      <details open={expanded}>
        <summary role="button" tabIndex={0} aria-label={`Expand step ${hop.n}${explanation ? `: ${explanation}` : ""}`} onClick={(e) => { e.preventDefault(); onExpand(expanded ? null : hop.n); }}><span>{hop.n}. {hop.title}</span>{explanation && <small className="console-trace__why">{explanation}</small>}</summary>
        {expanded && <StepDetailPanel compact="trace" hops={hops} selected={hop.n} onSelect={(n) => onExpand(n)} onClose={() => onExpand(null)} JsonView={JsonView} labId={labId} />}
      </details>
    </li>
  );
}

function EvidencePanel({ name, collapsed, onToggle, children, className = "", height }) {
  const bodyId = `console-panel-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return <section className={`console-side console-collapsible${collapsed ? " console-collapsible--collapsed" : ""} ${className}`} aria-label={name} data-collapsed={collapsed ? "true" : "false"} style={{ "--console-panel-height": `${height}px` }}>
    {children(collapsed, <button type="button" className="console-collapse" aria-expanded={!collapsed} aria-controls={bodyId} aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}`} onClick={onToggle} title={`${collapsed ? "Expand" : "Collapse"} ${name}`}>{collapsed ? "+" : "−"}</button>, bodyId)}
  </section>;
}

const DEFAULT_STEPS = [
  { label: "You ask", text: "Pick a preset to fill Chat, review or edit it, then Send. Or type your own message." },
  { label: "The agent works", text: "The agent carries out the request through the connections this lab provides." },
  { label: "Checks happen", text: "Only the requests and policy decisions this run reports become evidence." },
  { label: "You inspect the run", text: "Activity, tokens and Show details reveal what was actually recorded." },
];
function ConsoleIntro({ intro }) {
  const { title = "Agent Console", summary = "Ask the agent a question, then inspect the recorded requests, responses and tokens." } = intro || {};
  const phone = useMediaQuery("(max-width: 600px)");
  const steps = Array.from({ length: 4 }, (_, i) => intro?.steps?.[i] || DEFAULT_STEPS[i]);
  const journey = <ol className="console-journey" aria-label="How the agent works">{steps.map(({ label, text }, i) => <li key={`${label}:${i}`}><strong>{label}</strong><span>{text}</span></li>)}</ol>;
  return <header className="console-intro">
    <div className="console-intro__description">
      <div className="console-intro__head"><h1 className="console-title">{title}</h1>{intro?.help && <a className="console-help" href={intro.help.href}>{intro.help.label}</a>}</div>
      <p className="console-summary">{summary}</p>
    </div>
    {phone ? <details className="console-journey-fold"><summary>How the agent works</summary>{journey}</details> : journey}
  </header>;
}

function ApiReference({ apis }) {
  return <dl className="console-api-reference">{apis.map(({ term, description, example }) => <div key={term}><dt>{term}</dt><dd>{description}{example && <span className="console-api-reference__call"><span className="console-api-reference__label">Example API call</span><code className="console-api-reference__example">{example}</code></span>}</dd></div>)}</dl>;
}

function Console({ prompts = [], busy = false, onFill, agent, agentProps, labId, run, graph, intro, poppyFlow = false, usedPrompts = [] }) {
  const hops = run?.hops || [];
  // An explicit error outranks residual hops from the previous request; explicit false means evidence is deferred.
  // Hide prepared diagram/evidence until that request succeeds; legacy consumers supply neither field.
  const evidenceFailed = run?.error != null && run.error !== false && run.error !== "";
  const evidencePending = !evidenceFailed && run?.evidenceReady === false;
  const evidenceUnavailable = evidenceFailed || evidencePending;
  const [traceCollapsed, setTraceCollapsed] = useState(false);
  const [tokensCollapsed, setTokensCollapsed] = useState(false);
  const traceHeight = useEvidenceHeight(labId, "Agent activity", traceCollapsed);
  const tokensHeight = useEvidenceHeight(labId, "Active Tokens", tokensCollapsed);
  const rowHeight = Math.max(traceCollapsed ? 44 : traceHeight.height, tokensCollapsed ? 44 : tokensHeight.height);
  // Prompt and Send stay above the first-viewport fold; longer transcripts scroll locally.
  // Saved/larger evidence still takes its requested height.
  const workspaceHeight = Math.max(rowHeight, agent && !(traceCollapsed && tokensCollapsed) ? 200 : 44);
  const sizing = useConsoleWidths(labId, { traceCollapsed, tokensCollapsed });
  const diagram = useDiagramHeight(labId);
  // Every advertised height is the actual canvas height; fitting owns readability at the 160px minimum.
  const [traceExpanded, setTraceExpanded] = useState(null);
  const [expanded, setExpanded] = useState(null); // { kind, id }
  const shown = run?.shown ?? run?.live?.shown ?? hops;
  // Evidence redaction never unlocks prompts while a real approval is outstanding, including legacy hop-only runs.
  const held = run?.live?.held ?? ["held", "obligation"].includes(shown.filter(Boolean).at(-1)?.verdict);
  const shownIds = new Set(shown.filter(Boolean).map((h) => h.n));
  const shownKey = [...shownIds].join(",");
  // Only the diagram sees the full run, for its grey future-edge geometry. Evidence can never outrun the reveal.
  const evidenceHops = evidenceUnavailable ? [] : hops.filter((h) => shownIds.has(h.n));
  const refusal = run?.stop?.message ? { hop: { to: "the tools/call" }, reason: run.stop.message } : refusalOf(evidenceHops);
  const selectedHop = expanded?.kind === "trace" ? evidenceHops.find((h) => h.n === expanded.id) : null;
  const selectedToken = expanded?.kind === "token" ? tokensOf(evidenceHops).find((t) => t.idx === expanded.idx) : null;
  const tokenTokens = tokensOf(evidenceHops);
  const selectTokenId = (id) => {
    const token = tokenTokens.find((t) => t.id === id);
    if (!token) return;
    setExpanded({ kind: "token", idx: token.idx });
    select(token.seen[0]?.n);
  };
  const selectTokenStep = (n) => {
    select(n);
    const next = tokenTokens.find((t) => t.seen.some((s) => s.n === n));
    if (next) setExpanded({ kind: "token", idx: next.idx });
  };
  useEffect(() => { setTraceExpanded(null); setExpanded(null); }, [run?.runKey, evidenceUnavailable]);
  useEffect(() => {
    if (traceExpanded != null && !shownIds.has(traceExpanded)) setTraceExpanded(null);
    if (expanded?.kind === "trace" && !shownIds.has(expanded.id)) setExpanded(null);
    if (expanded?.kind === "token" && !tokensOf(evidenceHops).some((t) => t.idx === expanded.idx)) setExpanded(null);
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps -- only the revealed run's identity set, not a fresh equivalent array
  const select = (n) => run?.onSelect?.(n);
  // Step is an optional lab wiring on the real composer (composer.step), beside Send.
  // The kit does not own a second reveal controller or render a second chat implementation.
  const categories = [...new Set(prompts.map((p) => p.category).filter(Boolean))];
  const promptBlocked = Boolean(busy || held);
  const [selectedCategory, setSelectedCategory] = useState(categories[0] || "");
  const consoleRoot = useRef(null);
  const category = categories.includes(selectedCategory) ? selectedCategory : categories[0] || "";
  // No invented category: unlabelled prompts stay in their own neutral, always-visible group.
  const promptGroups = [
    ...(prompts.some((p) => !p.category) ? [{ category: "", items: prompts.filter((p) => !p.category) }] : []),
    ...(category ? [{ category, items: prompts.filter((p) => p.category === category) }] : []),
  ];
  // Never represent either unavailable state as zero tokens.
  const tokenCount = evidenceUnavailable ? null : tokensOf(evidenceHops).length;
  const evidenceError = evidenceFailed ? (typeof run.error === "string" ? run.error : run.error?.message || "The run evidence could not be loaded.") : "";
  const evidenceState = (pendingText) => evidenceFailed ? <div className="console-evidence-state" role="alert" data-testid="console-evidence-error">
    <p>Run evidence is unavailable: {evidenceError}. No token claims are inferred.</p>
    {typeof run.retry === "function" && <button type="button" className="console-retry" onClick={run.retry}>Try evidence again</button>}
  </div> : <p className="console-empty console-evidence-state" role="status" aria-label="Loading prepared evidence" data-testid="evidence-pending">{pendingText}</p>;
  const used = new Set(usedPrompts.map(norm));
  const [filled, setFilled] = useState(null);
  // The moved agent's own controlled draft is the single selection source;
  // neither the slot nor its one persistent element is cloned or rewired.
  const draft = agentProps?.composer?.value;
  useEffect(() => {
    if (filled !== null && draft !== filled) setFilled(null);
  }, [draft, filled]);
  const fillPreset = (text, event) => {
    if (busy || held) return;
    // The parent-controlled draft is also updated here, synchronously. Selecting
    // again before the clearing effect runs must not leave stale selected state.
    flushSync(() => { setFilled(text); onFill?.(text); });
    const host = event?.currentTarget?.closest(".console-view") || consoleRoot.current;
    host?.querySelector('[data-testid="composer-input"]')?.focus({ preventScroll: true });
  };
  const explain = typeof intro?.step === "function" ? intro.step : () => null;
  const hasDiagram = hops.length > 0 || Boolean(graph?.nodes?.length);
  const popToken = selectedToken && <TokensView shown={evidenceHops} selectedTokenId={selectedToken.id} onSelectToken={selectTokenId} selected={selectedToken.seen[0]?.n} onSelect={selectTokenStep} JsonView={run?.JsonView} expectAct={run?.expectAct} />;
  return (
    <>
    <main className="console-view" id="main" data-testid="console-view" ref={consoleRoot}>
      <ConsoleIntro intro={intro} />
      <section className="console-diagram console-card" aria-label="Request flow">
        <h2 className="console-label">How your agent works</h2>
        {refusal && <p className="console-refusal" role="status" data-testid="console-refusal" data-state={run?.stop ? "error" : "refused"}><strong>{run?.stop ? "Stopped at" : "Refused at"} {refusal.hop.to}</strong>: {refusal.reason}</p>}
        {!!hops.length && !evidenceUnavailable && (() => { const p = runProgress({ hops, shown, decision: run?.decision }); const stopped = run?.stop?.message; return <p className="sr-only" role="status" data-testid="console-progress-status" data-state={stopped ? "error" : p.state}>{stopped ? `Run stopped with an error. ${stopped}` : p.accessible}</p>; })()}
        <div className="console-diagram__canvas" data-testid="console-diagram-canvas" data-empty={!hops.length ? "true" : undefined} style={{ height: diagram.height }}>
          {hasDiagram && !evidenceUnavailable ? <TopologyView hops={hops} shown={shown} selected={run?.selected} onSelect={select} graph={graph} JsonView={run?.JsonView} runKey={run?.runKey} futureEdges fitRoutes poppyFlow={poppyFlow} explain={intro?.node} /> : evidenceUnavailable ? evidenceState("Reading the run’s evidence. The request flow will appear when it is ready.") : null}
          {!hops.length && !evidenceUnavailable && <p className="console-empty" data-testid="console-empty-run">Ask the agent a question. Only the steps the run actually reports will appear here.</p>}
        </div>
        <div className="console-diagram__resize" role="separator" tabIndex={0} aria-label="Diagram height" aria-orientation="horizontal" aria-valuemin={160} aria-valuemax={720} aria-valuenow={diagram.height} aria-valuetext={`${diagram.height} pixel diagram height`} title="Drag or use arrow keys to resize the diagram" onKeyDown={diagram.onKeyDown} onPointerDown={diagram.onPointerDown} onDoubleClick={diagram.onDoubleClick}><span aria-hidden="true" /></div>
      </section>
      <section className="console-grid console-card" ref={sizing.grid} style={sizing.wide ? { gridTemplateColumns: sizing.template, "--console-row-height": `${rowHeight}px`, "--console-workspace-height": `${workspaceHeight}px` } : { "--console-row-height": `${rowHeight}px`, "--console-workspace-height": `${workspaceHeight}px` }} data-seven-tracks={sizing.wide ? "" : undefined} aria-label="Agent run console">
        <section className="console-prompts console-side" aria-label="Preset prompts">
          <h2 className="console-label">Preset prompts</h2>
          {categories.length > 1 && <label className="console-category-select"><span className="console-label">Category</span><select aria-label="Category" value={category} onChange={(e) => setSelectedCategory(e.target.value)}>{categories.map((name) => <option value={name} key={name}>{name}</option>)}</select></label>}
          <div className="console-panel-body">
            {promptGroups.length ? promptGroups.map(({ category: heading, items }) => (
              <div className="console-category" role="group" aria-label={heading || "Prompts"} key={heading || "Prompts"}>
                {heading && <h3 className="sr-only">{heading}</h3>}
                {items.map((p) => {
                  const tried = used.has(norm(p.text));
                  const selected = tried || norm(filled) === norm(p.text);
                  return <button type="button" className={`console-prompt${tried ? " console-prompt--used" : ""}`} key={p.id} aria-pressed={selected} aria-label={`${p.text}${tried ? " (used)" : ""}`} aria-disabled={promptBlocked ? "true" : undefined} title={busy && !held ? "Wait for this run to finish" : held ? "Answer the pending approval before starting another run" : tried ? "Already used — fill the composer again" : undefined} onClick={(event) => fillPreset(p.text, event)} data-testid={`console-prompt-${p.id}`}>{p.text}</button>;
                })}
              </div>
            )) : <p className="console-empty" data-testid="console-no-prompts">This lab supplies no preset prompts. Type a message in Chat instead.</p>}
          </div>
        </section>
        {sizing.handles.chat && <div {...sizing.handles.chat}><span /></div>}
        <section className="console-chat" aria-label="Chat">
          <div className="console-chat__head"><h2 className="console-label">Chat</h2><span className="console-chat__hint">Send runs the message. Step reveals one entry.</span></div>
          {agent}
        </section>
        <EvidencePanel name="Agent activity" className="console-trace" collapsed={traceCollapsed} onToggle={() => setTraceCollapsed((value) => !value)} height={traceHeight.height}>{(collapsed, toggle, bodyId) => <>
          <h2 className="console-label"><span className="console-label__title">Agent activity</span>{toggle}</h2>
          {!collapsed && <div id={bodyId} className="console-panel-body">
            {evidenceUnavailable ? evidenceState("Reading the run’s evidence. Activity will appear when it is ready.") : !shown.length ? <p className="console-empty">No trace entries yet. The run’s own requests and responses appear here.</p> : (
              <ol className="console-trace__list">{shown.filter(Boolean).map((h) => <TraceEntry key={h.n} hop={h} hops={evidenceHops} expanded={traceExpanded === h.n} onExpand={(n) => { setTraceExpanded(n); if (n != null) select(n); }} onPop={() => setExpanded({ kind: "trace", id: h.n })} JsonView={run?.JsonView} labId={labId} explanation={explain(h)} />)}</ol>
            )}
          </div>}
          <div {...traceHeight.handle}><span aria-hidden="true" /></div>
        </>}</EvidencePanel>
        {sizing.handles.evidence && <div {...sizing.handles.evidence}><span /></div>}
        <EvidencePanel name="Active Tokens" className="console-tokens" collapsed={tokensCollapsed} onToggle={() => setTokensCollapsed((value) => !value)} height={tokensHeight.height}>{(collapsed, toggle, bodyId) => <>
          <h2 className="console-label"><span className="console-label__title">Token chain</span><span className="console-count" aria-label={tokenCount == null ? "Active token count unavailable" : `${tokenCount} active tokens`}>{tokenCount ?? "—"}</span>{run?.mode === "mock" && <span>MOCK</span>}{toggle}</h2>
          {!collapsed && <div id={bodyId} className="console-panel-body">
            {evidenceUnavailable ? evidenceState("Reading run evidence. Active tokens will appear when they are ready.") : !tokenCount ? <p className="console-empty" data-testid="tokens-empty">{evidenceHops.length ? "No tokens in the revealed entries yet." : hops.length ? "No token is visible yet. Reveal a step that carries one." : "No token has been carried yet. Nothing is fabricated for an empty run."}</p> : (
              <ol className="console-token__list">{tokensOf(evidenceHops).map((token) => <ConsolidatedToken key={token.id} token={token} mode={run?.mode} JsonView={run?.JsonView} onPop={() => selectTokenId(token.id)} />)}</ol>
            )}
          </div>}
          <div {...tokensHeight.handle}><span aria-hidden="true" /></div>
        </>}</EvidencePanel>
      </section>
    </main>
    {/* Outside <main>: FullScreen can inert the complete Console page and its shell, not just local panels. */}
    {selectedHop && <FullScreen modal label={`Trace step ${selectedHop.n}: ${selectedHop.title}`} onClose={() => setExpanded(null)}><StepDetailPanel hops={evidenceHops} selected={selectedHop.n} onSelect={(n) => { select(n); setExpanded({ kind: "trace", id: n }); }} onClose={() => setExpanded(null)} JsonView={run?.JsonView} labId={labId} /></FullScreen>}
    {selectedToken && <FullScreen modal label={`Active token ${selectedToken.idx}: ${selectedToken.role}`} onClose={() => setExpanded(null)}>{popToken}</FullScreen>}
    </>
  );
}

function ownsLayout(root) {
  return Children.toArray(root).some((child) => isValidElement(child) && (child.type === AgentRunLayout || ownsLayout(child.props?.children)));
}

// One lab element, one ShellBar, one agent host. Only Console and Details move that host; neither view
// owns an AgentColumn. No Classic destination, Story controller or pop-up story wiring belongs here.
// run: { hops (all reported), shown (revealed), live (the lab's useRevealedHops), selected, onSelect,
//        runKey, JsonView, expectAct, mode: "mock" | "real", evidenceReady, error, retry, decision }.
// evidenceReady: false reports deferred evidence; error reports a failed request; retry optionally re-requests it.
// An optional run.decision (outcome/decision/status string) distinguishes a passing test's expected
// refusal from the run's outcome. Hop evidence still retains the actual refusal.
export default function ConsoleViews(props) {
  const { details } = props;
  if (details && typeof details !== "function" && ownsLayout(details)) throw new Error("ConsoleViews element details must wrap <AgentSlot />, not own an AgentRunLayout");
  return <ConsoleFrame {...props} />;
}

function ConsoleFrame({ labId, prompts = [], usedPrompts, busy, onFill, shellBar = {}, agent, layoutProps = {}, details, overlays, run, graph, intro, poppyFlow = false, externalHeader = false, onViewChange = null }) {
  const [view, go] = useConsoleView(labId);
  const shown = run?.shown ?? run?.live?.shown ?? run?.hops ?? [];
  const held = run?.live?.held ?? ["held", "obligation"].includes(shown.filter(Boolean).at(-1)?.verdict);
  const hold = useMemo(() => held ? { reason: "Answer the pending approval before starting another run." } : null, [held]);
  const [apiOpen, setApiOpen] = useState(false);
  const menuButton = useRef(null);
  const [host] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "ca-agent-host";
    el.style.display = "contents";
    return el;
  });
  const attach = useCallback((node) => { if (node && host && host.parentNode !== node) node.appendChild(host); }, [host]);
  useEffect(() => () => host?.remove(), [host]);
  const slot = <AgentSlot />;
  const placedAgent = <div className={view === "console" ? "console-agent" : "console-agent--standard"} data-flow={view}>{agent}</div>;
  // Console is the working surface, not an outer-Story controller. Details keeps the lab's
  // existing Demo | Story and lifecycle behavior in the same shared ShellBar.
  const brandedShell = view === "console"
    ? { ...shellBar, brand: { ...shellBar.brand, logo: { src: "./branding/ping-identity.svg", alt: "Ping Identity", width: 138, height: 24 } }, demoStory: undefined }
    : shellBar;
  // An external lab shell composes its current lab controls itself, before these kit-only switches.
  // Feeding the emitted controls back into lab extras would recursively retain stale destinations.
  const own = externalHeader ? null : shellBar.extra;
  const ownNode = own && typeof own === "object" && "node" in own ? own.node : own;
  const ownSheet = own && typeof own === "object" && "sheet" in own ? own.sheet : null;
  const switches = (sheet = false) => <>
    {view !== "console" && <ViewSwitch sheet={sheet} label="Console view" onSwitch={() => go("console")} title="Back to the Console, same conversation" />}
    {view !== "details" && <ViewSwitch sheet={sheet} label="Show details" onSwitch={() => go("details")} title="Today’s agent and evidence page, same conversation" />}
  </>;
  const apiAction = (sheet = false) => <button type="button" className="tbtn" aria-haspopup="dialog" onClick={() => {
    if (sheet) menuButton.current = document.activeElement;
    setApiOpen(true);
  }} data-top-menu-close={sheet ? true : undefined} data-testid={sheet ? "extra-api-guide-sheet" : "extra-api-guide"}>Understand the APIs</button>;
  const extra = useMemo(() => ({ node: <>{ownNode}{apiAction()}{switches()}</>, sheet: <>{ownSheet}{apiAction(true)}{switches(true)}</> }), [ownNode, ownSheet, view, go]); // eslint-disable-line react-hooks/exhaustive-deps -- the actions close over the current stable view controller
  useLayoutEffect(() => { if (externalHeader) onViewChange?.(view, extra); }, [externalHeader, onViewChange, view, extra]);
  const layout = <AgentRunLayout {...layoutProps} labId={layoutProps.labId ?? labId} view={view} evidence={view === "details" ? layoutProps.evidence : null} agent={placedAgent} />;
  return <ConsumerViewContext.Provider value={{ view, consumer: false, skin: "details", live: run?.live ?? null, stop: run?.stop ?? null }}>
    <AgentHoldContext.Provider value={hold}>
    <AgentSlotProvider value={attach}>
      {!externalHeader && <ShellBar {...brandedShell} extra={extra} />}
      <div className="ca-view" data-ca-view={view}>
        {view === "console" ? <Console prompts={prompts} usedPrompts={usedPrompts} busy={busy} onFill={onFill} labId={labId} agent={slot} agentProps={agent?.props} run={run} graph={graph} intro={intro} poppyFlow={poppyFlow} />
          : (typeof details === "function" ? details(slot) : details)}
      </div>
      {host && createPortal(layout, host)}
      {apiOpen && <FullScreen modal label="Understand the APIs" onClose={() => { setApiOpen(false); menuButton.current = null; }} returnFocusRef={menuButton}><h2>Understand the APIs</h2><ApiReference apis={intro?.apis?.length ? intro.apis : [{ term: "The run’s API calls", description: "Choose a preset or send a message. The Activity panel shows the actual request and response for each recorded step; no example host is invented for this lab." }]} /></FullScreen>}
      {overlays}
    </AgentSlotProvider>
    </AgentHoldContext.Provider>
    </ConsumerViewContext.Provider>;
}
