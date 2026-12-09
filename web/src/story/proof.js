// proof.js: the pure checks and counts the video's take runs BEFORE it asks the overlay to draw a comparison, a basis chip or the proof counter. The overlay draws what it
// is given and decides nothing (overlay.js); this file is where "is it true?" lives, so a take can refuse instead of drawing something it cannot back up.
// No imports, no DOM, no network, no clock. Vendor to web/src/story/proof.js, byte-for-byte; never edit a lab's copy. The bridge (video/story_bridge.py) loads it
// as a classic script next to overlay.js, so the take calls these inside the page and the numbers are computed from the run it just recorded.
//
// The records the take passes (it resolves hop ids against the run; nothing here reads a run itself):
//   hop   { id, ran, decision, origin }    ran: false = the hop was not part of this run (skipped / "not in this run"); decision: 'allowed' | 'refused' | null (a hop that
//         decides nothing, such as a sign-in) | undefined (unknown); origin: 'logged' | 'simulated' | 'reply' | 'not-logged' (the rule-27 origin, optional)
//   side  { id, outcome, tool, amount, key, status, decision, reason, title, request }   one called hop, fields copied from the hop's own record (never typed)
//
//   compareCheck(left, right)      -> problems[]   the left must be an allowed outcome and the right a refused one, both resolved, else the take is not ok
//   compareDiff(left, right)       -> { fields, text }  which of tool / amount / key differ; text is the pill the overlay shows ("One field differs: amount")
//   basisCheck(step, { mode, hops })-> problems[]  a `proven` step needs its hop in this run and a real (not Mock) run; a `spec` step names a versioned spec
//   proofCounts(hops, mode)        -> counts       run / notRun / allowed / refused / decided / logged / simulated; a number it cannot compute is null, never 0
//   proofCells(counts)             -> { cells, tag }  what overlay.proof() draws; a null count is left out. NO "keys held by the agent" cell exists: it has no honest data source

export const BASIS_KINDS = ['proven', 'spec', 'simulated'];
export const COMPARE_FIELDS = ['tool', 'amount', 'key'];

const str = (v) => typeof v === 'string' && v.trim() !== '';
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';

// A spec citation counts as versioned when it carries a date (2025-11-25), a dotted version (v1.2, 2.1), an RFC number or an IETF draft revision.
export const VERSIONED = /(\b\d{4}-\d{2}-\d{2}\b|\bv?\d+\.\d+(?:\.\d+)?\b|\bRFC\s?\d{3,5}\b|\bdraft-[a-z0-9-]+-\d{2}\b)/i;

export function compareCheck(left, right) {
  const problems = [];
  const sides = [['left', left, 'allowed'], ['right', right, 'refused']];
  for (const [name, s, want] of sides) {
    if (!s || typeof s !== 'object') { problems.push(`the ${name} call is missing from the run: nothing to compare`); continue; }
    if (!str(s.id)) problems.push(`the ${name} call has no hop id`);
    if (s.outcome !== want) problems.push(`the ${name} call must be ${want === 'allowed' ? 'an allowed' : 'a refused'} outcome, it is ${JSON.stringify(s.outcome === undefined ? null : s.outcome)}`);
  }
  if (left && right && left.id && left.id === right.id) problems.push('the left and right calls are the same hop');
  return problems;
}

// Which request fields differ. Only fields both sides carry are compared: a field one side lacks is not claimed to differ.
export function compareDiff(left, right) {
  const fields = COMPARE_FIELDS.filter((f) => left && right && has(left[f]) && has(right[f]) && String(left[f]).trim() !== String(right[f]).trim());
  const text = fields.length === 0 ? 'Same request' : fields.length === 1 ? `One field differs: ${fields[0]}` : `${fields.length} fields differ`;
  return { fields, text };
}

// step: { basis: { kind, source } | null }, as captions.js parses it. mode: 'mock' | 'real'. hops: the run's hop ids (array of ids or of { id, ran }).
export function basisCheck(step, { mode, hops } = {}) {
  const b = step && step.basis; if (!b) return [];
  const problems = [];
  if (!BASIS_KINDS.includes(b.kind)) return [`the basis "${b.kind}" is not one of ${BASIS_KINDS.join(', ')}`];
  if (b.kind === 'proven') {
    if (mode !== 'real') problems.push('a "proven" caption in a Mock run: nothing in a Mock run is proof (tag it "simulated")');
    if (!str(b.source)) problems.push('a "proven" caption must name the hop it rests on');
    else {
      const ids = new Set((Array.isArray(hops) ? hops : []).filter((h) => (typeof h === 'string' ? true : h && h.ran !== false)).map((h) => (typeof h === 'string' ? h : h.id)));
      for (const id of b.source.split(',').map((x) => x.trim()).filter(Boolean)) if (!ids.has(id)) problems.push(`the "proven" hop "${id}" is not in this run`);
    }
  }
  if (b.kind === 'spec' && !(str(b.source) && VERSIONED.test(b.source))) problems.push('a "spec" caption must cite the spec with a version (for example "MCP 2025-11-25 §3" or "RFC 8693"), not just a name');
  return problems;
}

// Counts from the run's own hop list. A count the data cannot support is null: the take draws nothing for it (the overlay omits it), it never shows 0 for "unknown".
export function proofCounts(hops, mode) {
  const out = { mode: mode === 'real' ? 'real' : 'mock', run: null, notRun: null, allowed: null, refused: null, decided: null, logged: null, simulated: null };
  if (!Array.isArray(hops) || !hops.length || !hops.every((h) => h && typeof h === 'object')) return out;
  const ran = hops.filter((h) => h.ran !== false);
  out.run = ran.length; out.notRun = hops.length - ran.length;
  if (ran.every((h) => h.decision !== undefined)) {   // every hop that ran says whether it decided something (null = it decided nothing)
    out.allowed = ran.filter((h) => h.decision === 'allowed').length; out.refused = ran.filter((h) => h.decision === 'refused').length; out.decided = out.allowed + out.refused;
  }
  if (ran.every((h) => h.origin !== undefined)) {
    out.simulated = ran.filter((h) => h.origin === 'simulated').length;
    // "Logged" is the product's own line: never a simulated row, and never anything in a Mock run.
    out.logged = out.mode === 'real' ? ran.filter((h) => h.origin === 'logged').length : 0;
  }
  return out;
}

export function proofCells(c) {
  const cells = [];
  const add = (label, value, note) => { if (Number.isInteger(value) && value >= 0) cells.push(note ? { label, value, note } : { label, value }); };
  if (!c) return { cells, tag: null };
  add('Hops run', c.run, Number.isInteger(c.notRun) && c.notRun > 0 ? `${c.notRun} not in this run` : null);
  add('Calls decided', c.decided, null);
  add('Allowed', c.allowed, null);
  add('Refused', c.refused, null);
  if (c.mode === 'real') add('Logged by the product', c.logged, Number.isInteger(c.run) ? `of ${c.run}` : null);
  return { cells, tag: c.mode === 'mock' ? 'simulated' : null };
}
