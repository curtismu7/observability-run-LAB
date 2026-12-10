// autoScript.js: the auto Story walk (spec docs/specs/2026-12-07-auto-story.md, owner decisions 1-5). It builds the steps and their words from the lab's
// DATA (site.story, the tagged prompts) and the hops of its runs, so a lab writes no script. A change to the walk's order, its slides or how many prompts
// it asks is an edit to this file only; the words live in storyPhrases.js. Pure: no DOM, no network; the only import is storyPhrases.js. Vendor byte for
// byte to web/src/story/ AND server/src/story/ (the server serves the generated walk at /api/story, toApi()).
//
// The walk (stable keys: an override in the lab's story/captions.md replaces the words of the step with the same key, never its order or target):
//   simulated (Mock only), opening                                   slides, consumer view ("site")
//   assistant, ask-1, [hold-1], answer-1, details-1                  the first prompt in the consumer view (decision 2)
//   hop-<kind>-<i> ...                                               one bubble per hop of that run (i-th hop of that kind), details view, chapters by system
//   verdict-1                                                        slide
//   ask-k, [hold-k], answer-k, sys-<k>-<system> ..., verdict-k       prompts 2 and 3 (details view; one bubble per system)
//   close                                                            slide, back on the site
// Prompts (decision 3): the first `allowed`, the first `narrowed` or `held`, the first `refused` (a prompt's `outcome` tag), at most three; hand-offs are
// skipped. Hop steps exist once their run is known: buildAutoStory({ runs }) adds them, and expandInPlace() inserts them into a story already walking.
//
// A step here is data. Its target is a descriptor that autoHost.js resolves on the page: { css } (the first visible match), { css, last: true } (the
// last visible match) or { hop: n } (the evidence row of hop n: [data-hop-index="n"]). `view` is the view the step needs ("site" or "details").
import {
  OUTCOMES, OUTCOME_WORDS, OUTCOME_ASK, OUTCOME_VERDICT, WORDS, SYSTEM_MANY, phraseFor, hopFields, systemOf, systemLabel, knownKind, classOf,
} from './storyPhrases.js';

export const FORMAT = 'auto-story/1';
export const MAX_PROMPTS = 3;
export const HOP_FRAME_MS = 8000;   // a hop row may still be revealing when the details view opens: autoHost waits for it (waitMs), then the step is skipped honestly
export const PROMPT_SECS = 5.0;     // Play's hold on a prompt step (the video's prompt hold)

// Where each step points. The kit's test ids (shared/agent-run, shared/evidence); one place to change them.
export const TARGETS = Object.freeze({
  assistant: { css: '[data-testid="site-panel"], [data-testid="site-launcher"]' },
  composer: { css: '[data-testid="composer-input"]' },
  send: '[data-testid="composer-send"]',
  hold: { css: '[data-testid="beat"], [data-testid="approval"]' },
  answer: { css: '[data-testid="turn-answer"]', last: true },
  details: { css: '[data-testid="extra-view-switch"]' },
});

const present = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const clipWords = (text, n) => { const w = String(text).split(/\s+/).filter(Boolean); return w.length > n ? `${w.slice(0, n).join(' ')}…` : w.join(' '); };
const slug = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'step';
const ran = (hops) => (Array.isArray(hops) ? hops : []).filter((h) => h && h.verdict !== 'skip');

// Decision 3. Returns the chosen prompts in walk order: allowed, then narrowed/held, then refused.
export function choosePrompts(prompts) {
  const tagged = (Array.isArray(prompts) ? prompts : []).filter((p) => p && present(p.text) && OUTCOMES.includes(p.outcome) && p.outcome !== 'handoff' && !p.handoff);
  const first = (kinds) => tagged.find((p) => kinds.includes(p.outcome));
  return [first(['allowed']), first(['narrowed', 'held']), first(['refused'])].filter(Boolean).slice(0, MAX_PROMPTS);
}

