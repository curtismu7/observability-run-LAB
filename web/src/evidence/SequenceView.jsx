import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Tag } from "./Tag";
import CallLine from "./CallLine";
import { callOf, callText, statusOf } from "./calls";
import ActorCard from "./ActorCard";
import { actorOf, actorsIn, isNote, labPrefKey, laneOf, laneStroke, laneVar, ranReal, readPref, stepKey, touches, txt, verdictWord, withSkipped, writePref, readsReal } from "./lanes";
import "./evidence.css";

// Lifeline sequence diagram of one run, ported from AI-DEMO2's SequenceReelDiagram + SequenceActorHeader and driven by
// demo-hop/1 hops. Presentational: it never fetches. Every box is a button: an actor tile or a lifeline box opens the
// actor card, a row (arrow, label or note) calls onSelect(n). Arrow keys move between rows.
const COL = 220;      // lane spacing at 100% (zoomed views)
const MIN_COL = 96;   // fit mode spreads lanes across the width down to this, keeping text full size
const BOX_W = 140;
const ROW = 62; // room for the label box above the arrowhead and the call line below it (owner 2026-12-07: arrows crammed against the box)
const TOP = 86; // the first row clears a two-line top actor box (46 px + outline)
// Owner, 2026-12-06 ("fix the label overflow"): a label is 16 px semi-bold (times the text size), about 9 px a character, not 7.
// This estimate is only the first paint; each label's box then takes its drawn text's measured length (see `measured`).
const CHAR_W = 9;
const FONT_SCALE = { small: 0.8125, medium: 1, large: 1.18 };
// Zoom: "fit" (the default) scales the drawing to the scroller's width, never above 100%, so every lane shows with no sideways scroll;
// − / + switch to a fixed percentage starting from the fitted one, and Fit goes back.
const ZOOM_MIN = 20, ZOOM_MAX = 200, ZOOM_STEP = 10, ZOOM_DEFAULT = "fit";
const FONTS = ["small", "medium", "large"];
const SPEEDS = [{ ms: 1000, label: "1s" }, { ms: 1500, label: "1.5s" }, { ms: 2600, label: "2.6s" }, { ms: 4000, label: "4s" }, { ms: 6000, label: "6s" }];
const SPEED_DEFAULT = 2600;
// remembered per lab (criterion 26): each key carries the lab's id (lanes.js labPrefKey)
const keysFor = (labId) => ({ zoom: labPrefKey("cal.ev.seq.zoom2", labId), font: labPrefKey("cal.ev.seq.font", labId), speed: labPrefKey("cal.ev.seq.speed", labId) });
const STATE_WORD = { idle: "idle", done: "done", active: "working" };

const rowLabel = (h) => `${h.n} · ${txt(h.title)}${h.verdict && h.verdict !== "ok" ? ` · ${verdictWord(h.verdict)}` : ""}`;
const textW = (s, font, measured) => measured[`${font}|${s}`] ?? s.length * CHAR_W * (FONT_SCALE[font] || 1);
const labelW = (s, font, measured) => textW(s, font, measured) + 20;
const noteW = (s, font, measured) => Math.max(150, textW(s, font, measured) + 32);
// An actor's name in its lane box: one line when it fits, else two lines split at the space that keeps the longer line shortest (never
// clipped: the box grows to the longest word and the lanes spread, the chart scrolling sideways; mock v2 acceptance, 2026-12-06).
// sized at the chosen text size (A-/A/A+), like the step labels
const nameW = (s, font = "medium") => s.length * CHAR_W * (FONT_SCALE[font] || 1);
export function nameLines(label, room, font = "medium") {
  const words = String(label).split(/\s+/).filter(Boolean);
  if (words.length < 2 || nameW(label, font) <= room) return [String(label)];
  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const lines = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const w = Math.max(...lines.map((l) => nameW(l, font)));
    if (!best || w < best.w) best = { lines, w };
  }
  return best.lines;
}

