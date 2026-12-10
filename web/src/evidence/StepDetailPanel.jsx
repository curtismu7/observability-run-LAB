import { useState } from "react";
import CallLine from "./CallLine";
import { callOf, isApiCall, recordedDetail } from "./calls";
import { Tag } from "./Tag";
import { actorOf, labPrefKey, readPref, STAGE_STATE, txt, verdictState, verdictWord, withSkipped, writePref, readsReal } from "./lanes";
import { Json, DecodedTokens } from "../components/JsonPane.jsx";
import "./evidence.css";

// One hop's full detail, ported from AI-DEMO2's StepDetailPanel and ordered claim before evidence: what happened, the
// gateway filter chain, the decision, what changed, then the raw (already redacted) request and response. The RFC
// column (why, what the specification requires, the common failure) is behind the "RFC info" toggle, remembered.
// remembered per lab (criterion 26): labPrefKey adds the lab's id
const RFC = "cal.ev.rfcInfo";
const ZOOM = "cal.ev.sdp.zoom";
const Z_MIN = 80, Z_MAX = 160, Z_STEP = 10, Z_DEFAULT = 120;
const NOISE = new Set(["iat", "nbf", "exp", "jti"]);

// What matters in a hop's request and response besides the defaults: the tool called, its arguments (the amount sits inside them) and the HTTP status.
const HOP_HOT = ["tool", "arguments", "status"];
// A hop that did not run records {}: nothing to show. Anything else goes through the shared JSON pane.
const recorded = (r) => (r && typeof r === "object" ? Object.keys(r).length > 0 : Boolean(r));
const isObj = (v) => v !== null && typeof v === "object";
// A claim value in the diff: an object or array goes through the JSON pane (no toggle of its own: the page's Form | JSON choice applies), anything else is text.
const shown = (v, label) => (v === undefined ? <span className="ev-muted">none</span> : isObj(v) ? <Json value={v} label={label} toggle={false} /> : txt(v === null ? "null" : String(v)));
const decisionState = (o) => (/^permit/i.test(o) ? "ok" : /^deny/i.test(o) ? "bad" : "warn");

