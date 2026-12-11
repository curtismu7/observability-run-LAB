// autoHost.js: how an auto Story drives the page (spec docs/specs/2026-12-07-auto-story.md). It turns autoScript.js's data steps into engine.js steps and
// gives the engine its `host`, through a small VIEW interface the kit provides (shared/agent-run/ConsumerViews.jsx, `story` prop), so this file never
// imports the kit. A change to how Story switches views, fills or sends a prompt, answers a hold or reads the run is an edit to this file only.
// Vendor byte for byte to web/src/story/autoHost.js; never edit a lab's copy.
//
// The view interface (read through a getter, so Story always sees the latest render):
//   { view: 'site' | 'full' | 'details', setView(v), sendPrompt(text), answerHold(approve), runHops() -> hops,
//     busy: boolean (a run is pending or still being revealed), held: boolean (the run waits at a hold),
//     holdApproved: false once a hold is declined or dismissed; the kit supplies this from the lab's story prop,
//     mode: 'mock' | 'real' (anything but 'mock' is Real),
//     modeKnown: boolean (the lab has read its mode; useAutoStory never starts before it is true), open() (opens the consumer view's corner
//     panel if the visitor closed it; called before a step that uses the assistant) }
// busy, held and mode may also be functions. The kit calls update() on every render; a run starts when busy turns on and lands when it turns off (or
// when it reaches a hold). Story never re-runs anything when it switches views: a view switch is setView() and nothing else (criterion 29.1).
import { buildAutoStory, expandInPlace } from './autoScript.js';

const val = (x) => (typeof x === 'function' ? x() : x);
const SETTLE_MS = 60;   // a view switch re-renders the page before the next target is looked for
const HOP_MARKS = '[data-hop-index], .react-flow__edge[data-id^="h"]';
const EVIDENCE = { css: '[data-testid="evidence-column"]' };   // a hop on a view that marks no hop points here
const last = (desc) => desc?.last ? desc : { ...desc, last: true };
export const RUN_TIMEOUT_REASON = 'The run did not finish in time. Press Next to carry on, or Exit.';

