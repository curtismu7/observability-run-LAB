import { useCallback, useEffect, useRef, useState } from "react";
import AgentColumn from "../agent-run/AgentColumn.jsx";
import EvidenceColumn from "../agent-run/EvidenceColumn.jsx";
import AgentRunLayout from "../agent-run/AgentRunLayout.jsx";
import ConsoleViews, { nextConsoleStep } from "../agent-run/ConsoleViews.jsx";
import useRevealedHops from "../agent-run/useRevealedHops.js";
import { nowOf } from "../agent-run/nowLine.js";
import { governanceOf } from "../agent-run/governance.js";
import { Json } from "../components/JsonPane.jsx";
import RunObs, { headOf } from "../components/RunObs.jsx";
import GatewayTrace from "../gateway-trace/GatewayTrace.jsx";
import { get, post } from "../lib/api.js";
import ChainStrip from "./ChainStrip.jsx";
import { UC } from "./useCases.js";
import { consolePrompts, consoleTraceOf } from "./consoleData.js";
import { loadDiagram } from "../diagrams/loadDiagram.js";

// The reply is derived from the hops (never invented): a deny hop is the refusal, else the reply hop's own note.
const replyOf = (hops) => {
  const denied = hops.find((h) => h.verdict === "deny");
  if (denied) return { who: "Gateway", outcome: "DENY", text: `I could not complete that. ${denied.narrative || denied.title}. Nothing reached the tool.` };
  const fault = hops.find((h) => h.verdict === "error");
  if (fault) return { who: "Lab", outcome: "ERROR", text: `I could not complete that. ${fault.narrative || fault.title}.` };
  const reply = hops.find((h) => h.kind === "agent-reply");
  if (!reply) return { who: "Lab", outcome: "ERROR", text: "The answer carried no reply evidence, so the lab cannot call it a success." };
  return { who: "Agent", outcome: "PERMIT", text: reply.note ?? "The run completed without reply text." };
};

const AGENT = { initials: "AI", name: "travel-assistant", actingFor: "elena.novak · Larkspur Air" };
const GRAPH = loadDiagram("agent-run");
const INTRO = {
  title: "Ask Larkspur Air. Inspect what happened.",
  summary: "Use the travel assistant, then inspect its recorded gateway requests and responses. Mock computes every step in this lab; Real reports only what your configured gateway returned. This lab has no access token to display.",
  steps: [
    { label: "Ask", text: "Pick a preset to fill Chat and send it, or type a travel request and press Send." },
    { label: "Call", text: "The existing interpreter selects exactly one supported tools/call. Unreadable or ambiguous text starts no run." },
    { label: "Inspect", text: "Activity keeps the recorded Request and Response separate. A reported refusal remains a refusal." },
    { label: "Go deeper", text: "Show details preserves this conversation and adds all five Evidence views, GatewayTrace and the run's per-layer record." },
  ],
  apis: [
    { term: "POST /api/gateway/call", description: "The lab's Mock run API. The browser sends the selected caller, tool and arguments; the server answers with the run id, trace and hops. Real uses its separate app-scoped listing and explicit hidden-name call.", example: '{ "caller": "traveller", "tool": "flights__list_trips", "arguments": { "traveller": "Elena Novak" } }' },
    { term: "GET /api/gateway/run?runId=…", description: "Show details asks for the per-layer record of the run id returned by the call. It does not read product logs or reconstruct a missing reply." },
    { term: "tools/call through the aggregate gateway", description: "The recorded trace is the lab's MCP exchange with its aggregate. Real messages are scrubbed of every configured agent key; an agent key is never displayed as a token." },
  ],
  step: (hop) => hop.kind === "tool-call" ? "The ask recorded for this supported use case" : hop.kind === "agent-reply" ? "The answer derived from the returned run" : hop.kind === "gateway-check" ? "The gateway's own response and reported checks" : "The refusal reported for this run",
};

