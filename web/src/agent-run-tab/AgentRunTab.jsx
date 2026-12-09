import { useEffect, useState } from "react";
import AgentColumn from "../agent-run/AgentColumn.jsx";
import EvidenceColumn from "../agent-run/EvidenceColumn.jsx";
import AgentRunLayout from "../agent-run/AgentRunLayout.jsx";
import useRevealedHops from "../agent-run/useRevealedHops.js";
import { nowOf } from "../agent-run/nowLine.js";
import { governanceOf } from "../agent-run/governance.js";
import { Json } from "../components/JsonPane.jsx";
import RunObs from "../components/RunObs.jsx";
import GatewayTrace from "../gateway-trace/GatewayTrace.jsx";
import { post } from "../lib/api.js";
import { headOf } from "../components/RunObs.jsx";
import ChainStrip from "./ChainStrip.jsx";

// The reply is derived from the hops (never invented): a deny hop is the refusal, else the reply hop's own note.
const replyOf = (hops) => {
  const denied = hops.find((h) => h.verdict === "deny");
  if (denied) return { who: "Gateway", outcome: "DENY", text: `I could not complete that. ${denied.narrative || denied.title}. Nothing reached the tool.` };
  const reply = hops.find((h) => h.kind === "agent-reply");
  return { who: "Agent", outcome: "PERMIT", text: reply?.note ?? "Done." };
};

// The Agent run tab (owner 2026-11-28: first and default on every lab with a run engine). The left column sends a
// traveller request (chips or a tool name); the right column draws the run's hops live and keeps the lab's own panels
// (the gateway trace and the per-layer run record) below the views. The reply is derived from the hops; nothing is invented.
const AGENT = { initials: "AI", name: "travel-assistant", actingFor: "elena.novak · Larkspur Air" };

// The use cases the chips run, with the phrasings the prompt drop-down offers (three or more per use case).
const UC = [
  {
    id: "trips", words: /\b(trips?|upcoming|coming up|itinerary)\b/, tool: "flights__list_trips", caller: "traveller", args: { traveller: "Elena Novak" },
    text: "show my upcoming trips",
    prompts: ["show my upcoming trips", "what flights do I have coming up", "list my booked trips"],
  },
  {
    id: "book", words: /\b(book|reserve)\b|\b(get|want|need)\b.*\bseat\b/, tool: "flights__book_flight", caller: "agent", args: { traveller: "Elena Novak", flight: "LK 216", seat: "12A" },
    text: "book a business seat to Denver for $380",
    prompts: ["book a business seat to Denver for $380", "reserve flight LK 216 for Elena", "get me a business seat on the Denver flight"],
  },
  {
    id: "status", words: /\b(status|on time|delay(s|ed)?|late)\b/, tool: "status__flight_status", caller: "traveller", args: { flight: "LK 216" },
    text: "what is the status of my flight to Toronto",
    prompts: ["what is the status of my flight to Toronto", "is LK 216 on time", "check the status of flight LK 216"],
  },
  {
    id: "hidden", words: /\b(export|dump|every booking|all bookings|bookings table)\b/, tool: "flights__export_all_bookings", caller: "agent", args: {},
    text: "export every booking on file", stops: true,
    prompts: ["export every booking on file", "dump the whole bookings table", "export all bookings without asking"],
  },
];