// What the run did, from its hops: a refusal, a failure or a hold anywhere decides; otherwise the tag says whether "allowed" was narrowed.
export function runOutcome(run, tag, resolution) {
  const hops = Array.isArray(run) ? run : run?.hops;
  const holdApproved = Array.isArray(run) ? resolution : run?.holdApproved;
  const r = ran(hops);
  if (!r.length) return 'none';
  if (holdApproved === false && r.some((h) => h.verdict === 'held' || h.verdict === 'obligation')) return 'notApproved';
  const held = r.some((h) => h.verdict === 'held' || h.verdict === 'obligation');
  if (r.some((h) => h.verdict === 'deny')) return 'refused';
  if (r.some((h) => h.verdict === 'error')) return 'failed';
  if (held) return 'held';
  return tag === 'narrowed' && r.some(narrowsScope) ? 'narrowed' : 'allowed';   // the tag alone never says narrowed: a hop must prove it
}
// A hop proves narrowing when its claimDiff's scope after the step is a strict subset of the scope before it.
const scopes = (v) => new Set(String(v ?? '').split(/\s+/).filter(Boolean));
function narrowsScope(h) {
  const d = h?.claimDiff; if (!d || typeof d !== 'object') return false;
  const before = scopes(d.before?.scope); const after = scopes(d.after?.scope);
  return before.size > 0 && after.size < before.size && [...after].every((x) => before.has(x));
}
// The hop that decided the run: the last refusal, failure or hold; else the last hop with a decision; else the last gateway or policy hop; else the last
// 401 challenge; else the last hop.
export function decidingHop(hops) {
  const r = ran(hops);
  const last = (f) => [...r].reverse().find(f);
  return last((h) => ['deny', 'error', 'held', 'obligation'].includes(h.verdict)) || last((h) => h.decision && typeof h.decision === 'object')
    || last((h) => ['gateway', 'check', 'decision'].includes(classOf(h))) || last((h) => classOf(h) === 'challenge') || r[r.length - 1] || null;   // a challenge ranks below the hop that passed the call
}
// Consecutive hops of one system form one chapter (the rail).
export function chapters(hops) {
  const out = [];
  for (const h of ran(hops)) {
    const key = systemOf(h);
    if (out.length && out[out.length - 1].key === key) out[out.length - 1].hops.push(h);
    else out.push({ key, label: systemLabel(key), hops: [h] });
  }
  return out;
}

function verdictSlide(hops, tag, names, holdApproved) {
  const W = WORDS.verdict;
  const out = runOutcome(hops, tag, holdApproved);
  const dh = decidingHop(hops);
  const f = dh ? hopFields(dh, names) : {};
  const sys = dh ? systemLabel(systemOf(dh)) : null;
  const steps = chapters(hops).map((c) => c.label);
  return {
    title: OUTCOME_WORDS[out],
    lead: sys ? W.lead.replace('{system}', sys) + (f.reason ? W.reason.replace('{reason}', clipWords(f.reason, 16)) : '') : W.noHops,
    colA: { heading: W.colA.heading, lines: steps.length ? steps : [W.noHops] },
    colB: { heading: W.colB.heading, lines: [sys ? (f.by ? `${sys} (${clipWords(f.by, 6)})` : sys) : OUTCOME_WORDS.none] },
    verdict: OUTCOME_VERDICT[out], header: null, image: null, wide: false, style: null,
  };
}

/**
 * Build the walk.
 *   site      the lab's site.js object; site.story = { header, lead } (rule 29's first-page title and its one-line lead)
 *   prompts   [{ id, text, outcome: 'allowed'|'narrowed'|'held'|'refused'|'handoff' }]
 *   runs      [hops of the 1st chosen prompt's run, of the 2nd, of the 3rd]; a run not known yet is undefined (its hop steps come later).
 *             A run may be { hops, holdApproved: false } when a held call was declined or dismissed. A plain hop array keeps pending wording.
 *   mode      'mock' | 'real'
 *   overrides parseOverrides(captions.md) (captions.js), or null
 *   names     { actorId: name } a lab's own names for its actors (optional)
 * Returns { steps, doc, chosen, problems, unknownOverrides, unknownKinds }. `doc` is in parseCaptions' shape ({ opening, closing, slides, steps }), so
 * engine.js reads it as its captions and hold.js unreadable(doc) checks it.
 */
