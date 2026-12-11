import PingSpinner from "./PingSpinner";
import { Children, isValidElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ShellBar from "../top-menu/ShellBar.jsx";
import { AgentHoldContext, AgentPresetContext, AgentResetContext, AgentSlotProvider, AgentSlot } from "./AgentSlot";
import { ConsumerViewContext } from "./consumerView";
import StepDetailPanel from "../evidence/StepDetailPanel.jsx";
import AgentRunLayout from "./AgentRunLayout";
import FullScreen from "./FullScreen";
import ViewSwitch from "./ViewSwitch";
import { runProgress } from "./ConsoleFlow";
import TopologyView from "./TopologyView";
import useConsoleWidths, { useDiagramHeight, useEvidenceHeight, useFillHeight, useShortScreen } from "./useConsoleWidths";
import { useMediaQuery } from "./FlowControls";
import useAutoStory from "../story/useAutoStory.js";
import TokensView, { RawToken } from "./TokensView";
import { tokensOf } from "./tokenChain";
import { norm } from "./tryNext.js";
import "./console.css";

export const consoleViewKey = (labId) => `agentRun.console:${labId}`;
export function startConsoleViewOf(labId, env, search = globalThis.location?.search || "", autoStory = false) {
  try {
    const q = new URLSearchParams(search);
    if (q.has("details") || (q.get("story") === "1" && !autoStory)) return "details";
    if (q.get("story") === "1") return "console";
    if (["classic", "full", "consumer", "site"].some((key) => q.has(key))) return "console";
  } catch { /* no address bar */ }
  try {
    const stored = sessionStorage.getItem(consoleViewKey(labId));
    const kept = ["console", "details"].includes(stored) ? stored : JSON.parse(stored || "null");
    if (["console", "details"].includes(kept)) return kept;
  } catch { /* no storage, or an older plain-text value */ }
  return ["classic", "full", "consumer", "site"].includes(env) ? "console" : ["console", "details"].includes(env) ? env : "console";
}
function useConsoleView(labId, autoStory, requestedView) {
  const controlled = ["console", "details"].includes(requestedView) ? requestedView : null;
  const previousControlled = useRef(controlled);
  const [view, setView] = useState(() => controlled || (() => {
    try { return startConsoleViewOf(labId, import.meta.env?.VITE_START_VIEW, globalThis.location?.search || "", autoStory); } catch { return startConsoleViewOf(labId, undefined, "", autoStory); }
  })());
  useLayoutEffect(() => {
    // Only a NEW external value is an instruction. Re-reading the old prop on every
    // parent render can undo Story's own switch before the shell receives its update.
    if (controlled && controlled !== previousControlled.current) setView(controlled);
    previousControlled.current = controlled;
  }, [controlled]);
  const go = useCallback((next) => {
    if (!["console", "details"].includes(next)) return;
    setView(next);
    try { sessionStorage.setItem(consoleViewKey(labId), JSON.stringify(next)); } catch { /* this page only */ }
  }, [labId]);
  return [view, go];
}

// A banner quotes the run, never a guessed policy. Different protocol adapters record this at their own hop.
function recordedTextReason(hop) {
  if (typeof hop.response?.text !== "string") return undefined;
  return hop.response.text.match(/(?:^|\r?\n)[ \t]*reason:[ \t]+([^\r\n]+)/)?.[1].trim() || undefined;
}

export function refusalOf(hops = []) {
  const hop = hops.find((h) => h?.verdict === "deny");
  if (!hop) return null;
  const body = hop.response?.body && typeof hop.response.body === "object" ? hop.response.body : {};
  const reason = hop.decision?.reasons?.filter(Boolean).join("; ") || body.error_description || body.reason || recordedTextReason(hop) || hop.label || hop.narrative;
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
    {children(collapsed, <button type="button" className="console-collapse" aria-expanded={!collapsed} aria-controls={collapsed ? undefined : bodyId} aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}`} onClick={onToggle} title={`${collapsed ? "Expand" : "Collapse"} ${name}`}>{collapsed ? "+" : "−"}</button>, bodyId)}
  </section>;
}

const DEFAULT_STEPS = [
  { label: "You ask", text: "Pick a preset to fill Chat and send it, or type your own message and press Send." },
  { label: "The agent works", text: "The agent carries out the request through the connections this lab provides." },
  { label: "Checks happen", text: "Only the requests and policy decisions this run reports become evidence." },
  { label: "You inspect the run", text: "Activity, tokens and Show details reveal what was actually recorded." },
];
function ConsoleIntro({ intro }) {
  const { title = "Agent Console", summary = "Ask the agent a question, then inspect the recorded requests, responses and tokens." } = intro || {};
  const steps = Array.from({ length: 4 }, (_, i) => intro?.steps?.[i] || DEFAULT_STEPS[i]);
  const apis = intro?.apis?.length ? intro.apis : [{ term: "The run’s API calls", description: "Choose a preset or send a message. The Activity panel shows the actual request and response for each recorded step; no example host is invented for this lab." }];
  return <header className="console-intro">
    <div className="console-intro__head"><h1 className="console-title">{title}</h1>{intro?.help && <a className="console-help" href={intro.help.href}>{intro.help.label}</a>}</div>
    <p className="console-summary">{summary}</p>
    <ol className="console-journey" aria-label="How the agent works">{steps.map(({ label, text }, i) => <li key={`${label}:${i}`}><strong>{label}</strong><span>{text}</span></li>)}</ol>
    <details className="console-api-guide"><summary>Understand the APIs</summary><dl>{apis.map(({ term, description, example }) => <div key={term}><dt>{term}</dt><dd>{description}{example && <span className="console-api-guide__call"><span className="console-api-guide__label">Example API call</span><code className="console-api-guide__example">{example}</code></span>}</dd></div>)}</dl></details>
  </header>;
}

// Reserve the actual composer and transcript content rather than clipping the idle greeting.
// An ordinary conversation needs only one row; an explicitly measured complete greeting may be larger
// without turning every short chat answer into a 480px column on a phone.
export const stackedContentHeight = (head, dock, transcript = 96, greeting = transcript !== 96) => Math.min(greeting ? 480 : 320, Math.max(200, Math.ceil(head + dock + transcript + (greeting ? 20 : 0))));
function Console({ prompts = [], busy = false, resetPending = false, presetPending = false, onPreset, agent, agentAttachment = 0, agentProps, composerDraft, labId, run, graph, actorAliases, intro, poppyFlow = false, usedPrompts = [] }) {
  const hops = run?.hops || [];
  // An explicit error outranks residual hops from the previous request; explicit false means evidence is deferred.
  // Hide prepared diagram/evidence until that request succeeds; legacy consumers supply neither field.
  const evidenceFailed = run?.error != null && run.error !== false && run.error !== "";
  const evidencePending = !evidenceFailed && run?.evidenceReady === false;
  const evidenceUnavailable = evidenceFailed || evidencePending;
  const firePreset = (text) => {
    if (presetPending || (!resetPending && (busy || held))) return false;
    // The mounted agent publishes the exact fill and consumes this request once through Send.
    onPreset?.(text);
    return true;
  };
  const [traceCollapsed, setTraceCollapsed] = useState(false);
  const [tokensCollapsed, setTokensCollapsed] = useState(false);
  const sizing = useConsoleWidths(labId, { traceCollapsed, tokensCollapsed });
  const fill = useFillHeight(sizing.grid, sizing.wide && !traceCollapsed && !tokensCollapsed);
  const traceHeight = useEvidenceHeight(labId, "Agent activity", traceCollapsed);
  const tokensHeight = useEvidenceHeight(labId, "Active Tokens", tokensCollapsed);
  const rowHeight = Math.max(traceCollapsed ? 44 : traceHeight.height, tokensCollapsed ? 44 : tokensHeight.height);
  // Prompt and Send stay above the first-viewport fold; longer transcripts scroll locally.
  // Saved/larger evidence still takes its requested height.
  // The upstream Chat floor is bounded by the retained evidence panels.
  const short = useShortScreen();
  const chatFloor = agent ? (sizing.wide ? (short ? 300 : 340) : 200) : 44;
  const chat = useRef(null);
  const [stackedChatHeight, setStackedChatHeight] = useState(chatFloor);
  const [chatTranscript, setChatTranscript] = useState(96);
  const [stackedHeadHeight, setStackedHeadHeight] = useState(27);
  const [dockHeight, setDockHeight] = useState(50);
  const measureStackedChat = useCallback(() => {
    if (sizing.wide || !agent || !chat.current) return;
    const root = chat.current;
    const head = root.querySelector('.console-chat__head');
    const dock = root.querySelector('.agentcol__dock');
    if (!dock) { root.style.removeProperty('--console-dock-height'); setChatTranscript(96); setStackedChatHeight(200); return; }
    const height = [...dock.children].reduce((sum, child) => {
      const style = getComputedStyle(child);
      if (style.position === 'absolute' || style.display === 'none') return sum;
      return sum + child.getBoundingClientRect().height + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
    }, 0);
    const starter = root.querySelector('.agentcol__scroll > .starters');
    const transcript = starter?.scrollHeight || 96;
    const headHeight = head?.getBoundingClientRect().height || 0;
    // Only explicit measured greeting content can use the 480px allowance; the
    // ordinary first browser fallback remains bounded at 320px.
    const greeting = Boolean(starter?.scrollHeight);
    const chatHeight = stackedContentHeight(headHeight, height, transcript, greeting);
    // Publish the clipped working height, not the overflowing dock's natural
    // content. Its children scroll together; Send stays inside the Chat card.
    const cappedDockHeight = Math.min(height, Math.max(0, chatHeight - headHeight - transcript));
    root.style.setProperty('--console-dock-height', `${cappedDockHeight}px`);
    setChatTranscript(transcript);
    setStackedHeadHeight(headHeight);
    setDockHeight(cappedDockHeight);
    setStackedChatHeight(chatHeight);
  }, [sizing.wide, agent]);
  useLayoutEffect(() => {
    measureStackedChat();
    const win = chat.current?.ownerDocument.defaultView;
    if (!win || sizing.wide) return undefined;
    const Observer = win.ResizeObserver || globalThis.ResizeObserver;
    const Mutations = win.MutationObserver || globalThis.MutationObserver;
    let observer = null;
    const starterObserver = Observer ? new Observer(measureStackedChat) : null;
    const observeChildren = () => {
      observer?.disconnect();
      starterObserver?.disconnect();
      observer = Observer ? new Observer(measureStackedChat) : null;
      const grid = chat.current;
      const card = grid?.querySelector('.console-chat');
      const dock = card?.querySelector('.agentcol__dock');
      // The persistent agent arrives through AgentSlot's portal after this
      // effect. Observe Chat as well as the current dock and its children; the
      // subtree observer rebinds on insertion without timers or a second agent.
      observer?.observe(card);
      if (dock) { observer?.observe(dock); for (const child of dock.children) observer?.observe(child); }
      const starter = chat.current?.querySelector('.agentcol__scroll > .starters');
      if (starter) starterObserver.observe(starter);
    };
    observeChildren();
    // After the deferred attachment, keep observing each inserted approval too.
    const mutations = Mutations && chat.current ? new Mutations(() => { observeChildren(); observeMutations(); measureStackedChat(); }) : null;
    const observeMutations = () => {
      mutations?.disconnect();
      if (!chat.current) return;
      mutations?.observe(chat.current, { childList: true, subtree: true });
      const card = chat.current.querySelector('.console-chat');
      if (card) mutations?.observe(card, { childList: true, subtree: true });
    };
    observeMutations();
    win.addEventListener('resize', measureStackedChat);
    return () => {
      win.removeEventListener('resize', measureStackedChat);
      observer?.disconnect();
      starterObserver?.disconnect();
      mutations?.disconnect();
      chat.current?.style.removeProperty('--console-dock-height');
    };
  }, [measureStackedChat, run?.runKey, agentAttachment]);
  // The observers own later content changes; slot attachment remounts these
  // subscriptions without waiting for an unrelated render.
  useEffect(() => {
    if (sizing.wide || !agent) return undefined;
    let active = true;
    queueMicrotask(() => { if (active) measureStackedChat(); });
    return () => { active = false; };
  }, [sizing.wide, agent, measureStackedChat]);
  const measuredStackedChat = Math.max(200, Math.ceil(stackedHeadHeight + dockHeight + chatTranscript + (chatTranscript !== 96 ? 20 : 0)));
  const stackedFloor = Math.max(chatFloor, Math.min(480, measuredStackedChat));
  // The desktop grid divides its 2:3:2 columns into this independently sized
  // working row; a stacked phone still reserves the taller measured Chat too.
  const workspaceHeight = sizing.wide ? Math.max(rowHeight, chatFloor) : Math.max(stackedFloor, stackedChatHeight);
  const diagram = useDiagramHeight(labId, { fitContent: Boolean(graph), resizeOnReset: true });
  // Every advertised height is the actual canvas height; fitting owns readability at the 160px minimum.
  const [traceExpanded, setTraceExpanded] = useState(null);
  const [expanded, setExpanded] = useState(null); // { kind, id }
  const shown = run?.shown ?? run?.live?.shown ?? hops;
  // Moving the reveal cursor is not an answer. A preserved later non-held hop is proof
  // that a recorded approval was answered; the whole-list fallback cannot treat its historical
  // held entry as still live. A truly terminal recorded hold remains explicitly blocking.
  const held = run?.live?.unresolvedHeld ?? run?.live?.held
    ?? ["held", "obligation"].includes(shown.filter(Boolean).at(-1)?.verdict);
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
  const promptBlocked = Boolean(busy || held || presetPending);
  const [selectedCategory, setSelectedCategory] = useState(categories[0] || "");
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
  const selectedDraft = composerDraft ?? agentProps?.composer?.value;
  const explain = typeof intro?.step === "function" ? intro.step : () => null;
  // Until a run's first entry (or first token) is on screen, its panel shows the dancing Ping mark, so the visitor knows it is coming.
  const awaiting = !evidenceFailed && !held && Boolean(busy || presetPending || run?.live?.playing);
  const waiting = (label) => <div className="console-evidence-wait"><PingSpinner size={56} label={label} /></div>;
  const hasDiagram = hops.length > 0 || Boolean(graph?.nodes?.length);
  const popToken = selectedToken && <TokensView shown={evidenceHops} selectedTokenId={selectedToken.id} onSelectToken={selectTokenId} selected={selectedToken.seen[0]?.n} onSelect={selectTokenStep} JsonView={run?.JsonView} expectAct={run?.expectAct} />;
  return (
    <>
    <main className="console-view" id="main" data-testid="console-view">
      <ConsoleIntro intro={intro} />
      <section className="console-diagram console-card" aria-label="Request flow">
        <h2 className="console-label">How your agent works</h2>
        {refusal && <p className="console-refusal" role="status" data-testid="console-refusal" data-state={run?.stop ? "error" : "refused"}><strong>{run?.stop ? "Stopped at" : "Refused at"} {refusal.hop.to}</strong>: {refusal.reason}</p>}
        {!!hops.length && !evidenceUnavailable && (() => { const p = runProgress({ hops, shown, decision: run?.decision }); const stopped = run?.stop?.message; return <p className="sr-only" role="status" data-testid="console-progress-status" data-state={stopped ? "error" : p.state}>{stopped ? `Run stopped with an error. ${stopped}` : p.accessible}</p>; })()}
        <div className="console-diagram__canvas" data-testid="console-diagram-canvas" data-empty={!hops.length ? "true" : undefined} style={{ height: diagram.height }}>
          {hasDiagram && !evidenceUnavailable ? <TopologyView hops={hops} shown={shown} selected={run?.selected} onSelect={select} graph={graph} actorAliases={actorAliases} JsonView={run?.JsonView} runKey={run?.runKey} futureEdges fitRoutes poppyFlow={poppyFlow} explain={intro?.node} onGeometryChange={diagram.onMeasure} /> : evidenceUnavailable ? evidenceState("Reading the run’s evidence. The request flow will appear when it is ready.") : null}
          {!hops.length && !evidenceUnavailable && <p className="console-empty" data-testid="console-empty-run">Ask the agent a question. Only the steps the run actually reports will appear here.</p>}
        </div>
        <div className="console-diagram__resize" role="separator" tabIndex={0} aria-label="Diagram height" aria-orientation="horizontal" aria-valuemin={160} aria-valuemax={720} aria-valuenow={diagram.height} aria-valuetext={`${diagram.height} pixel diagram height`} title="Drag or use arrow keys to resize; double-click for fitted height" onKeyDown={diagram.onKeyDown} onDoubleClick={diagram.onDoubleClick} onPointerDown={diagram.onPointerDown}><span aria-hidden="true" /></div>
      </section>
      <section className="console-grid console-card" ref={(node) => { sizing.grid.current = node; chat.current = node; }} style={sizing.wide ? { gridTemplateColumns: sizing.template, "--console-columns": sizing.template, "--console-trace-column": sizing.evidenceColumn, "--console-row-height": `${rowHeight}px`, "--console-workspace-height": `${workspaceHeight}px`, "--console-fill-height": `${Math.min(900, Math.max(workspaceHeight, fill))}px` } : { "--console-row-height": `${rowHeight}px`, "--console-workspace-height": `${workspaceHeight}px`, "--console-chat-height": `${stackedChatHeight}px`, "--console-chat-floor": `${chatFloor}px` }} data-seven-tracks={sizing.wide ? "" : undefined} data-stacked={!sizing.wide ? "true" : undefined} aria-label="Agent run console">
        <section className="console-prompts console-side" aria-label="Preset prompts">
          <h2 className="console-label">Preset prompts</h2>
          {categories.length > 1 && <label className="console-category-select"><span className="console-label">Category</span><select aria-label="Category" value={category} onChange={(e) => setSelectedCategory(e.target.value)}>{categories.map((name) => <option value={name} key={name}>{name}</option>)}</select></label>}
          <div className="console-panel-body">
            {promptGroups.length ? promptGroups.map(({ category: heading, items }) => (
              <div className="console-category" role="group" aria-label={heading || "Prompts"} key={heading || "Prompts"}>
                {heading && <h3 className="sr-only">{heading}</h3>}
                {items.map((p) => {
                  const tried = used.has(norm(p.text));
                  const selected = tried || norm(selectedDraft) === norm(p.text);
                  return <button type="button" className={`console-prompt${tried ? " console-prompt--used" : ""}`} key={p.id} aria-pressed={selected} aria-label={`${p.text}${tried ? " (used)" : ""}`} aria-disabled={promptBlocked ? "true" : undefined} title={presetPending ? "Watch the prompt fill before it sends" : resetPending ? "The selected prompt fills when Reset finishes" : busy && !held ? "Wait for this run to finish" : held ? "Answer the pending approval before starting another run" : tried ? "Already used — run again" : undefined} onClick={() => { firePreset(p.text); }} data-testid={`console-prompt-${p.id}`}><span>{p.text}</span>{tried && <span className="console-prompt__rerun" aria-hidden="true">↻ Run again</span>}</button>;
                })}
              </div>
            )) : <p className="console-empty" data-testid="console-no-prompts">This lab supplies no preset prompts. Type a message in Chat instead.</p>}
          </div>
        </section>
        {sizing.handles.chat && <div {...sizing.handles.chat}><span /></div>}
        <section className="console-chat" aria-label="Chat" data-testid="site-panel">
          <div className="console-chat__head"><h2 className="console-label">Chat</h2><span className="console-chat__hint">Send runs the message. Step reveals one entry.</span></div>
          {agent}
        </section>
        <EvidencePanel name="Agent activity" className="console-trace" collapsed={traceCollapsed} onToggle={() => setTraceCollapsed((value) => !value)} height={traceHeight.height}>{(collapsed, toggle, bodyId) => <>
          <h2 className="console-label"><span className="console-label__title">Agent activity</span>{toggle}</h2>
          {!collapsed && <div id={bodyId} className="console-panel-body">
            {awaiting && !(evidenceUnavailable ? 0 : shown.length) ? waiting("Agent activity is on its way…") : evidenceUnavailable ? evidenceState("Reading the run’s evidence. Activity will appear when it is ready.") : !shown.length ? <p className="console-empty">No trace entries yet. The run’s own requests and responses appear here.</p> : (
              <ol className="console-trace__list">{shown.filter(Boolean).map((h) => <TraceEntry key={h.n} hop={h} hops={evidenceHops} expanded={traceExpanded === h.n} onExpand={(n) => { setTraceExpanded(n); if (n != null) select(n); }} onPop={() => setExpanded({ kind: "trace", id: h.n })} JsonView={run?.JsonView} labId={labId} explanation={explain(h)} />)}</ol>
            )}
          </div>}
          <div {...traceHeight.handle}><span aria-hidden="true" /></div>
        </>}</EvidencePanel>
        {sizing.handles.evidence && <div {...sizing.handles.evidence}><span /></div>}
        <EvidencePanel name="Active Tokens" className="console-tokens" collapsed={tokensCollapsed} onToggle={() => setTokensCollapsed((value) => !value)} height={tokensHeight.height}>{(collapsed, toggle, bodyId) => <>
          <h2 className="console-label"><span className="console-label__title">Token chain</span><span className="console-count" aria-label={tokenCount == null ? "Active token count unavailable" : `${tokenCount} active tokens`}>{tokenCount ?? "—"}</span>{run?.mode === "mock" && <span>MOCK</span>}{toggle}</h2>
          {!collapsed && <div id={bodyId} className="console-panel-body">
            {awaiting && !tokenCount ? waiting("Token chain is on its way…") : evidenceUnavailable ? evidenceState("Reading run evidence. Active tokens will appear when they are ready.") : !tokenCount ? <p className="console-empty" data-testid="tokens-empty">{evidenceHops.length ? "No tokens in the revealed entries yet." : hops.length ? "No token is visible yet. Reveal a step that carries one." : "No token has been carried yet. Nothing is fabricated for an empty run."}</p> : (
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
// owns an AgentColumn. The optional story prop is the shared auto-Story data interface (ConsumerViews):
// { sendPrompt(text), answerHold(approve), runHops(), held, holdApproved, mode, modeKnown, overrides, site }.
// Console is its "site" destination; Details shows its evidence. No second run engine or lab wiring.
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

function ConsoleFrame({ labId, prompts = [], usedPrompts, busy, shellBar = {}, agent, agentProps, layoutProps = {}, details, overlays, run, graph, actorAliases, intro, poppyFlow = false, externalHeader = false, view: requestedView, onViewChange = null, site = {}, story = null }) {
  const [view, go] = useConsoleView(labId, Boolean(story), requestedView);
  const [preset, setPreset] = useState(null);
  const presetId = useRef(0);
  const failedResetInteraction = useRef(false);
  const presetRequestRef = useRef(null);
  const [resetPending, setResetPending] = useState(false);
  const resetRef = useRef(false);
  const prerequisitePending = useRef(false);
  const lockReset = useCallback((locked) => {
    resetRef.current = locked;
    // Stop the existing composer synchronously: its effects observe this lock only
    // after rendering, too late to prevent an already filled 600 ms Send timer.
    // Composer reads this ref synchronously in its submit/picked-timer guards,
    // before React has rendered the coordinator's state update.
    setResetPending(locked);
  }, []);
  const finishReset = useCallback((failed = false) => {
    prerequisitePending.current = false;
    // A failed prerequisite retains the draft but consumes its automatic Send.
    // The mounted composer respects this even if React applies request removal
    // before its retained-Reset cleanup effect runs.
    if (failed) presetCancelRef.current?.();
    lockReset(false);
    if (failed) presetRequestRef.current?.cancel?.();
  }, [lockReset]);
  const canReset = typeof layoutProps.onStartOver === "function";
  const canResetRef = useRef(canReset);
  canResetRef.current = canReset;
  const suppliedStartOver = useRef(null);
  suppliedStartOver.current = layoutProps.onStartOver;
  const suppliedReset = useRef(null);
  const agentPresent = useRef(Boolean(agent));
  agentPresent.current = Boolean(agent);
  const layoutSuccess = useCallback(() => window.dispatchEvent(new CustomEvent("lab:top-menu-reset-succeeded")), []);
  const resetPrompt = useCallback(() => {
    if (!canResetRef.current || (resetRef.current && !prerequisitePending.current)) return false;
    prerequisitePending.current = false;
    // Keep a selected preset and saved layout until the mounted AgentColumn
    // reports that the lab's complete deny/Reset operation actually succeeded.
    // Keep the request until the mounted AgentColumn's complete deny/Reset
    // operation succeeds; clearing it here loses a pick made on this direct path.
    const release = () => lockReset(false);
    if (!agentPresent.current) {
      // No AgentColumn owns the deferred reset. Its lab handler is already on this
      // shell event; do not retain a pick or wait for a listener that is not mounted.
      release();
      window.dispatchEvent(new CustomEvent("lab:top-menu-reset"));
      return undefined;
    }
    lockReset(true); // covers the lab prerequisite, then AgentColumn's deny plus reset
    try { window.dispatchEvent(new CustomEvent("lab:top-menu-reset")); }
    catch { release(); }
    return undefined;
  }, [lockReset]);
  const onReset = useCallback(() => {
    if (resetRef.current) return false;
    failedResetInteraction.current = false;
    const supplied = layoutProps.beforeReset || shellBar.beforeReset;
    let result;
    try { result = (supplied || shellBar.onReset)?.(); }
    catch {
      failedResetInteraction.current = true;
      finishReset(true);
      return false;
    }
    if (result === false) {
      if (!supplied) return false;
      failedResetInteraction.current = true;
      finishReset(true);
      return false;
    }
    if (!canResetRef.current) return false;
    // The gateway/default load is genuinely asynchronous. Clearing now would erase
    // the conversation even when that prerequisite later refuses or fails.
    if (result && typeof result.then === "function") {
      prerequisitePending.current = true;
      lockReset(true);
      Promise.resolve(result).then((ok) => {
        if (ok === false) return finishReset(true);
        resetPrompt();
      }, () => finishReset(true));
      return false;
    }
    // One coordinator drives both headers: lab prerequisite first, then deny/clear.
    resetPrompt();
    return false;
  }, [lockReset, resetPrompt, finishReset]);
  const shown = run?.shown ?? run?.live?.shown ?? run?.hops ?? [];
  const held = run?.live?.unresolvedHeld ?? run?.live?.held
    ?? ["held", "obligation"].includes(shown.filter(Boolean).at(-1)?.verdict);
  const hold = useMemo(() => held ? { reason: "Answer the pending approval before starting another run." } : null, [held]);
  const requestPreset = (text) => setPreset({ id: ++presetId.current, text, failedReset: failedResetInteraction.current });
  const finishPreset = (id) => setPreset((current) => current?.id === id ? null : current);
  const presetRequest = useMemo(() => preset && {
    ...preset,
    done: () => finishPreset(preset.id),
    cancel: () => finishPreset(preset.id),
  }, [preset]);
  presetRequestRef.current = presetRequest;
  useEffect(() => {
    if (!preset) return;
    const cancel = () => finishPreset(preset.id);
    if (!resetRef.current && (busy || held)) cancel(); // an active Reset retains its next pick
    // A prerequisite can dispatch this event after the pick was selected. That
    // event starts the coordinated deny/Reset phase, not a request to discard
    // the words which its successful completion must refill.
    // The Reset lock is already held when this listener runs. Its request
    // belongs to the mounted composer until that Reset succeeds or fails.
    // The mounted composer owns this request during Reset. There is no competing
    // listener here to cancel or release it at the coordinated event boundary.
    return undefined;
  }, [busy, held, preset]);
  const [host] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "ca-agent-host";
    el.style.display = "contents";
    return el;
  });
  const [agentAttachment, setAgentAttachment] = useState(0);
  const [composerDraft, setComposerDraft] = useState(undefined);
  const controlledDraft = agentProps?.composer?.value;
  const attach = useCallback((node) => {
    if (!node || !host || host.parentNode === node) return;
    node.appendChild(host);
    setAgentAttachment((value) => value + 1);
  }, [host]);
  useEffect(() => () => host?.remove(), [host]);
  const slot = <AgentSlot />;
  const presetCancelRef = useRef(null);
  const presetHost = useMemo(() => ({ request: presetRequest, resetPending, cancelPreset: (cancel) => { presetCancelRef.current = cancel; }, draftChanged: setComposerDraft, busy: busy || held }), [presetRequest, resetPending, busy, held]);
  const placedAgent = <div className={view === "console" ? "console-agent" : "console-agent--standard"} data-flow={view}>{agent}</div>;
  const auto = useAutoStory({ labId, site: story?.site || site, prompts, enabled: Boolean(story), overrides: story?.overrides,
    api: { view: view === "details" ? "details" : "site", setView: (next) => go(next === "details" ? "details" : "console"),
      sendPrompt: story?.sendPrompt, answerHold: story?.answerHold, runHops: story?.runHops, busy,
      // Demo owns the visitor's choice; the external shell supplies its own disabled reason.
      held: story?.held ?? held, mode: story?.mode, modeKnown: story?.modeKnown,
      ...("holdApproved" in (story || {}) ? { holdApproved: story.holdApproved } : {}), open: () => {} } });
  // The Story control's handler is already stable. Publishing only its value avoids looping a parent that rebuilds its callback on every render.
  const autoView = auto.demoStory?.value;
  const autoChoose = auto.demoStory?.onChange;
  const storyEnabled = Boolean(story);
  const demoStory = useMemo(() => storyEnabled ? { value: autoView, onChange: autoChoose } : shellBar.demoStory, [storyEnabled, autoView, autoChoose, shellBar.demoStory]);
  // Preserve the legacy Details-only control only for a lab that has not supplied auto Story.
  const brandedShell = view === "console"
    ? { ...shellBar, onReset, brand: { ...shellBar.brand, logo: { src: "./branding/ping-identity.svg", alt: "Ping Identity", width: 138, height: 24 } }, demoStory: story ? demoStory : undefined }
    : { ...shellBar, onReset, demoStory };
  // An external lab shell composes its current lab controls itself, before these kit-only switches.
  // Feeding the emitted controls back into lab extras would recursively retain stale destinations.
  // Valid external controlled props are rendering inputs, not publication state:
  // otherwise each parent render would publish the same destination indefinitely.
  const own = externalHeader ? null : shellBar.extra;
  const ownNode = own && typeof own === "object" && "node" in own ? own.node : own;
  const ownSheet = own && typeof own === "object" && "sheet" in own ? own.sheet : null;
  const publishedReset = onReset;
  const extraRef = useRef(null);
  const extraFor = useCallback((nextView) => ({
    node: <>{ownNode}{nextView !== "console" && <ViewSwitch label="Console view" onSwitch={() => extraRef.current?.("console")} title="Back to the Console, same conversation" />}{nextView !== "details" && <ViewSwitch label="Show details" onSwitch={() => extraRef.current?.("details")} title="Today’s agent and evidence page, same conversation" />}</>,
    sheet: <>{ownSheet}{nextView !== "console" && <ViewSwitch sheet label="Console view" onSwitch={() => extraRef.current?.("console")} title="Back to the Console, same conversation" />}{nextView !== "details" && <ViewSwitch sheet label="Show details" onSwitch={() => extraRef.current?.("details")} title="Today’s agent and evidence page, same conversation" />}</>,
    onReset: publishedReset,
  }), [ownNode, ownSheet, publishedReset]);
  const extra = useMemo(() => extraFor(view), [extraFor, view]);
  // A controlled shell must receive the click's destination and its next controls now;
  // it never publishes those same props back after an ordinary parent render.
  const changeView = useCallback((next) => {
    go(next);
    if (externalHeader) onViewChange?.(next, extraFor(next), storyEnabled ? { ...demoStory, disabledReason: shellBar.demoStory?.disabledReason } : shellBar.demoStory);
  }, [externalHeader, go, onViewChange, extraFor, storyEnabled, demoStory, shellBar.demoStory]);
  extraRef.current = changeView;
  const storyChange = shellBar.demoStory;
  const storyValue = storyChange?.value;
  const storyOnChange = storyChange?.onChange;
  const storyDisabled = storyChange?.disabledReason;
  useLayoutEffect(() => {
    if (!externalHeader) return;
    // A controlled destination changes through its click, not a fed-back render.
    // Story's independently controlled value, handler and lock must still arrive.
    onViewChange?.(view, extra, storyEnabled ? { ...demoStory, disabledReason: storyDisabled } : storyChange);
  }, [externalHeader, onViewChange, storyEnabled, autoView, autoChoose, storyDisabled, view]); // eslint-disable-line react-hooks/exhaustive-deps -- JSX identities change on every parent render
  const layout = <AgentRunLayout {...layoutProps} onStartOver={canReset ? (...args) => {
    try {
      const result = suppliedStartOver.current?.(...args);
      if (result && typeof result.then === "function") return result.then((ok) => { if (ok !== false) layoutSuccess(); return ok; });
      if (result !== false) layoutSuccess();
      return result;
    } catch { return false; }
  } : layoutProps.onStartOver} labId={layoutProps.labId ?? labId} view={view} evidence={view === "details" ? layoutProps.evidence : null} agent={placedAgent} />;
  return <ConsumerViewContext.Provider value={{ view, consumer: false, skin: "details" }}>
    <AgentResetContext.Provider value={finishReset}>
    <AgentHoldContext.Provider value={hold}>
    <AgentPresetContext.Provider value={presetHost}>
    <AgentSlotProvider value={attach}>
      {!externalHeader && <ShellBar {...brandedShell} extra={extra} />}
      <div className="ca-view" data-ca-view={view}>
        {view === "console" ? <Console prompts={prompts} usedPrompts={usedPrompts} busy={busy || resetPending} resetPending={resetPending} presetPending={Boolean(preset)} onPreset={requestPreset} labId={labId} agent={slot} agentAttachment={agentAttachment} agentProps={agentProps} composerDraft={composerDraft} run={run} graph={graph} actorAliases={actorAliases} intro={intro} poppyFlow={poppyFlow} />
          : (typeof details === "function" ? details(slot) : details)}
      </div>
      {host && createPortal(layout, host)}
      {typeof overlays === "function" ? overlays(slot) : overlays}
      {auto.bar}
    </AgentSlotProvider>
    </AgentPresetContext.Provider>
    </AgentHoldContext.Provider>
    </AgentResetContext.Provider>
  </ConsumerViewContext.Provider>;
}