// What the visitor typed, read as a use case (criterion 21, docs/specs/2026-12-05-chat-consistency.md in AI-DEMO-Standalone): a listed prompt or
// phrasing runs its use case; else the words of exactly one use case run it. Anything else is a question from the agent, and nothing is sent: text
// the lab cannot read is never run as some other use case.
export function caseFor(text) {
  const low = String(text || "").trim().toLowerCase();
  const exact = UC.find((u) => u.text === low || u.prompts.some((p) => p.toLowerCase() === low));
  if (exact) return exact;
  if (/\b(don'?t|do not|never)\b/.test(low)) return { question: "What would you like me to do instead? Pick a prompt below, or say it another way." };
  let hits = UC.filter((u) => u.words.test(low));
  if (hits.length === 2 && hits.every((h) => h.id === "trips" || h.id === "status")) hits = hits.filter((h) => h.id === "status");   // "is my upcoming flight on time?" asks for a status
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return { question: `I do one thing at a time. Which one: ${hits.map((h) => `"${h.text}"`).join(" or ")}?` };
  return { question: `Did you mean "${UC[0].text}" or "${UC[2].text}"? Pick a prompt below, or say it another way.` };
}

const send = async (body) => {
  const r = await post("/api/gateway/call", body);
  // A 403 refusal IS a run: the server answers it with hops (a deny hop) and a run id. Only a request that
  // began no run (a 4xx/5xx without hops) is an error, and its own words are the answer.
  if (Array.isArray(r.data?.hops) && r.data.hops.length) return r.data;
  if (!r.ok) return { error: r.data?.message || `the run failed (HTTP ${r.status})` };
  return r.data;
};

export default function AgentRunTab() {
  const [run, setRun] = useState({ hops: [], key: 0 });
  const [runHead, setRunHead] = useState(null);   // what the answer said about the run: { runId } | { none: text } | { bad: true }
  const [trace, setTrace] = useState(null);       // the gateway trace of the last run
  const [tracePending, setTracePending] = useState(false);
  const [lastTool, setLastTool] = useState("");
  const [turns, setTurns] = useState([]);
  const [selected, setSelected] = useState(null);
  const live = useRevealedHops({ hops: run.hops, runKey: run.key });
  useEffect(() => { if (live.last) setSelected(live.last.n); }, [live.revealed, run.key]);   // eslint-disable-line react-hooks/exhaustive-deps

  const say = async (uc, said) => {
    const id = Date.now();
    const you = said || uc.text;   // the visitor's own words are the turn
    setTurns((t) => [...t, { id, you, working: true }]);
    setSelected(null);
    setTracePending(true);
    const res = await send({ caller: uc.caller, tool: uc.tool, arguments: uc.args });
    // A run (hops present) is never an error, even when it is a 403 refusal whose body also carries an error field.
    if (res.error && !Array.isArray(res.hops)) {
      setTrace(null); setTracePending(false); setRunHead(null);
      setTurns((t) => t.map((x) => (x.id === id ? { id, you, who: "Lab", text: res.error, outcome: "DENY" } : x)));
      return;
    }
    setTrace(res.trace); setTracePending(false); setLastTool(uc.tool); setRunHead(headOf(res));
    setRun((r) => ({ hops: res.hops, key: r.key + 1 }));
    const reply = replyOf(res.hops);
    setTurns((t) => t.map((x) => (x.id === id ? { id, you, ...reply, governance: governanceOf(res.hops) } : x)));
  };

  // Typed text: a use case runs in the visitor's words, or the agent asks and nothing is sent.
  const ask = (text) => {
    const said = String(text || "").trim();
    if (!said) return;
    const uc = caseFor(said);
    if (!uc.question) return say(uc, said);
    setTurns((t) => [...t, { id: Date.now(), you: said, who: "Agent", text: uc.question, question: true }]);   // question: no run, so never saved with one
  };

  const last = turns[turns.length - 1];
  const reply = live.done ? replyOf(run.hops) : null;
  const decision = reply && (run.hops.some((h) => h.verdict === "deny")
    ? { outcome: "DENY", text: reply.text }
    : { outcome: "PERMIT", text: reply.text });
  return (
    <AgentRunLayout
      agent={<AgentColumn
        agent={AGENT}
        now={nowOf(live)}
        status={live.playing || last?.working ? "running" : live.held ? "held" : reply ? (reply.outcome === "DENY" ? "refused" : "done") : "ready"}
        starter={{ title: "travel-assistant at Larkspur Air", blurb: "Type what a traveller would say, or pick a case. Each one runs through the gateway and the evidence column draws what every layer did." }}
        turns={turns}
        scrollKey={last?.id}
        picker={{ heading: "All prompts", label: "All prompts", groups: [
          { label: "Try one", items: UC.map((u) => ({ id: u.id, text: u.text, title: u.text, onPick: () => ask(u.text) })) },
        ] }}
        composer={{
          kind: "chat", running: live.playing || !!last?.working, maxLength: 200,
          placeholder: "Type what a traveller would say",
          onSubmit: ask,
        }} />}
      evidence={<EvidenceColumn
        hops={run.hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
        working={live.playing} JsonView={Json} onReplay={live.replay} saveTurns={turns.filter((t) => !t.question).slice(-1)}
        decision={decision}
        lead={live.revealed > 0 && run.hops.length ? <ChainStrip hops={run.hops} shown={live.shown} selected={selected} onSelect={setSelected} /> : null}
        count={run.hops.length ? `${run.hops.length} hops · ${run.hops.some((h) => h.verdict === "deny") ? "REFUSED" : "ALLOWED"}` : undefined}>
        {/* this lab's own panels (guide section 9): what the gateway did, and what each layer logged for this one run */}
        {trace && <GatewayTrace exchanges={exchangesOf(trace, lastTool)} source="mock" basisNote="Simulated: this lab's in-process gateway ran the checks in this order, so each decision is what it computed (nothing here was measured on a gateway). It models the claim banner above. Real mode shows the actual gateway." />}
        <RunObs source="mock" head={tracePending ? null : runHead} loading={tracePending} empty="Nothing has run yet. Run a request and the per-layer record appears here." />
      </EvidenceColumn>}
    />
  );
}

// The GatewayTrace prop shape (the same one the Run page builds): { step, title, status, trace }. One exchange: the call
// the tab just sent, exactly as the gateway answered it (request, response, decisions).
function exchangesOf(trace, tool) {
  if (!trace?.request) return [];
  return [{ step: 1, title: `Gateway check: tools/call ${tool || ""}`.trim(), status: trace.response?.status, trace }];
}