// The page is laid out (a browser) when an element has boxes; jsdom has none, so tests pass their own isVisible.
const laidOut = (el) => typeof el.getClientRects === 'function' && el.getClientRects().length > 0;
export function resolveTarget(desc, root, isVisible = laidOut) {
  if (!desc || !root) return null;
  if (typeof desc === 'string') return [...root.querySelectorAll(desc)].find(isVisible) || null;
  // a hop: its row (Sequence, Run record, Movie reel and Flow's rail carry data-hop-index) or its arrow (Flow and Topology are React Flow: edge data-id h<n>)
  const n = desc.hop !== undefined ? String(desc.hop).replace(/"/g, '') : null;
  const css = n !== null ? `[data-hop-index="${n}"], .react-flow__edge[data-id="h${n}"]` : desc.css;
  if (!css) return null;
  const all = [...root.querySelectorAll(css)].filter(isVisible);
  return (desc.last ? all[all.length - 1] : all[0]) || null;
}

// The answer's first sentence, as the visitor read it (at most 25 words). Nothing on the page: undefined, so the engine shows "(unavailable)" and warns.
export function firstSentence(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const m = /^.*?[.!?](?=\s|$)/.exec(t);
  const s = m ? m[0] : t; const w = s.split(' ');
  return w.length > 25 ? `${w.slice(0, 25).join(' ')}…` : s;
}

// The Story bar is fixed at the bottom; a control the walk asks the viewer to press must never sit under it (or below it, off screen). Scroll the page up by the overlap
// (plus a gap) and return how far it asked to move; 0 when there is no bar, no control or no overlap. The overlay does this on phones only.
const BAR_GAP = 9;
export function clearOfBar(el, bar, scrollBy) {
  if (!el || !bar) return 0;
  const r = el.getBoundingClientRect(); const b = bar.getBoundingClientRect();
  if (!r.width || !b.width || r.bottom + BAR_GAP <= b.top) return 0;   // height only: the bar widens when it says "Your turn", after this runs
  const dy = Math.ceil(r.bottom + BAR_GAP - b.top);
  scrollBy({ top: dy, left: 0, behavior: 'instant' });
  return dy;
}

// Fill the composer the way a person typing would, so the page's own state (React) sees it.
function typeInto(el, text) {
  const proto = el.tagName === 'TEXTAREA' ? globalThis.HTMLTextAreaElement?.prototype : globalThis.HTMLInputElement?.prototype;
  const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, text); else el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * createAutoHost({ api, site, prompts, overrides, names, root, isVisible, timers })
 *   api()   returns the view interface above (a getter: the latest render's values)
 * Returns { host, steps, doc, built, startView, update(), attach(engine) }: pass `steps`, `doc` (as captions) and `host` to createStory, then attach(engine)
 * so a finished run's hop steps are inserted after the step on screen.
 */
export function createAutoHost({ api, site, prompts, overrides = null, names = {}, root = globalThis.document, isVisible = laidOut, timers = null } = {}) {
  const T = timers || { setTimeout: (f, ms) => globalThis.setTimeout(f, ms), clearTimeout: (id) => globalThis.clearTimeout(id) };
  const a0 = api();
  // Real unless the page says, explicitly, 'mock' (an unknown or missing mode must never let Play approve a hold). Read live, every time.
  const modeNow = () => (val(api().mode) === 'mock' ? 'mock' : 'real');
  const mode = modeNow();   // the walk is built for the mode it started in; a change of mode ends it (update())
  const startView = val(a0.view) || 'site';
  const consumerView = startView === 'details' ? 'site' : startView;   // "site" in the walk means the consumer look the visitor started from
  const st = { starts: 0, ends: 0, busy: !!val(a0.busy), held: !!val(a0.held), asking: -1, runs: [], holdApproved: [] };
  const subs = new Set(); let waiters = []; let engine = null;
  const holdAnswers = [];
  const answers = () => [...(root?.querySelectorAll?.('[data-testid="turn-answer"]') || [])].filter(isVisible);
  const opts = { site, prompts, mode, overrides, names };
  const built = buildAutoStory({ ...opts, runs: st.runs });
  const doc = built.doc;
  const q = (desc) => resolveTarget(desc, root, isVisible);

  const hopsMarked = () => !!root?.querySelector?.(HOP_MARKS);
  let marksWaited = false;
  const wanted = (v) => (v === 'details' ? 'details' : consumerView);
  const sleep = (ms) => new Promise((res) => T.setTimeout(res, ms));
  // Before a step: switch to the view it needs (nothing else), then, for a step with waitMs (a hop row that may still be revealing), wait for its target.
  const prepare = (s) => async () => {
    const a = api(); const now = val(a.view); const want = wanted(s.view);
    if (s.view && (now === 'details') !== (want === 'details')) { a.setView(want); await sleep(SETTLE_MS); }
    // a step on the consumer view that uses the assistant (its composer, a hold, the answer): open a corner panel the visitor closed (never a send)
    if (want !== 'details' && (s.prompt || s.live === 'answer') && typeof a.open === 'function') { a.open(); await sleep(SETTLE_MS); }
    // wait for a hop still being revealed, but only on a view that marks hops at all (one that marks none would cost waitMs per bubble)
    // Once per walk, wait for the first hop mark: Flow and Topology draw their edges a moment after the view shows. After that one wait, a view
    // that still marks no hop does not cost another waitMs per bubble.
    if (s.waitMs && s.target?.hop !== undefined && !marksWaited && !hopsMarked()) { marksWaited = true; for (let w = 0; !hopsMarked() && w < s.waitMs; w += 100) await sleep(100); }
    for (let waited = 0; s.waitMs && s.target && !q(s.target) && hopsMarked() && waited < s.waitMs; waited += 100) await sleep(100);
    const win = root?.defaultView || root?.ownerDocument?.defaultView;
    if (s.prompt?.press && win) clearOfBar(q(s.prompt.press), root.querySelector?.('.story-bar'), (o) => win.scrollBy(o));
  };
  const answerText = () => {
    const el = q({ css: '[data-testid="turn-answer-text"]', last: true }) || q({ css: '[data-testid="turn-answer"]', last: true });
    return { answer: firstSentence(el?.textContent) };
  };
  // A step that waits for a run points at what THAT run produced: before it lands, an older answer on the page is not its target (otherwise the
  // engine would take the previous prompt's answer as this one's, sent early).
  const askedAt = [];
  const landedFor = (i) => { const m = askedAt[i]; return !!m && (st.ends > m.ends || (st.held && !m.held)); };
  const toEngine = (s) => ({
    ...s,
    // An accepted hold closes its Beat before the retry lands. Only this
    // hold's recorded answer belongs to it: never spotlight an older turn.
    target: !s.target ? undefined : s.target.hop !== undefined ? () => q(s.target) || (hopsMarked() ? null : q(EVIDENCE))
      : s.prompt?.hold ? () => q(last(s.target)) || (() => {
        const before = holdAnswers[s.ask];
        return before ? answers().find((el) => !before.includes(el)) || null : null;
      })() : s.trigger === 'run-done' && Number.isInteger(s.ask) ? () => (landedFor(s.ask) ? q(s.target) : null) : () => q(s.target),
    before: s.view || s.waitMs || s.prompt ? prepare(s) : undefined,
    live: s.live === 'answer' ? answerText : undefined,
  });
  const steps = built.steps.map(toEngine);

  // A run landed (ended, or reached a hold): keep its hops for the prompt that asked, rebuild, insert the new steps after the one on screen.
  const landed = () => {
    if (st.asking < 0) return;
    const hops = api().runHops?.();
    if (!Array.isArray(hops)) return;
    st.runs[st.asking] = hops.slice();
    const next = buildAutoStory({ ...opts, runs: st.runs.map((hops, i) => ({ hops, holdApproved: st.holdApproved[i] })) });
    const after = engine ? engine.state().index : steps.length - 1;
    expandInPlace(steps, next.steps.map(toEngine), { after, doc, nextDoc: next.doc });
  };
  const settle = () => {
    const keep = [];
    for (const w of waiters) {
      if ((st.ends > w.m.ends && !st.busy) || (st.held && !w.m.held)) { T.clearTimeout(w.timer); w.res({ ok: true }); } else keep.push(w);
    }
    waiters = keep;
  };
  const notify = () => subs.forEach((f) => { try { f(); } catch { /* a listener must not stop the story */ } });

  let storyEnded = false;
  function update() {
    if (engine && !storyEnded && modeNow() !== mode) { storyEnded = true; try { engine.exit(); } catch { /* the walk is over either way */ } return; }   // Mock <-> Real: end the Story, never carry on in the other mode
    const a = api(); const busy = !!val(a.busy); const held = !!val(a.held);
    let changed = false;
    if (busy && !st.busy) { st.starts += 1; changed = true; }
    if (!busy && st.busy) { st.ends += 1; changed = true; }
    const reachedHold = held && !st.held;
    if (held !== st.held) changed = true;
    if (reachedHold && st.asking >= 0) {
      st.holdApproved[st.asking] = undefined;
      holdAnswers[st.asking] = answers();
    }
    if (st.held && !held && st.asking >= 0) {
      const approved = val(a.holdApproved);
      st.holdApproved[st.asking] = approved === false ? false : undefined;
    }
    st.busy = busy; st.held = held;
    // Some adapters keep `held` true from the first reveal until their one
    // approved retry has landed. A held run may therefore expose more hops on
    // an idle render without a new busy cycle. Refresh its current run only;
    // there is no additional send, start, end or target press.
    if ((!busy && (changed || st.held)) || reachedHold) landed();
    if (changed) { notify(); settle(); }
  }

  const host = {
    mode: modeNow,
    query: (sel) => q(sel),
    mark: () => ({ starts: st.starts, ends: st.ends, held: st.held }),
    runStarted: (m) => st.starts > (m?.starts ?? 0),
    runInFlight: () => st.busy && !st.held,
    onRun: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    waitForRun: (m, timeoutMs) => new Promise((res) => {
      const w = { m: m || { starts: 0, ends: 0, held: false }, res, timer: null };
      w.timer = T.setTimeout(() => { waiters = waiters.filter((x) => x !== w); res({ ok: false, reason: RUN_TIMEOUT_REASON }); }, timeoutMs);
      waiters.push(w); settle();
    }),
    prefill: (step) => {
      if (step.prompt?.hold) return;
      if (Number.isInteger(step.ask)) { st.asking = step.ask; askedAt[step.ask] = { ends: st.ends, held: st.held }; }
      const el = q({ css: '[data-testid="composer-input"]' });
      if (el && typeof step.prompt?.text === 'string') typeInto(el, step.prompt.text);
    },
    // Play for me only (engine.js). A hold is answered for the viewer in Mock only; in Real, Play waits for the presenter and never approves.
    send: (step) => {
      const a = api();
      if (step.prompt?.hold) {
        if (modeNow() === 'mock') return Promise.resolve(a.answerHold?.(true));
        if (!st.held) return Promise.resolve();   // Real, and the presenter already answered: nothing to wait for
        return new Promise((res) => { const off = host.onRun(() => { if (!st.held) { off(); res(); } }); });
      }
      if (Number.isInteger(step.ask)) st.asking = step.ask;
      const btn = q(step.prompt?.press || '[data-testid="composer-send"]');
      if (btn && !btn.disabled) { btn.click(); return undefined; }   // a script click (untrusted): never mistaken for the viewer's own input
      return a.sendPrompt?.(step.prompt?.text);
    },
    switchTab: () => {},
    runHops: () => { const h = api().runHops?.(); return Array.isArray(h) ? h : []; },
    headerBottom: () => { const h = root?.querySelector?.('.shell-bar'); return h ? Math.max(0, h.getBoundingClientRect().bottom) : 0; },   // scrolled off the top: 0
    header: () => root?.querySelector?.('.shell-bar') || null,
  };

  return { host, steps, doc, built, startView, update, attach: (e) => { engine = e; }, state: () => ({ ...st, runs: [...st.runs], holdApproved: [...st.holdApproved] }) };
}