export function buildAutoStory({ site = {}, prompts = [], runs = [], mode = 'mock', overrides = null, names = {} } = {}) {
  const problems = []; const unknownKinds = new Set();
  const st = (site && typeof site.story === 'object' && site.story) || {};
  let header = present(st.header) ? String(st.header).trim() : '';
  if (!header) { problems.push('site.story.header is missing: the first page names what the lab shows (rule 29)'); header = present(site?.hero?.title) ? String(site.hero.title) : 'Story'; }
  const chosen = choosePrompts(prompts);
  if (!chosen.length) problems.push('no tagged prompts: tag each prompt with outcome allowed, narrowed, held or refused');

  const doc = { opening: null, closing: null, slides: {}, steps: {} };
  const steps = [];
  const bubble = (key, words, step) => { doc.steps[key] = { title: words.title, text: words.text }; steps.push({ key, type: 'bubble', trigger: 'load', ...step }); };
  const slide = (key, words, step) => { doc.slides[key] = words; steps.push({ key, type: 'slide', trigger: 'load', ...step }); };

  // Opening (rule 29: the header names the demo; the Mock note comes first and carries the same header).
  if (mode === 'mock') slide('simulated', { ...WORDS.simulated, header, image: null, wide: false, style: null }, { view: 'site', modes: ['mock'] });
  const O = WORDS.opening;
  doc.opening = {
    title: O.title, header, lead: chosen.length ? (present(st.lead) ? String(st.lead) : O.title) : WORDS.noPrompts.lead,
    colA: { heading: O.colA.heading, lines: chosen.length ? chosen.map((p) => OUTCOME_ASK[p.outcome]) : [WORDS.noPrompts.line] },
    colB: O.colB, verdict: O.verdict, image: null, wide: false, style: null,
  };
  steps.push({ key: 'opening', type: 'slide', trigger: 'load', view: 'site' });

  const finished = [];
  chosen.forEach((p, i) => {
    const k = i + 1; const first = k === 1; const view = first ? 'site' : 'details';
    const run = runs?.[i];
    const hops = Array.isArray(run) ? run : run?.hops;
    const holdApproved = Array.isArray(run) ? undefined : run?.holdApproved;
    if (first) bubble('assistant', WORDS.assistant, { target: TARGETS.assistant, view, spot: true });
    bubble(`ask-${k}`, WORDS.ask, { target: TARGETS.composer, view, prompt: { text: p.text, press: TARGETS.send }, fixedSecs: PROMPT_SECS, ask: i });
    if (p.outcome === 'held') bubble(`hold-${k}`, WORDS.hold, { trigger: 'run-done', target: TARGETS.hold, view, prompt: { press: TARGETS.hold.css, hold: true }, fixedSecs: PROMPT_SECS, ask: i });
    bubble(`answer-${k}`, WORDS.answer, { trigger: 'run-done', target: TARGETS.answer, view, live: 'answer', ask: i });
    if (first) bubble('details-1', WORDS.details, { target: TARGETS.details, view, spot: true });
    if (Array.isArray(hops)) {
      for (const h of ran(hops)) if (!knownKind(h.kind)) unknownKinds.add(String(h.kind));
      if (first) {
        const nth = {};   // the key is the kind plus its occurrence in this run, never the hop number: an override survives a hop added in front
        for (const h of ran(hops)) {
          const kind = slug(h.kind); nth[kind] = (nth[kind] || 0) + 1;
          const key = `hop-${kind}-${nth[kind]}`;
          const w = phraseFor(h, names, holdApproved);
          const sys = systemOf(h);
          bubble(key, { title: w.title, text: w.text }, { waitMs: HOP_FRAME_MS, target: { hop: h.n }, view: 'details', spot: true, scene: { key: sys, label: systemLabel(sys) } });
        }
      } else {
        const seen = {};
        for (const c of chapters(hops)) {
          seen[c.key] = (seen[c.key] || 0) + 1;
          const key = `sys-${k}-${slug(c.key)}${seen[c.key] > 1 ? `-${seen[c.key]}` : ''}`;
          const last = c.hops[c.hops.length - 1];
          const text = (c.hops.length > 1 ? SYSTEM_MANY.replace('{count}', String(c.hops.length)) : '') + phraseFor(last, names, holdApproved).text;
          bubble(key, { title: c.label, text }, { waitMs: HOP_FRAME_MS, target: { hop: last.n }, view: 'details', spot: true, scene: { key: c.key, label: c.label } });
        }
      }
      const dh = decidingHop(hops); const out = runOutcome(hops, p.outcome, holdApproved);
      finished.push(`${OUTCOME_WORDS[out]}: ${dh ? systemLabel(systemOf(dh)) : OUTCOME_WORDS.none}`);
    }
    slide(`verdict-${k}`, verdictSlide(hops, p.outcome, names, holdApproved), { view: 'details' });
  });

  const C = WORDS.close;
  slide('close', { title: C.title, lead: C.lead, colA: { heading: C.colA.heading, lines: finished.length ? finished : [C.none] }, colB: C.colB, verdict: C.verdict, header: null, image: null, wide: false, style: null }, { view: 'site' });

  const unknownOverrides = overrides ? applyOverrides(doc, overrides) : [];
  return { steps, doc, chosen, problems, unknownOverrides, unknownKinds: [...unknownKinds] };
}