// What the visitor typed, read as a use case: a listed prompt or phrasing runs its use case; else the words of exactly
// one use case run it. Anything else is a question from the agent, and nothing is sent.
export function caseFor(text) {
  const low = String(text || "").trim().toLowerCase();
  const exact = UC.find((u) => u.text === low || u.prompts.some((p) => p.toLowerCase() === low));
  if (exact) return exact;
  if (/\b(don'?t|do not|never)\b/.test(low)) return { question: "What would you like me to do instead? Pick a prompt below, or say it another way." };
  let hits = UC.filter((u) => u.words.test(low));
  if (hits.length === 2 && hits.every((h) => h.id === "trips" || h.id === "status")) hits = hits.filter((h) => h.id === "status");
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return { question: `I do one thing at a time. Which one: ${hits.map((h) => `"${h.text}"`).join(" or ")}?` };
  return { question: `Did you mean "${UC[0].text}" or "${UC[2].text}"? Pick a prompt below, or say it another way.` };
}

export const send = async (body, { mode = "mock", real = null } = {}) => {
  // Real does not repurpose Mock callers or manufactured arguments. Reuse the gateway page's supported operations:
  // list as the configured caller, or confirm one hidden-name test with no arguments (a listed tool is never called).
  const r = mode !== "real" ? await post("/api/gateway/call", body)
    : real?.available ? await post(body.tool === "flights__list_trips" ? "/api/gateway/real/list" : "/api/gateway/real/call", {
      app: real.apps[0], caller: real.callers[0].id, ...(body.tool === "flights__list_trips" ? {} : { tool: body.tool, confirm: true }),
    }) : { ok: false, status: 409, data: { message: real?.problem || "Real is not configured. Switch back to Mock or configure the gateway." } };
  // A 403 refusal IS a run: the server answers it with hops (a deny hop) and a run id. A listed-tool
  // 409 did no tools/call, but its real listing, run and explicit stop message remain evidence.
  if (r.data?.error === "listed_tool" && r.data?.listTrace && r.data?.run?.id) return { ...r.data, trace: r.data.listTrace, error: r.data.message || "The tools/call was not sent." };
  if (Array.isArray(r.data?.hops) && r.data.hops.length) return r.data;
  if (!r.ok || r.data?.ok === false) return { error: r.data?.refusal?.message || r.data?.message || `the run failed (HTTP ${r.status})` };
  return { error: "The answer carried no valid run evidence, so the lab cannot call it a success." };
};

export default function AgentRunTab({ mode = "mock", onViewChange }) {
  const [run, setRun] = useState({ hops: [], key: 0 });
  const [runHead, setRunHead] = useState(null);
  const [trace, setTrace] = useState(null);
  const [tracePending, setTracePending] = useState(false);
  const [lastTool, setLastTool] = useState("");
  const [turns, setTurns] = useState([]);
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [real, setReal] = useState(null);
  const generation = useRef(0);
  const activeRequest = useRef(null);
  const realSettings = useRef(null);
  const startedMode = useRef(mode);
  const live = useRevealedHops({ hops: run.hops, runKey: run.key });
  const startOver = useCallback(() => {
    generation.current += 1;
    activeRequest.current = null;
    setBusy(false); setTurns([]); setDraft(""); setSelected(null);
    setTrace(null); setTracePending(false); setRunHead(null); setLastTool("");
    // The gateway trace records provenance; an empty run must not inherit the previous run's mode.
    setTrace(null);
    setRun((r) => ({ hops: [], key: r.key + 1 }));
  }, []);
  useEffect(() => {
    if (startedMode.current === mode) return;
    startedMode.current = mode;
    startOver();
  }, [mode, startOver]);
  useEffect(() => () => { generation.current += 1; activeRequest.current = null; }, []);
  useEffect(() => {
    if (mode !== "real") { realSettings.current = null; setReal(null); return; }
    let active = true;
    realSettings.current = get("/api/gateway/real").then((r) => {
      const settings = r.ok ? r.data : { available: false, problem: r.data?.message || "Could not read the Real gateway settings." };
      if (active) setReal(settings);
      return settings;
    }).catch(() => ({ available: false, problem: "Could not read the Real gateway settings." }));
    return () => { active = false; realSettings.current = null; };
  }, [mode]);
  useEffect(() => { if (live.last) setSelected(live.last.n); }, [live.revealed, run.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const say = async (uc, said) => {
    if (activeRequest.current) return; // one synchronous gate, shared by presets and the composer
    const id = generation.current + 1;
    generation.current = id;
    const request = { id, mode: startedMode.current };
    activeRequest.current = request;
    const current = () => activeRequest.current === request;
    const you = said || uc.text;
    setBusy(true); setTurns((t) => [...t, { id, you, working: true }]);
    setSelected(null); setTrace(null); setTracePending(true); setRunHead(null);
    setRun((r) => ({ hops: [], key: r.key + 1 }));
    try {
      // An early Real prompt waits for the existing settings request; it never guesses unconfigured.
      const settings = request.mode === "real" && realSettings.current ? await realSettings.current : real;
      if (!current()) return;
      const res = await send({ caller: uc.caller, tool: uc.tool, arguments: uc.args }, { mode: request.mode, real: settings });
      if (!current()) return; // Reset, a mode change or unmount invalidated this answer
      setTrace(res.trace ?? null); setTracePending(false); setLastTool(uc.tool); setRunHead(headOf(res));
      const retained = res.run?.id && res.trace;
      setRun((r) => ({ hops: res.hops || [], key: r.key + 1 }));
      const reply = res.error ? { who: "Lab", outcome: "ERROR", text: res.error } : replyOf(res.hops || []);
      setTurns((t) => t.map((x) => (x.id === id ? {
        id, you, ...reply, ...(!res.error ? { governance: governanceOf(res.hops || []) } : {}),
        steps: res.hops || [], call: { hop: (res.hops || []).find((h) => h.kind === "tool-call"), hops: res.hops || [] },
      } : x)));
      if (!retained) setLastTool("");
      if (res.trace?.source && res.trace.source !== startedMode.current) startedMode.current = res.trace.source;
    } catch (error) {
      if (!current()) return;
      setTrace(null); setTracePending(false); setLastTool(""); setRunHead({ none: "This request failed before the lab returned a run id." });
      setTurns((t) => t.map((x) => (x.id === id ? { id, you, who: "Lab", text: String(error?.message || error || "The request failed."), outcome: "ERROR" } : x)));
    } finally {
      if (current()) { activeRequest.current = null; setBusy(false); }
    }
  };

  const ask = (text) => {
    if (busy || activeRequest.current) return;
    const said = String(text || "").trim();
    if (!said) return;
    setDraft("");
    const uc = caseFor(said);
    if (!uc.question) return say(uc, said);
    setTurns((t) => [...t, { id: Date.now(), you: said, who: "Agent", text: uc.question, question: true }]);
  };

  const last = turns.at(-1);
  const reply = live.done ? replyOf(run.hops) : null;
  const decision = reply && { outcome: reply.outcome, text: reply.text };
  const shownTurns = turns.map((turn) => turn.working ? { ...turn, steps: live.shown } : turn);
  const running = busy || live.playing;
  const agent = <AgentColumn
    agent={AGENT} now={nowOf(live)} live={live}
    status={running ? "running" : live.held ? "held" : reply ? (reply.outcome === "DENY" ? "refused" : "done") : "ready"}
    starter={{ title: "travel-assistant at Larkspur Air", blurb: "Type what a traveller would say, or pick a case. Each one runs through the gateway and the evidence column draws what every layer did." }}
    turns={shownTurns} scrollKey={last?.id}
    chips={{ label: "What to type", items: consolePrompts().map((p) => ({ id: p.id, text: p.text, category: p.category, stops: p.outcome === "DENY", onPick: () => ask(p.text) })) }}
    composer={{
      kind: "chat", running, maxLength: 200, value: draft, onChange: setDraft,
      placeholder: "Type what a traveller would say", onSubmit: () => ask(draft),
      history: turns.filter((t) => !t.question).map((t) => t.you),
      step: { disabled: !nextConsoleStep({ hops: run.hops, live }), onStep: live.stepForward, title: "Reveal one entry from the current run; sends nothing" },
    }} />;
  const evidence = <EvidenceColumn
    hops={run.hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
    working={live.playing} JsonView={Json} onReplay={live.replay} flowControls={live} saveTurns={turns.filter((t) => !t.question).slice(-1)}
    decision={decision}
    lead={live.revealed > 0 && run.hops.length ? <ChainStrip hops={run.hops} shown={live.shown} selected={selected} onSelect={setSelected} /> : null}
    count={run.hops.length ? `${run.hops.length} hops · ${run.hops.some((h) => h.verdict === "deny") ? "REFUSED" : run.hops.some((h) => h.verdict === "error") ? "ERROR" : "ALLOWED"}` : undefined}>
    {trace && <GatewayTrace exchanges={consoleTraceOf(trace, lastTool)} source={trace.source === "real" ? "real" : "mock"} basisNote={trace.source === "real" ? undefined : "Simulated: this lab's in-process gateway ran the checks in this order, so each decision is what it computed (nothing here was measured on a gateway). It models the claim banner above. Real mode shows the actual gateway."} />}
    <RunObs source={trace?.source === "real" ? "real" : "mock"} head={tracePending ? null : runHead} loading={tracePending} empty="Nothing has run yet. Run a request and the per-layer record appears here." />
  </EvidenceColumn>;
  return <ConsoleViews
    labId="observability-run-lab" externalHeader onViewChange={onViewChange}
    shellBar={{ onReset: startOver }} graph={GRAPH} intro={INTRO}
    prompts={consolePrompts()} usedPrompts={turns.filter((t) => !t.question).map((t) => t.you)}
    busy={running} onFill={setDraft} onAsk={ask} agent={agent}
    run={{ hops: run.hops, shown: live.shown, live, selected, onSelect: setSelected, runKey: run.key, JsonView: Json, mode: trace?.source === "real" ? "real" : "mock" }}
    layoutProps={{ labId: "observability-run-lab", onStartOver: startOver }}
    details={(slot) => <main className="page" id="main" tabIndex={-1}><AgentRunLayout labId="observability-run-lab" onStartOver={startOver} agent={slot} evidence={evidence} /></main>}
  />;
}