function ClaimDiff({ diff }) {
  const before = diff.before || {}, after = diff.after || {};
  const changed = new Set(diff.changed || []);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !NOISE.has(k));
  if (!keys.length) return null;
  return (
    <div className="ev-scroll">
      <table className="sdp__diff" data-testid="claim-diff">
        <thead><tr><th scope="col">Claim</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>
          {keys.map((k) => {
            const c = changed.has(k);
            return (
              <tr key={k} data-changed={c ? "true" : undefined}>
                <td className="ev-mono">{txt(k)}{c && <span className="sdp__chg"> changed</span>}</td>
                <td className="ev-mono">{shown(before[k], `${k} before`)}</td>
                <td className="ev-mono">{shown(after[k], `${k} after`)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RfcColumn({ spec }) {
  if (!spec) return <div className="sdp__col sdp__rfc"><h4>Specification</h4><p className="ev-muted">No specification text for this hop kind.</p></div>;
  const refs = Array.isArray(spec.refs) ? spec.refs.filter((r) => r?.label) : [];
  return (
    <div className="sdp__col sdp__rfc" data-testid="rfc-column">
      {spec.none && (<><h4>Specification</h4><p data-testid="spec-none">No specification governs this hop.</p></>)}
      {spec.why && (<><h4>Why it works this way</h4><p>{txt(spec.why)}</p></>)}
      {!spec.none && (spec.mandate || refs.length > 0) && (<>
        <h4>What the specification requires</h4>
        {spec.mandate && <p>{txt(spec.mandate)}</p>}
        {refs.length > 0 && (
          <ul className="sdp__refs" aria-label="Specification references">
            {/* Plain labels, not links: this lab never links out (repo rule); the address is in the tooltip. */}
            {refs.map((r) => <li key={`${r.label}-${r.url}`} className="ev-pill" title={txt(r.title || "")}>{txt(r.label)}{r.url ? <span className="ev-ref-url"> {txt(r.url)}</span> : null}</li>)}
          </ul>
        )}
      </>)}
      {spec.failure && (<><h4>Common failure mode</h4><p>{txt(spec.failure)}</p></>)}
    </div>
  );
}

// Key facts (kit round 5, owner 2026-12-07, option A; the round-4 lab slot is gone): who answered the step's call and who decided, read
// only from the hop's data, in the words aeroguard-agent-governance-LAB uses. A fact the hop does not carry is not shown.
const named = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
// Answered by: the server's own answeredBy first; else the actor that answered: an answer hop's sender, or the receiver of a call whose
// response is recorded or that a later hop answers. A hop that did not run, or whose call failed, was answered by nobody (aeroguard's rule), even with a stale answeredBy.
function answeredByOf(h, hops, real) {
  if (h.verdict === "skip" || h.source === "not-run" || h.verdict === "error") return null;
  const own = named(h.answeredBy);
  if (own) return own;
  if (h.from === h.to) return null;
  // An answer (answers: n, even one that records its own request, or a reverse hop callOf pairs) was sent by the actor that answered.
  const call = callOf(h, hops);
  if (h.answers != null || call.kind === "answer") return actorOf(h.from, real).label;
  // A call is answered once its own response is recorded, or once a later hop in the run answers it: its receiver answered.
  if (call.kind !== "recorded" || !isApiCall(call.request)) return null;
  const answeredLater = hops.some((x) => x && x !== h && callOf(x, hops).hop === h && callOf(x, hops).kind === "answer");
  return recorded(h.response) || answeredLater ? actorOf(h.to, real).label : null;
}

function KeyFacts({ answered, decided }) {
  if (!answered && !decided) return null;
  return (
    <dl className="ev-kv sdp__facts" aria-label="Key facts of this step" data-testid="sdp-facts">
      {answered && <div className="ev-kv__row" data-testid="sdp-fact-answered"><dt>Answered by:</dt><dd>{txt(answered)}</dd></div>}
      {decided && <div className="ev-kv__row" data-testid="sdp-fact-decided"><dt>Decided by:</dt><dd>{txt(decided)}</dd></div>}
    </dl>
  );
}

export default function StepDetailPanel({ hops = [], selected = null, onSelect, onClose, hot = HOP_HOT, JsonView = Json, onFullScreen, fullScreen = false, fullScreenRef, labId, compact = null }) {
  const RFC_KEY = labPrefKey(RFC, labId), ZOOM_KEY = labPrefKey(ZOOM, labId);
  const traced = compact === "trace";
  const detailId = `sdp-${traced ? "trace-" : ""}${selected}`;
  const [rfc, setRfc] = useState(() => readPref(RFC_KEY, (v) => v === "1" || v === "0", "1") === "1");
  const [zoom, setZoom] = useState(() => traced ? 100 : Number(readPref(ZOOM_KEY, (v) => { const n = Number(v); return n >= Z_MIN && n <= Z_MAX; }, Z_DEFAULT)));
  const [shownPart, setShownPart] = useState(null);
  const toggleRfc = () => setRfc((on) => { writePref(RFC_KEY, on ? "0" : "1"); return !on; });
  const stepZoom = (d) => setZoom((z) => { const n = Math.min(Z_MAX, Math.max(Z_MIN, z + d)); writePref(ZOOM_KEY, n); return n; });

  const h = hops.find((x) => x.n === selected);
  if (!h) return null;
  // Prev / Next stay among the hops that ran; from a hop that did not run (only reachable once they are shown) they walk the full list.
  const order = withSkipped(hops, h.verdict === "skip");
  const at = order.indexOf(h);
  const prev = order[at - 1], next = order[at + 1];
  const real = readsReal(h, hops);
  const from = actorOf(h.from, real), to = actorOf(h.to, real);
  const stages = Array.isArray(h.stages) ? h.stages : [];
  const stopAt = stages.findIndex((s) => s.result === "fail");
  const kv = Array.isArray(h.kv) ? h.kv : [];
  const diff = h.claimDiff && (h.claimDiff.before || h.claimDiff.after) ? h.claimDiff : null;
  const changed = Boolean(diff) || kv.length > 0;
  const d = h.decision;
  const answered = answeredByOf(h, hops, real), decided = named(d?.by);
  // Each JWT is decoded once, under the pane that shows its raw value (the same redacted value the pane shows).
  const call = callOf(h, hops);
  const request = recorded(h.request) ? recordedDetail(h.request) : call.answer ? recordedDetail(call.hop.request) : null;
  const response = recorded(h.response) ? recordedDetail(h.response) : null;

  return (
    <section className={`ev-root sdp${traced ? " sdp--trace" : ""}`} aria-label={`Step ${h.n} detail`} data-testid="step-detail" style={{ "--ev-scale": zoom / 100 }}
      onKeyDown={(e) => { if (e.key === "Escape") { if (traced && shownPart) setShownPart(null); else onClose?.(); } }}>
      <div className="sdp__head">
        <span className="sdp__num" aria-hidden="true">{h.n}</span>
        {/* Full screen and close stay on the title's line (criterion 20): the other controls wrap inside .sdp__headmain */}
        <div className="sdp__headmain">
        <div className="sdp__title">
          <h3>{txt(h.title)}</h3>
          <span className="ev-muted">{from.label} → {to.label}</span>{" "}
          <Tag state={verdictState(h.verdict)} testId="sdp-status">{verdictWord(h.verdict)}</Tag>
          {h.mock && <> <Tag state="info" title="Produced by this lab's mock engine">MOCK</Tag></>}
        </div>
        <span className="ev-spacer" />
        {!traced && <>
        <span className="sq-grp" role="group" aria-label="Detail text size">
          <button type="button" aria-label="Smaller text" disabled={zoom <= Z_MIN} onClick={() => stepZoom(-Z_STEP)}>A−</button>
          <span data-testid="sdp-zoom">{zoom}%</span>
          <button type="button" aria-label="Larger text" disabled={zoom >= Z_MAX} onClick={() => stepZoom(Z_STEP)}>A+</button>
        </span>
        <button type="button" aria-pressed={rfc} onClick={toggleRfc} data-testid="rfc-toggle">RFC info</button>
        <button type="button" aria-label="Previous step" disabled={!prev} onClick={() => prev && onSelect?.(prev.n)}>‹ Prev</button>
        <button type="button" aria-label="Next step" disabled={!next} onClick={() => next && onSelect?.(next.n)}>Next ›</button>
        </>}
        </div>
        {(onFullScreen || onClose) && (
          <span className="sdp__end">
            {onFullScreen && <button ref={fullScreenRef} type="button" data-testid="detail-fullscreen" aria-label={fullScreen ? "Exit full screen details" : "Full screen details"} onClick={onFullScreen}>{fullScreen ? "Exit full screen" : "Full screen"}</button>}
            {onClose && <button type="button" aria-label="Close step detail" onClick={onClose}>×</button>}
          </span>
        )}
      </div>

      <CallLine hop={h} hops={hops} testId="step-call" />
      <KeyFacts answered={answered} decided={decided} />
      <div className="sdp__cols" data-rfc={rfc && !traced ? "on" : "off"}>
        <div className="sdp__col">
          <h4>What happened</h4>
          <p data-testid="sdp-narrative">{txt(h.narrative || h.label || h.title)}</p>
          {h.note && <p className="ev-muted">{txt(h.note)}</p>}

          {stages.length > 0 && (<>
            <h4>Gateway filter chain</h4>
            <ol className="sdp__stages" data-testid="stages">
              {stages.map((s, i) => (
                <li key={`${s.name}-${i}`} data-result={s.result}>
                  <Tag state={STAGE_STATE[s.result] || "info"}>{txt(s.result)}</Tag>
                  <b>{txt(s.name)}</b>
                  <span className="ev-muted">{s.note ? txt(s.note) : ""}{i === stopAt && !/stopped here/.test(s.note || "") ? " (stopped here)" : ""}</span>
                </li>
              ))}
            </ol>
          </>)}

          {d && (<>
            <h4>Decision</h4>
            <p data-testid="decision"><Tag state={decisionState(String(d.outcome || ""))}>{txt(d.outcome)}</Tag>{d.by && <span className="ev-muted"> by {txt(d.by)}</span>}</p>
            {Array.isArray(d.reasons) && d.reasons.length > 0 && <ul className="sdp__list">{d.reasons.map((r, i) => <li key={i}>{txt(r)}</li>)}</ul>}
          </>)}

          <h4>What changed</h4>
          {changed ? (<>
            {diff && <ClaimDiff diff={diff} />}
            {kv.length > 0 && (
              <dl className="ev-kv" data-testid="sdp-kv">
                {kv.map(([k, v], i) => <div key={`${k}-${i}`} className="ev-kv__row"><dt>{txt(k)}</dt><dd className="ev-mono">{txt(v)}</dd></div>)}
              </dl>
            )}
          </>) : (
            <p className="ev-muted" data-testid="nothing-changed">{h.verdict === "skip" ? "This hop did not run, so nothing changed." : "Nothing changed — this hop carries the request without altering it."}</p>
          )}
        </div>

        <div className="sdp__col sdp__wire">
          {traced ? <>
            <button type="button" className="ev-chipbtn" aria-expanded={shownPart === "request"} aria-controls={`${detailId}-request`} onClick={() => setShownPart((part) => part === "request" ? null : "request")}>Request</button>
            {shownPart === "request" && <div id={`${detailId}-request`} className="sdp__wire-detail">
              {request != null ? <>
                <JsonView value={request} label={`Step ${h.n} ${recorded(h.request) ? "request" : "answered request"}`} hot={hot} decode={false} />
                <DecodedTokens value={request} label={`Step ${h.n} request`} hot={hot} />
              </> : <p className="ev-muted">{h.request && typeof h.request === "object" && !Array.isArray(h.request) && !Object.keys(h.request).length ? "No recorded request." : "No request recorded."}</p>}
            </div>}
            <button type="button" className="ev-chipbtn" aria-expanded={shownPart === "response"} aria-controls={`${detailId}-response`} onClick={() => setShownPart((part) => part === "response" ? null : "response")}>Response</button>
            {shownPart === "response" && <div id={`${detailId}-response`} className="sdp__wire-detail">
              {response != null ? <>
                <JsonView value={response} label={`Step ${h.n} response`} hot={hot} decode={false} />
                <DecodedTokens value={response} label={`Step ${h.n} response`} hot={hot} />
              </> : <p className="ev-muted">No response recorded.</p>}
            </div>}
          </> : <>
          <h4>Request</h4>
          {request != null ? (<>
            <JsonView value={request} label={`Step ${h.n} ${recorded(h.request) ? "request" : "answered request"}`} hot={hot} decode={false} />
            <DecodedTokens value={request} label={`Step ${h.n} request`} hot={hot} />
          </>) : <p className="ev-muted">{h.request && typeof h.request === "object" && !Array.isArray(h.request) && !Object.keys(h.request).length ? "No recorded request." : "No request recorded."}</p>}
          <h4>Response</h4>
          {response != null ? (<>
            <JsonView value={response} label={`Step ${h.n} response`} hot={hot} decode={false} />
            <DecodedTokens value={response} label={`Step ${h.n} response`} hot={hot} />
          </>) : <p className="ev-muted">No response recorded.</p>}
          </>}
          {h.traceparent && <p className="ev-muted">traceparent <span className="ev-mono">{txt(h.traceparent)}</span></p>}
        </div>

        {rfc && !traced && <RfcColumn spec={h.spec} />}
      </div>
    </section>
  );
}
