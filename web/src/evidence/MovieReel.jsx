import { useEffect, useMemo, useRef, useState } from "react";
import { NO_CALL, callOf, callText, statusOf } from "./calls";
import { visible } from "./safeText";
import { actorOf, labPrefKey, laneOf, laneStroke, laneVar, readPref, stepKey, txt, verdictWord, verdictState, withSkipped, writePref, readsReal } from "./lanes";
import "./evidence.css";

// The movie reel as a player (owner chose it 2026-12-06): a stage for the current step (who to whom, the request, what the spec says, why it
// matters, what goes wrong if skipped) with Prev / Play / Next, a progress bar and a filmstrip of every step.
// `strip` is the one-row filmstrip shown under the other views: number, title, route and status only; a click picks the step.
// Everything is read from the hops (title, narrative, fact, spec, request, response); nothing is invented. A frame click calls onSelect(n).
// The player covers only the hops it is given (the revealed ones, criterion 14): Play and Next stop at a held hop the run is waiting at (the
// last hop it was given) and never answer it. Hops after a hold (a terminal hold, `holds: "terminal"`, or a hold already answered) are walked.
// Reduced motion: no moving dot and no auto-advance (Prev and Next stay). The filmstrip and the strip scroll sideways inside their own row.
export const SPEEDS = [
  { ms: 1200, label: "Fast" },
  { ms: 2500, label: "Steady" },
  { ms: 4500, label: "Slow" },
];

