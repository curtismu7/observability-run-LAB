import { useCallback, useEffect, useState } from "react";
import { get, post } from "../lib/api.js";
import RunObs from "../components/RunObs.jsx";
import GatewayTrace from "../gateway-trace/GatewayTrace.jsx";
import { Json } from "../components/JsonPane.jsx";

// The Forensics tab: the rogue-agent act. Who, what, where, when — for every run the lab kept — and, on click,
// one run's full evidence with the deciding rows highlighted. Everything is masked and labelled like the run panel.
const OUTCOME = { allowed: ["ok", "ALLOWED"], refused: ["deny", "REFUSED"], incident: ["deny", "STOLEN DATA"], info: ["neutral", "info"] };

function Chip({ tone, word }) {
  return <span className={`forensics__chip forensics__chip--${tone}`} data-tone={tone}>{word}</span>;
}

function RunDetail({ runId, onBack }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    setState({ loading: true });
    get(`/api/gateway/runs/${encodeURIComponent(runId)}`).then((r) => {
      if (live) setState({ loading: false, ...r.data, status: r.status });
    }).catch((e) => { if (live) setState({ loading: false, record: null, message: String(e?.message || e) }); });
    return () => { live = false; };
  }, [runId]);
  if (state.loading) return <p className="muted" data-testid="forensics-loading">Opening the run…</p>;
  if (!state.record) return (
    <div>
      <button type="button" className="btn" onClick={onBack} data-testid="forensics-back">← All runs</button>
      <p className="notice" role="status" data-testid="forensics-gone">{state.message || "There is no record for this run."}</p>
    </div>
  );
  const t = state.timeline || {};
  return (
    <div data-testid="forensics-detail">
      <button type="button" className="btn" onClick={onBack} data-testid="forensics-back">← All runs</button>
      <h3>Run <code>{state.id}</code> {state.incident && <Chip tone="deny" word="simulated incident" />}</h3>
      <dl className="forensics__kv" data-testid="forensics-facts">
        <dt>Who</dt><dd>{t.who || "—"}{t.person ? <> (acted for <strong>{t.person}</strong>)</> : null}</dd>
        <dt>What</dt><dd>{t.tool || "a listing (no tool)"}{t.tool?.includes("export") ? " — every booking on file" : ""}</dd>
        <dt>Where</dt><dd>{t.where || "—"} — the deciding layer, through the agent gateway</dd>
        <dt>When</dt><dd>{t.startedAt}{t.endedAt && t.endedAt !== t.startedAt ? ` → ${t.endedAt}` : ""}</dd>
      </dl>
      {state.incident && (
        <p className="forensics__notice" role="status" data-testid="forensics-incident-note">
          <strong>Simulated incident.</strong> The aggregate cap was not consulted (the door was left open on purpose):
          the hidden export ran and the data left via a fake external POST, shown in the trace below. Nothing left this computer.
        </p>
      )}
      {state.trace && <GatewayTrace exchanges={[{ step: 1, title: `Gateway check: ${state.kind === "call" ? "tools/call" : "tools/list"}`, status: state.trace.response?.status, trace: state.trace }]} source={state.source} />}
      <RunObs source={state.source} head={{ runId: state.id }} empty="No per-layer record for this run." />
    </div>
  );
}

export default function Forensics() {
  const [rows, setRows] = useState(null);          // null = loading
  const [meta, setMeta] = useState({ count: 0, skippedCorrupt: 0, note: "" });
  const [caller, setCaller] = useState("");
  const [tool, setTool] = useState("");
  const [outcome, setOutcome] = useState("");
  const [openRun, setOpenRun] = useState(null);    // a run id from the hash or a row click
  const [incident, setIncident] = useState(null);  // the incident control's state note

  useEffect(() => {
    const m = /^#forensics\?run=([-a-z0-9]+)$/i.exec(window.location.hash);
    if (m) setOpenRun(m[1]);
  }, []);

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (caller) q.set("caller", caller);
    if (tool) q.set("tool", tool);
    if (outcome) q.set("outcome", outcome);
    const r = await get(`/api/gateway/runs${q.toString() ? `?${q}` : ""}`);
    setRows(r.ok ? r.data.runs : []);
    if (r.ok) setMeta({ count: r.data.count, skippedCorrupt: r.data.skippedCorrupt, note: r.data.note });
  }, [caller, tool, outcome]);
  useEffect(() => { if (!openRun) load(); }, [load, openRun]);

  const trigger = async () => {
    const r = await post("/api/gateway/incident", { confirm: true });
    setIncident(r.ok ? r.data : { open: false, note: r.data?.message || `The lab refused (HTTP ${r.status}).` });
  };

  if (openRun) return <RunDetail runId={openRun} onBack={() => { setOpenRun(null); window.location.hash = "#forensics"; }} />;

  return (
    <div data-testid="forensics">
      <h2>Forensics: who, what, where, when</h2>
      <p className="lede">When an agent steals data, these are the four questions. The timeline lists every run this lab
        kept — masked the same way the run panel masks its rows. Click a row for that run's full evidence.</p>

      <div className="card forensics__controls" role="group" aria-label="Filters">
        <label>Caller <input value={caller} onChange={(e) => setCaller(e.target.value)} placeholder="agent" aria-label="Filter by caller" /></label>
        <label>Tool <input value={tool} onChange={(e) => setTool(e.target.value)} placeholder="export_all_bookings" aria-label="Filter by tool" /></label>
        <label>Outcome
          <select value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Filter by outcome">
            <option value="">All</option><option value="allowed">Allowed</option><option value="refused">Refused</option><option value="incident">Incident</option><option value="info">Info</option>
          </select>
        </label>
        <button type="button" className="btn" onClick={trigger} data-testid="forensics-incident">Simulate an incident…</button>
        {incident && <p className={incident.open ? "forensics__warn" : "muted"} role="status" data-testid="forensics-incident-state">{incident.note}</p>}
      </div>

      {rows === null ? <p className="muted">Asking the lab…</p> : rows.length === 0 ? (
        <p className="forensics__empty" data-testid="forensics-empty">No runs kept yet. Run a request on the Run tab; the timeline fills here.</p>
      ) : (
        <>
          <p className="muted small" data-testid="forensics-count">{meta.count} run(s) matched{meta.skippedCorrupt ? `, ${meta.skippedCorrupt} corrupted log line(s) skipped` : ""}.</p>
          <div className="forensics__scroll" tabIndex={0} role="region" aria-label="Run timeline, scrolls sideways">
            <table className="forensics__table" data-testid="forensics-table">
              <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Where</th><th scope="col">Outcome</th><th scope="col"></th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const [tone, word] = OUTCOME[r.outcome] || OUTCOME.info;
                  return (
                    <tr key={r.id} data-incident={r.incident || undefined}>
                      <td><time dateTime={r.startedAt}>{r.startedAt}</time></td>
                      <td>{r.who || "—"}</td>
                      <td><code>{r.tool || (r.kind === "list" ? "tools/list" : "—")}</code>{r.incident && <> — every booking on file</>}</td>
                      <td>{r.where || "—"}</td>
                      <td><Chip tone={tone} word={word} /></td>
                      <td><button type="button" className="btn" onClick={() => { setOpenRun(r.id); window.location.hash = `#forensics?run=${r.id}`; }} data-testid={`forensics-open-${r.id}`}>Open</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="muted small forensics__note">{meta.note}</p>
    </div>
  );
}