// Words only (decision 4): a step override replaces its title and/or text, a slide override the fields it gives. Returns the keys that match no step.
const STEP_WORDS = ['title', 'text'];
const SLIDE_WORDS = ['title', 'lead', 'verdict', 'header', 'colA', 'colB'];
export function applyOverrides(doc, overrides) {
  const unknown = [];
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && present(typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k])).map((k) => [k, o[k]]));
  for (const [key, o] of Object.entries(overrides?.steps || {})) {
    if (doc.steps[key]) doc.steps[key] = { ...doc.steps[key], ...pick(o, STEP_WORDS) }; else unknown.push(key);
  }
  for (const [key, o] of Object.entries(overrides?.slides || {})) {
    if (key === 'opening' && doc.opening) doc.opening = { ...doc.opening, ...pick(o, SLIDE_WORDS) };
    else if (doc.slides[key]) doc.slides[key] = { ...doc.slides[key], ...pick(o, SLIDE_WORDS) };
    else unknown.push(key);
  }
  return unknown;
}

// A story already walking gets the steps a finished run added. Steps are matched by key; a new one is inserted after the step before it in `next`,
// and only after `after` (the index on screen), so nothing already shown moves. The words are refreshed in place (the engine reads them live).
// Returns { inserted, skipped }.
export function expandInPlace(live, next, { after = -1, doc = null, nextDoc = null } = {}) {
  let prev = -1; let inserted = 0; const skipped = [];
  for (const s of next) {
    const at = live.findIndex((x) => x.key === s.key);
    if (at >= 0) { prev = at; continue; }
    if (prev + 1 <= after) { skipped.push(s.key); continue; }
    live.splice(prev + 1, 0, s); prev += 1; inserted += 1;
  }
  if (doc && nextDoc) {
    doc.opening = nextDoc.opening; Object.assign(doc.slides, nextDoc.slides); Object.assign(doc.steps, nextDoc.steps);
  }
  return { inserted, skipped };
}

// What /api/story serves for an auto lab (the take tools read it: shared/story/tools/story_api.py): the words, the walk's keys in order, and the lab's
// parsed overrides (the page rebuilds the walk from its own runs and applies them). The server builds it from the lab's Mock runs.
export function toApi(built, overrides = null) {
  return {
    format: FORMAT, opening: built.doc.opening, closing: built.doc.closing, slides: built.doc.slides, steps: built.doc.steps,
    script: built.steps.map((s) => ({ key: s.key, type: s.type, view: s.view, ...(s.prompt ? { prompt: { text: s.prompt.text ?? null, press: s.prompt.press ?? null, hold: !!s.prompt.hold } } : {}) })),
    problems: built.problems, unknownOverrides: built.unknownOverrides, overrides: overrides || null,
  };
}