// The request as a demo reads it: method, path and status. The query is left out on the reel stage (criterion 19's compact exception; the
// full line is in the chip's title and the full address in the step detail). A request recorded as text keeps the shared compact line,
// its query left out too.
function requestOf(h, hops) {
  const call = callOf(h, hops);
  const r = call.request;
  if (!r) return null;
  const status = statusOf(call);
  const bad = Number(call.response?.status) >= 400;
  if (!r.method && !r.url) return r.text ? { text: callText(call, { compact: true }).replace(/(\/[^\s?#]*)[?#]\S*/, "$1"), full: callText(call, { compact: true }), status, bad } : null;
  let path = r.url || "";
  try { path = new URL(path).pathname; } catch { path = String(path).split("?")[0]; }
  return { method: r.method || "", path: visible(path), status, bad, full: `${r.method ? `${r.method} ` : ""}${visible(r.url || "")}` };
}
const reduceQuery = "(prefers-reduced-motion: reduce)";
function useReducedMotion() {
  const read = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(reduceQuery)?.matches);
  const [reduce, setReduce] = useState(read);
  useEffect(() => {
    const media = typeof window !== "undefined" ? window.matchMedia?.(reduceQuery) : null;
    if (!media) return undefined;
    const change = () => setReduce(Boolean(media.matches));
    change();
    media.addEventListener?.("change", change);
    return () => media.removeEventListener?.("change", change);
  }, []);
  return reduce;
}

function Route({ h, hops, big = false, still = false }) {
  const a = actorOf(h.from, readsReal(h, hops)), b = actorOf(h.to, readsReal(h, hops));
  return (
    <span className={`rl2-route${big ? " rl2-route--big" : ""}`} aria-label={`${a.label} to ${b.label}`}>
      <span className="rl2-actor" style={{ "--lane": laneVar(h.from) }}>{a.label}</span>
      <span className="rl2-arrow" aria-hidden="true">{!still && <span className="rl2-arrow__dot" />}</span>
      <span className="rl2-actor" style={{ "--lane": laneVar(h.to) }}>{b.label}</span>
    </span>
  );
}

function Request({ h, hops }) {
  const q = requestOf(h, hops);
  const tool = h.tool ? <span className="rl2-req__tool">{visible(h.tool)}</span> : null;
  if (!q) return <span className="rl2-req rl2-req--none" data-testid={`reel-call-${h.n}`}>{txt(h.fact) || NO_CALL}{tool}</span>;
  const line = q.full;
  return (
    <span className="rl2-req" title={`${line}${q.status ? ` → ${q.status}` : ""}${h.tool ? ` · ${visible(h.tool)}` : ""}`} data-testid={`reel-call-${h.n}`}>
      {q.method && <><b className="rl2-req__m">{q.method}</b>{" "}</>}
      <code className="rl2-req__p">{q.text ?? q.path}</code>
      {q.status && <>{" "}<span className={`rl2-req__s${q.bad ? " rl2-req__s--bad" : ""}`}>{q.status}</span></>}
      {tool && <>{" "}{tool}</>}
    </span>
  );
}

const Verdict = ({ v }) => <span className="rl2-verdict" data-state={verdictState(v)}>{verdictWord(v)}</span>;
const Refs = ({ spec }) => (spec?.refs?.length ? (
  <span className="rl2-refs">{spec.refs.map((r) => <a key={r.url} className="rl2-ref" href={r.url} target="_blank" rel="noreferrer" title={r.title} onClick={(e) => e.stopPropagation()}>{r.label}</a>)}</span>
) : null);

function Teach({ spec }) {
  if (!spec || (!spec.mandate && !spec.why && !spec.failure)) return null;
  return (
    <div className="rl2-teach">
      {spec.mandate && <section><h4>What the spec says</h4><p>{txt(spec.mandate)}</p></section>}
      {spec.why && <section><h4>Why it matters</h4><p>{txt(spec.why)}</p></section>}
      {spec.failure && <section className="rl2-teach__bad"><h4>If you skip it</h4><p>{txt(spec.failure)}</p></section>}
    </div>
  );
}

// tools: buttons the evidence column puts at the right end of the controls bar (Details, Full screen), so they need no row of their own.
// labId: the lab's id for the remembered speed (criterion 26, lanes.js labPrefKey); EvidenceColumn passes it.
export default function MovieReel({ hops = [], selected = null, onSelect, strip = false, holds = "pause", tools = null, labId }) {
  const K = useMemo(() => ({ speed: labPrefKey("cal.ev.reel.speed2", labId) }), [labId]);
  const [speed, setSpeed] = useState(() => Number(readPref(K.speed, (v) => SPEEDS.some((s) => String(s.ms) === v), SPEEDS[1].ms)));
  const [running, setRunning] = useState(false);
  const [showSkipped, setShowSkipped] = useState(false);
  const still = useReducedMotion();
  useEffect(() => writePref(K.speed, speed), [K, speed]);

  const skipped = hops.filter((h) => h.verdict === "skip");
  const shown = useMemo(() => withSkipped(hops, showSkipped), [hops, showSkipped]);
  const ns = shown.map((h) => h.n);
  const cur = ns.includes(selected) ? selected : ns[0];
  const at = ns.indexOf(cur);
  // The player walks every step it is given. When the run is waiting at a hold (its last ran hop is held and the hold is answerable), that
  // hop is the end: Play and Next stop there, and there is nothing to replay yet (the hold is answered in the chat, never here).
  const ran = shown.filter((h) => h.verdict !== "skip");
  const waiting = holds !== "terminal" && ran.length > 0 && ran[ran.length - 1].verdict === "held";
  // The last step Play and Next reach: the held hop while the run waits there, even with the skipped hops shown after it.
  const last = waiting ? ns.indexOf(ran[ran.length - 1].n) : ns.length - 1;
  const atEnd = ns.length > 0 && at >= last;

  const tick = useRef(null);
  tick.current = () => {
    if (at >= last) { setRunning(false); return; }
    onSelect?.(ns[at + 1]);
    if (at + 1 >= last) setRunning(false);
  };
  useEffect(() => {
    if (!running || still) return undefined;
    const t = setInterval(() => tick.current?.(), speed);
    return () => clearInterval(t);
  }, [running, speed, still]);
  useEffect(() => { if (still) setRunning(false); }, [still]);
  const toggleRun = () => {
    if (still) return;
    if (running) { setRunning(false); return; }
    if (atEnd && !waiting) onSelect?.(ns[0]);
    else if (!ns.includes(selected)) onSelect?.(ns[0]);
    else if (atEnd) return;
    setRunning(true);
  };
  const go = (d) => { setRunning(false); const n = ns[Math.min(Math.max(last, at), Math.max(0, at + d))]; if (n != null) onSelect?.(n); };

  const frames = useRef({});
  const onKey = (e, n) => { const next = stepKey(e, n, ns, onSelect); if (next != null && next !== n) frames.current[next]?.focus(); };
  // Keep the chosen frame in view (the filmstrip and the strip scroll sideways).
  // Sideways only, inside its own row: scrollIntoView would scroll the page too and pull the view above it out of sight.
  useEffect(() => {
    const el = frames.current[cur], row = el?.parentElement;
    if (!el || !row) return;
    const left = el.offsetLeft - row.offsetLeft, right = left + el.offsetWidth;
    if (left < row.scrollLeft) row.scrollTo?.({ left, behavior: "smooth" });
    else if (right > row.scrollLeft + row.clientWidth) row.scrollTo?.({ left: right - row.clientWidth, behavior: "smooth" });
  }, [cur]);

  if (!hops.length) return <p className="ev-empty" data-testid="reel-empty">Run a use case to fill the reel.</p>;

  // A step is coloured by its SENDER's lane in every view, as in Sequence (owner, 2026-12-06). In the player the card the stage shows is
  // always the current one, even before anything is selected (mock v2 acceptance); the strip marks only a step the visitor picked.
  const thumb = (h, cls = "rl2-thumb") => (
    <button key={h.n} type="button" className={cls} ref={(el) => { frames.current[h.n] = el; }} style={{ "--lane": laneVar(h.from), "--lane-stroke": laneStroke(h.from) }} data-lane={laneOf(h.from)}
      data-verdict={h.verdict || "ok"} aria-current={h.n === (strip ? selected : cur) ? "step" : undefined} tabIndex={h.n === cur ? 0 : -1}
      aria-label={`Step ${h.n}, ${txt(h.title)}, ${verdictWord(h.verdict)}`} data-testid={`frame-${h.n}`} data-hop-index={h.n}
      onClick={() => { setRunning(false); onSelect?.(h.n); }} onKeyDown={(e) => onKey(e, h.n)}>
      <span className="rl2-thumb__top"><span className="rl2-n">{h.n}</span><Verdict v={h.verdict} /></span>
      <b className="rl2-thumb__t">{txt(h.title)}</b>
      <span className="rl2-thumb__r">{actorOf(h.from, readsReal(h, hops)).label} → {actorOf(h.to, readsReal(h, hops)).label}</span>
    </button>
  );

  // The one-row strip under Topology, Flow and Tokens.
  // A focusable region (§2.4): the row scrolls sideways, so a keyboard user can reach and scroll it.
  if (strip) return <div className="rl2-strip" role="region" tabIndex={0} aria-label="Steps of this run, click one" data-testid="movie-reel">{shown.map((h) => thumb(h))}</div>;

  const step = shown[at];
  const controls = (
    <div className="sq-bar rl2-bar" role="toolbar" aria-label="Movie reel controls">
      <span className="sq-bar__main">
      <button type="button" onClick={() => go(-1)} disabled={at <= 0} aria-label="Previous step">‹ Prev</button>
      <button type="button" className="primary" onClick={toggleRun} aria-disabled={still || (atEnd && waiting) ? "true" : undefined}
        aria-describedby={still ? "rl2-still-why" : undefined} data-state={running ? "running" : "paused"}>{running ? "Pause" : atEnd && !waiting ? "Replay" : "Play"}</button>
      <button type="button" onClick={() => go(1)} disabled={atEnd} aria-label="Next step">Next ›</button>
      {still && <span id="rl2-still-why" className="ev-muted">Motion is reduced: step through with Prev and Next.</span>}
      <label className="sq-speed">Speed{" "}
        <select aria-label="Walk-through speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}</select>
      </label>
      </span>
      {tools && <span className="sq-bar__end">{tools}</span>}
    </div>
  );
  const progress = (
    <ol className="rl2-progress" aria-hidden="true">
      {shown.map((h, i) => <li key={h.n} data-on={i <= at ? "true" : "false"} data-verdict={h.verdict || "ok"} />)}
    </ol>
  );

  return (
    <section className="ev-root rl2" aria-label="Movie reel" data-testid="movie-reel">
      {controls}
      {progress}

      {step && (
        <>
          {/* a screen reader hears the step number and title only, never the whole stage with its teaching text on every step */}
          <p className="ev-sr" aria-live="polite" data-testid="reel-announce">{`Step ${step.n} of ${shown.length}: ${txt(step.title)}`}</p>
          <article className="rl2-stage" style={{ "--lane": laneVar(step.from) }} data-testid="reel-stage">
            <header className="rl2-stage__head">
              <span className="rl2-stage__count"><span className="rl2-n rl2-n--big">{step.n}</span><span className="ev-muted">of {shown.length}</span></span>
              <Verdict v={step.verdict} />
            </header>
            <h3 className="rl2-stage__t">{txt(step.title)}</h3>
            <Route h={step} hops={hops} big still={still} />
            {step.narrative && <p className="rl2-stage__say">{txt(step.narrative)}</p>}
            <p className="rl2-stage__req"><Request h={step} hops={hops} /><Refs spec={step.spec} /></p>
            <Teach spec={step.spec} />
          </article>
          <div className="rl2-film" role="region" tabIndex={0} aria-label="All steps, click one">{shown.map((h) => thumb(h))}</div>
        </>
      )}

      {skipped.length > 0 && (
        <div className="rl-more">
          <button type="button" className="ev-chipbtn" aria-expanded={showSkipped} onClick={() => setShowSkipped((v) => !v)}>
            {showSkipped ? `− ${skipped.length} hops not in this run` : `+ ${skipped.length} hops not in this run`}
          </button>
          <span className="ev-muted">{skipped.map((h) => txt(h.title)).join(", ")} did not run. {showSkipped ? "They are shown faint." : "Click to show them faint."}</span>
        </div>
      )}
    </section>
  );
}