// castHops: the whole run, so the actor lanes are drawn before the first hop lands and never move (default: the lanes of `hops`).
// actorStrip: false drops the row of actor chips above the diagram, so the diagram's own lanes are the only actor display (default true).
// tools: buttons the evidence column puts at the right end of the controls bar (Details, Full screen), so they need no row of their own.
// labId: the lab's id for the remembered zoom, text size and speed (EvidenceColumn passes it); default: the page path's first segment.
export default function SequenceView({ hops = [], castHops = null, selected = null, onSelect, actorStrip = true, tools = null, labId }) {
  const K = useMemo(() => keysFor(labId), [labId]);
  const uid = useId().replace(/[^A-Za-z0-9]/g, "");
  const [zoom, setZoom] = useState(() => { const v = readPref(K.zoom, (x) => x === "fit" || (Number(x) >= ZOOM_MIN && Number(x) <= ZOOM_MAX), ZOOM_DEFAULT); return v === "fit" ? v : Number(v); });
  const [boxW, setBoxW] = useState(0);
  const [font, setFont] = useState(() => readPref(K.font, (v) => FONTS.includes(v), "medium"));
  const [speed, setSpeed] = useState(() => Number(readPref(K.speed, (v) => SPEEDS.some((s) => String(s.ms) === v), SPEED_DEFAULT)));
  const [slow, setSlow] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [follow, setFollow] = useState(true);
  const [actor, setActor] = useState(null);
  const [showSkipped, setShowSkipped] = useState(false);
  // Measured label lengths in SVG user units (unaffected by zoom), keyed by text size and label. Re-measured after every render,
  // and stored only when a length changes, so it settles in one extra render; webfonts arriving later trigger one more pass.
  const svgRef = useRef(null);
  const [measured, setMeasured] = useState({});
  const [, setFontsReady] = useState(false);
  useEffect(() => { document.fonts?.ready?.then(() => setFontsReady(true)); }, []);
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const next = {};
    for (const t of svg.querySelectorAll(".sq-al")) {
      if (typeof t.getComputedTextLength !== "function") continue;
      const w = Math.ceil(t.getComputedTextLength());
      const k = `${font}|${t.textContent}`;
      if (w > 0 && measured[k] !== w) next[k] = w;
    }
    if (Object.keys(next).length) setMeasured((m) => ({ ...m, ...next }));
  });
  useEffect(() => writePref(K.zoom, zoom), [K, zoom]);
  useEffect(() => writePref(K.font, font), [K, font]);
  useEffect(() => writePref(K.speed, speed), [K, speed]);

  // Hops that did not run (verdict skip) sit behind a chip, the way AI-DEMO2 collapses "hops not in this run"; expanded,
  // they are drawn faint AFTER every hop that ran. Hidden ones are out of the rows, the arrow keys and slow mode.
  const skipped = hops.filter((h) => h.verdict === "skip").length;
  const shown = useMemo(() => withSkipped(hops, showSkipped), [hops, showSkipped]);
  const total = shown.length;
  const ns = shown.map((h) => h.n);
  // The cast comes from the whole run, not the revealed slice, so columns hold still during a narration.
  const cast = useMemo(() => actorsIn(castHops || shown), [castHops, shown]);

  // Slow mode: rows are revealed one at a time for narration; the rest are drawn faint as pending.
  const [revealed, setRevealed] = useState(total);
  useEffect(() => { if (!slow) setRevealed(total); }, [slow, total]);
  useEffect(() => {
    if (!slow || !playing || revealed >= total) return undefined;
    const t = setTimeout(() => setRevealed((r) => r + 1), speed);
    return () => clearTimeout(t);
  }, [slow, playing, revealed, total, speed]);
  useEffect(() => { if (slow && playing && revealed >= total) setPlaying(false); }, [slow, playing, revealed, total]);
  // While narrating, the newest revealed hop is the selected one, so the step detail follows the story.
  const lastRevealed = slow && revealed > 0 ? shown[revealed - 1]?.n : null;
  useEffect(() => { if (lastRevealed != null) onSelect?.(lastRevealed); }, [lastRevealed]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSlow = () => {
    if (slow) { setSlow(false); setPlaying(false); return; }
    setSlow(true); setRevealed(0); setPlaying(true);
  };
  const goTo = (r) => { setPlaying(false); setRevealed(Math.max(0, Math.min(total, r))); };
  const togglePlay = () => {
    if (revealed >= total && !playing) { setRevealed(0); setPlaying(true); return; }
    setPlaying((p) => !p);
  };
  const reset = () => {
    setZoom(ZOOM_DEFAULT); setFont("medium"); setSpeed(SPEED_DEFAULT); setSlow(false); setPlaying(false);
    setFollow(true); setActor(null); setShowSkipped(false); setRevealed(total);
  };

  const focusN = selected ?? lastRevealed;
  const focusHop = shown.find((h) => h.n === focusN);
  const tabN = focusHop ? focusN : shown[0]?.n;
  const done = shown.slice(0, revealed);
  const actorState = (id) => (touches(focusHop, id) ? "active" : done.some((h) => touches(h, id)) ? "done" : "idle");

  // Follow flow: keep the focused row in view inside the diagram's own scroller (never scrollIntoView, which would
  // also scroll the page and drag the diagram sideways).
  const scrollRef = useRef(null);
  const rowRefs = useRef({});
  const hasHops = hops.length > 0;
  // The scroller's inner width, for the fitted percentage (no ResizeObserver, as in jsdom: the fit is still drawn, the readout says 100%).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, [hasHops]);
  useEffect(() => {
    if (!follow || focusN == null) return;
    const el = rowRefs.current[focusN];
    const box = scrollRef.current;
    if (!el || !box) return;
    const r = el.getBoundingClientRect();
    const v = box.getBoundingClientRect();
    const dy = r.top < v.top ? r.top - v.top : r.bottom > v.bottom ? r.bottom - v.bottom : 0;
    // Sideways only while narrating, and measured on the arrow or note, not the full-width hit row: opening a finished
    // run keeps the first lane pinned at the left.
    let dx = 0;
    const mark = el.querySelector(".sq-msg, .sq-note")?.getBoundingClientRect();
    if (slow && mark && box.scrollWidth > box.clientWidth + 1) {
      if (mark.width > v.width) dx = mark.left + mark.width / 2 - (v.left + v.width / 2);
      else dx = mark.left < v.left + 24 ? mark.left - v.left - 24 : mark.right > v.right - 24 ? mark.right - v.right + 24 : 0;
    }
    if (dx || dy) box.scrollTo({ top: box.scrollTop + dy, left: box.scrollLeft + dx, behavior: "smooth" });
  }, [focusN, follow, slow]);

  const onRowKey = useCallback((e, n) => {
    const next = stepKey(e, n, ns, onSelect);
    if (next != null && next !== n) rowRefs.current[next]?.focus();
  }, [ns, onSelect]);

  // With no revealed hops yet, still draw the actor ladder (castHops) so the stage is never blank before a run.
  if (!hops.length && !cast.length) return <p className="ev-empty" data-testid="sequence-empty">Run a use case to draw its sequence.</p>;

  const labels = shown.map(rowLabel);
  const half = labels.reduce((m, s, i) => Math.max(m, (isNote(shown[i]) ? noteW(s, font, measured) : labelW(s, font, measured)) / 2), 0);
  // Fit uses measured label widths at its outer edges and along each adjacent pair, then distributes only surplus width.
  // COL is only the manual-zoom/default spacing: an upper cap here leaves two lanes in an island on a wide panel.
  const gaps = Math.max(cast.length - 1, 0);
  const nameRoom = cast.reduce((m, id) => Math.max(m, ...nameLines(actorOf(id, ranReal(castHops || shown, id)).label, 0, font).map((l) => nameW(l, font))), 0) + 16;
  // a lane box is never narrower than its actor's name on at most two lines (+ 16 px padding); lanes spread so boxes keep a 12 px gap
  // Fit allocates the remaining panel width only after each adjacent pair can hold its own arrow/note label and actor box.
  // Equal columns with a global half-label margin cannot prevent a short left-to-right hop overlapping its destination.
  const fit = zoom === "fit" && boxW > 0;
  const laneBox = Math.max(Math.min(BOX_W, (fit ? Math.max(MIN_COL, boxW / Math.max(1, cast.length)) : COL) - 12), nameRoom);
  const col = Math.max(fit ? MIN_COL : COL, laneBox + 12);
  const wraps = cast.some((id) => nameLines(actorOf(id, ranReal(castHops || shown, id)).label, laneBox - 16, font).length > 1);
  const topH = wraps ? 46 : 34, footH = wraps ? 40 : 28;
  const lanes = new Map(cast.map((id, i) => [id, i]));
  const spacing = cast.slice(1).map(() => col);
  const noteHalf = (i) => noteW(labels[i], font, measured) / 2;
  const arrowLabel = (i) => labelW(labels[i], font, measured);
  if (fit) shown.forEach((h, i) => {
    const a = lanes.get(h.from), b = lanes.get(h.to);
    if (a === undefined || b === undefined) return;
    if (a === b) {
      // A note is centred 9 units right of its lifeline; reserve room in both directions before adding spare width.
      if (a > 0) spacing[a - 1] = Math.max(spacing[a - 1], noteHalf(i) - 9 + laneBox / 2 + 24);
      if (a < cast.length - 1) spacing[a] = Math.max(spacing[a], noteHalf(i) + 9 + laneBox / 2 + 24);
    } else if (Math.abs(a - b) === 1) {
      // The label is centred between the lanes; half its measured width belongs on each side of that midpoint.
      spacing[Math.min(a, b)] = Math.max(spacing[Math.min(a, b)], arrowLabel(i) + laneBox + 24);
    }
  });
  const outerNote = (id) => shown.reduce((room, h, i) => h.from !== id || !isNote(h) ? room : Math.max(room, noteHalf(i) + 17), 0);
  const leftPad = fit ? Math.max(laneBox / 2 + 8, 80, outerNote(cast[0])) : Math.max(COL / 2, BOX_W / 2 + 8, half + 8);
  const rightPad = fit ? Math.max(laneBox / 2 + 8, 80, outerNote(cast.at(-1))) : leftPad;
  const naturalFitWidth = leftPad + rightPad + spacing.reduce((sum, room) => sum + room, 0);
  const fitExtra = fit && spacing.length ? Math.max(0, boxW - naturalFitWidth) / spacing.length : 0;
  const fitX = [leftPad];
  spacing.forEach((room, i) => fitX.push(fitX[i] + room + fitExtra));
  const colX = (id) => fit ? (fitX[lanes.get(id)] ?? leftPad) : leftPad + cast.indexOf(id) * col;
  const width = fit ? (fitX.at(-1) ?? leftPad) + rightPad : leftPad * 2 + gaps * col;
  // Fit spreads the lanes across the width down to a readable column and never shrinks the drawing below its natural size: a run too wide
  // for the box scrolls sideways (mock v2 acceptance, 2026-12-06: at 375 it was scaled until "Resource server" was clipped).
  const fitPct = 100;
  const pct = zoom === "fit" ? fitPct : zoom;
  const zoomBy = (d) => setZoom((z) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, (z === "fit" ? fitPct : z) + d)));
  const footY = TOP + total * ROW - 22;
  const height = footY + footH + 6;
  const mock = hops.some((h) => h.mock);
  const sel = focusHop ? `, step ${focusHop.n} selected` : "";
  const openActor = (id) => setActor((cur) => (cur === id ? null : id));
  const actorKey = (e, id) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openActor(id); } };

  return (
    <section className="ev-root sq" data-font={font} aria-label="Sequence view" data-testid="sequence-view">
      {/* Full screen never sits on a row of its own (criterion 20): the controls wrap inside .sq-bar__main, the end group stays on the first line */}
      <div className="sq-bar" role="toolbar" aria-label="Sequence controls">
        <span className="sq-bar__main">
        {mock && <Tag state="info" title="Every hop here was produced by the lab's mock engine">MOCK engine</Tag>}
        <span className="sq-grp" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" disabled={pct <= ZOOM_MIN} onClick={() => zoomBy(-ZOOM_STEP)}>−</button>
          <button type="button" aria-label={`Zoom ${pct}%, actual size`} title="Actual size (100%)" onClick={() => setZoom(100)} data-testid="seq-zoom">{pct}%</button>
          <button type="button" aria-label="Zoom in" disabled={pct >= ZOOM_MAX} onClick={() => zoomBy(ZOOM_STEP)}>+</button>
          <button type="button" aria-pressed={zoom === "fit"} title="Fit the whole width: every lane in view" onClick={() => setZoom("fit")} data-testid="seq-fit">Fit</button>
        </span>
        <span className="sq-grp" role="group" aria-label="Text size">
          {FONTS.map((f) => (
            <button type="button" key={f} aria-pressed={font === f} aria-label={`${f} text`} onClick={() => setFont(f)}>{f === "small" ? "A−" : f === "large" ? "A+" : "A"}</button>
          ))}
        </span>
        <button type="button" onClick={reset} title="Zoom, text size, speed and slow mode back to their defaults">Reset</button>
        <span className="sq-sep" aria-hidden="true" />
        <button type="button" aria-pressed={slow} onClick={toggleSlow} title="Reveal the steps one at a time for narration">Slow</button>
        {slow && (<>
          <button type="button" aria-label="Reveal previous step" disabled={revealed <= 1} onClick={() => goTo(revealed - 1)}>‹ Prev</button>
          <button type="button" className="primary" onClick={togglePlay}>{revealed >= total && !playing ? "Replay" : playing ? "Pause" : "Play"}</button>
          <button type="button" aria-label="Reveal next step" disabled={revealed >= total} onClick={() => goTo(revealed + 1)}>Next ›</button>
          <label className="sq-speed">Speed{" "}
            <select aria-label="Step speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {SPEEDS.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}
            </select>
          </label>
          <Tag state="info" testId="slow-badge">Slow mode — {Math.min(revealed, total)}/{total}</Tag>
        </>)}
        <button type="button" aria-pressed={follow} onClick={() => setFollow((f) => !f)} title="Keep the current step in view">Follow flow</button>
        </span>
        {tools && <span className="sq-bar__end">{tools}</span>}
      </div>

      <div className="sq-stage">
        {actorStrip && (
          <div className="sq-actors" role="group" aria-label="Actors, click one for its details">
            {cast.map((id) => {
              const a = actorOf(id, ranReal(castHops || shown, id));
              const st = actorState(id);
              return (
                <button type="button" key={id} className="sq-actor" data-state={st} data-lane={laneOf(id)} style={{ "--lane": laneVar(id), "--lane-stroke": laneStroke(id) }} aria-pressed={actor === id}
                  aria-label={`${a.label}, ${STATE_WORD[st]}, details`} data-testid={`actor-${id}`} onClick={() => openActor(id)}>
                  <span className="ev-ini" aria-hidden="true">{a.initials}</span>
                  <span className="sq-actor__txt"><b>{a.label}</b><span className="sq-actor__st">{STATE_WORD[st]}</span></span>
                </button>
              );
            })}
          </div>
        )}
        <div className="sq-prog" aria-label={`Progress ${Math.min(revealed, total)} of ${total}`} role="img">
          {shown.map((h, i) => <span key={h.n} data-state={h.n === focusN ? "on" : i < revealed ? "done" : "pending"} />)}
        </div>
        {actor && <ActorCard actorId={actor} hops={shown} onSelect={(n) => { setActor(null); onSelect?.(n); }} onClose={() => setActor(null)} />}

        <div className="sq-scroll" ref={scrollRef}>
          <svg ref={svgRef} className="sq-svg" viewBox={`0 0 ${width} ${height}`} width={zoom === "fit" ? undefined : (width * zoom) / 100}
            style={zoom === "fit" ? { width: "100%", maxWidth: `${width}px`, minWidth: `${width}px` } : undefined} data-zoom={zoom === "fit" ? "fit" : String(zoom)} role="group"
            aria-label={`Sequence diagram, ${total} steps${sel}`} data-testid="sequence-svg">
            <defs>
              <marker id={`${uid}a`} markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" className="sq-head" /></marker>
              <marker id={`${uid}b`} markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="12" refX="11" refY="6" orient="auto"><path d="M0,0 L12,6 L0,12 z" className="sq-head sq-head--on" /></marker>
            </defs>
            {cast.map((id) => {
              const x = colX(id);
              const a = actorOf(id, ranReal(castHops || shown, id));
              const lines = nameLines(a.label, laneBox - 16, font);
              const box = (y, h, small, where) => {
                const step = small ? 15 : 17;
                const ty = y + h / 2 + (small ? 4 : 5) - ((lines.length - 1) * step) / 2;
                return (
                  <g role="button" tabIndex={-1} className="sq-lbtn" aria-label={`${a.label} actor details (${where})`} onClick={() => openActor(id)} onKeyDown={(e) => actorKey(e, id)}>
                    <rect className="sq-lbox" x={x - laneBox / 2} y={y} width={laneBox} height={h} rx="7" />
                    <text className={`sq-lt${small ? " sq-lt--sm" : ""}`} x={x} y={ty} textAnchor="middle">
                      {lines.length > 1 ? lines.map((l, k) => <tspan key={k} x={x} dy={k ? step : 0}>{l}</tspan>) : a.label}
                    </text>
                  </g>
                );
              };
              return (
                <g key={id} className="sq-lane" style={{ "--lane": laneVar(id), "--lane-stroke": laneStroke(id) }} data-actor={id} data-lane={laneOf(id)}>
                  {box(4, topH, false, "top")}
                  <line className="sq-life" x1={x} y1={4 + topH} x2={x} y2={footY} />
                  {box(footY, footH, true, "bottom")}
                </g>
              );
            })}
            {shown.map((h, i) => {
              const y = TOP + i * ROW;
              const on = h.n === focusN;
              const pending = slow && i >= revealed;
              const label = labels[i];
              const common = {
                ref: (el) => { rowRefs.current[h.n] = el; },
                className: "sq-row", "data-on": on ? "true" : undefined, "data-pending": pending ? "true" : undefined, "data-verdict": h.verdict || "ok",
                role: "button", tabIndex: h.n === tabN ? 0 : -1, "aria-current": on ? "step" : undefined,
                "aria-label": `Step ${label}, ${actorOf(h.from, readsReal(h, hops)).label} to ${actorOf(h.to, readsReal(h, hops)).label}${pending ? ", not revealed yet" : ""}`,
                "data-testid": `row-${h.n}`, "data-hop-index": h.n,   // auto Story's bubble target (shared/story/autoScript.js)
                onClick: () => onSelect?.(h.n), onKeyDown: (e) => onRowKey(e, h.n),
              };
              const hit = <rect className="sq-hit" x="8" y={y - 33} width={width - 16} height="58" rx="6" />;
              if (isNote(h)) {
                const x = colX(h.from);
                const w = noteW(label, font, measured);
                return (
                  <g key={h.n} {...common} style={{ "--lane": laneVar(h.from), "--lane-stroke": laneStroke(h.from) }}>
                    {hit}
                    <rect className="sq-note" x={x - w / 2} y={y - 20} width={w} height="34" rx="6" />
                    <text className="sq-al" x={x} y={y + 2} textAnchor="middle">{label}</text>
                  </g>
                );
              }
              const x1 = colX(h.from), x2 = colX(h.to);
              const end = x2 > x1 ? x2 - 5 : x2 + 5;
              const mid = (x1 + x2) / 2;
              const w = labelW(label, font, measured);
              return (
                <g key={h.n} {...common} style={{ "--lane": laneVar(h.from), "--lane-stroke": laneStroke(h.from) }}>
                  {callOf(h, hops).kind !== "none" && <title>{[callText(callOf(h, hops)), statusOf(callOf(h, hops))].filter(Boolean).join(" · ")}</title>}
                  {hit}
                  <line className="sq-msg" x1={x1} y1={y} x2={end} y2={y} markerEnd={`url(#${uid}${on ? "b" : "a"})`} />
                  <rect className="sq-albox" x={mid - w / 2} y={y - 31} width={w} height="20" rx="5" />
                  <text className="sq-al" x={mid} y={y - 17} textAnchor="middle">{label}</text>
                  {/* the call line, one line: method, path (a query as ?…) and status; the whole call is in its title. It starts at the sender,
                      below the arrowhead, on its own background, so it never sits on an arrowhead or under a lifeline (mock v2 acceptance, 2026-12-06) */}
                  {(() => {
                    const right = x2 >= x1;
                    const want = Math.max(w, Math.abs(x2 - x1) - 12);
                    const cw = Math.max(40, right ? Math.min(want, width - 8 - (x1 + 6)) : Math.min(want, x1 - 6 - 8));
                    const cx = right ? x1 + 6 : x1 - 6 - cw;
                    return (
                      <foreignObject x={cx} y={y + 8} width={cw} height="21">
                        <div xmlns="http://www.w3.org/1999/xhtml" className="sq-call" data-dir={right ? "right" : "left"} style={{ fontSize: "var(--fs-sm)" }}><CallLine hop={h} hops={hops} compact shortQuery testId={`sequence-call-${h.n}`} /></div>
                      </foreignObject>
                    );
                  })()}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      {skipped > 0 && (
        <button type="button" className="ev-chipbtn" aria-expanded={showSkipped} onClick={() => setShowSkipped((v) => !v)}>
          {showSkipped ? `− ${skipped} hops not in this run` : `+ ${skipped} hops not in this run`}
        </button>
      )}
      <p className="ev-foot">Every actor box and every step row is clickable. Click an actor for what it does; click a step for its full detail.</p>
    </section>
  );
}
