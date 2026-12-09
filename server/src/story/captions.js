// captions.js: reads captions.md (the ONE wording file, shared by the live Story and the recorded video) into the shape /api/story serves, and checks
// that the wording and a demo's steps agree (the parity test). Pure, no imports, no network, no file access: the lab reads the file and passes the text.
// Vendor to server/src/story/captions.js, byte-for-byte; never edit a lab's copy.
//
// captions.md format (the same one the video's captions.py has always read):
//   an optional leading <!-- comment -->; sections separated by a line holding only "---"; each section starts with a "# " heading:
//   "# Opening Slide", "# Closing Slide", "# Slide: <key>" or "# Step: <key>".
//   A step has "## Title" and "## Text". A slide has "## Title", "## Lead", "## Column A: <label>", "## Column B: <label>" (each a list of "- " lines),
//   "## Verdict", optionally "## Header" (a line above the title naming the demo; REQUIRED on the Opening Slide, rule 29) and "## Image" (a file name; shown only when a local assets folder supplies it) and "## Layout" (wide) and "## Style" (receipt: the slide's lines are drawn as a timestamped run receipt; compare: an allowed call and a refused call side by side, which takes "## Left hop" and "## Right hop" (the hop ids the take resolves) in place of the two columns).
//   A step may also carry "## Basis" (proven | spec | simulated) and "## Source" (the hop a `proven` caption rests on; the versioned spec a `spec` caption cites). A file with a section
//   "# Basis: required" refuses any step without a Basis; without that section a step needs none. The checks that need the run (is the hop in it? is it Mock?) are proof.js basisCheck.
//   Live values go in {braces} (for example {status}); the page fills them from the DOM.

export class CaptionsError extends Error {
  constructor(message) { super(`captions.md: ${message}`); this.name = 'CaptionsError'; }
}
const fail = (m) => { throw new CaptionsError(m); };

// Line endings are normalised first (a Windows or autocrlf checkout), and a closing --- with no newline after it still ends the last section.
const splitSections = (text) => String(text).replace(/\r\n?/g, '\n').replace(/^\s*<!--[\s\S]*?-->\s*/, '').split(/\n---[ \t]*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);

function splitFields(body) {
  const fields = {};
  const re = /^##[ \t]+(.+?)[ \t]*\n([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/gm;   // (?![\s\S]) is end of text: with the m flag a bare $ would stop at the end of the first line
  let m;
  while ((m = re.exec(body)) !== null) fields[m[1].trim()] = m[2].trim();
  return fields;
}

const bullets = (raw) => {
  const lines = raw.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim());
  if (!lines.length) fail(`a column heading has no "- " bullet lines under it: ${JSON.stringify(raw.slice(0, 120))}`);
  return lines;
};

const STYLES = ['receipt', 'compare'];
function styleOf(raw, which) {
  const v = (raw || '').trim().toLowerCase();
  if (!v) return null;
  if (!STYLES.includes(v)) fail(`${which} has "## Style" ${JSON.stringify(v)}; the only style is: ${STYLES.join(', ')}`);
  return v;
}

const BASIS = ['proven', 'spec', 'simulated'];
const SPEC_VERSION = /(\b\d{4}-\d{2}-\d{2}\b|\bv?\d+\.\d+(?:\.\d+)?\b|\bRFC\s?\d{3,5}\b|\bdraft-[a-z0-9-]+-\d{2}\b)/i;   // same rule as proof.js VERSIONED (this file has no imports)
function basisOf(fields, key) {
  const kind = (fields.Basis || '').trim().toLowerCase(); const source = (fields.Source || '').trim();
  if (!kind) { if (source) fail(`step "${key}" has a "## Source" but no "## Basis"`); return null; }
  if (!BASIS.includes(kind)) fail(`step "${key}" has "## Basis" ${JSON.stringify(kind)}; it must be one of: ${BASIS.join(', ')}`);
  if (kind === 'proven' && !source) fail(`step "${key}" is "proven" but its "## Source" does not name the hop it rests on`);
  if (kind === 'spec' && !SPEC_VERSION.test(source)) fail(`step "${key}" is "spec" but its "## Source" does not cite the spec with a version (for example "MCP 2025-11-25 §3"): ${JSON.stringify(source.slice(0, 80))}`);
  return { kind, source: source || null };
}
const hopId = (raw, name, which) => { const v = (raw || '').trim(); if (!v || /\s/.test(v)) fail(`${which} needs a "## ${name}" with one hop id (no spaces): ${JSON.stringify(v.slice(0, 60))}`); return v; };

function slideFrom(fields, which) {
  for (const k of ['Title', 'Lead', 'Verdict']) if (!fields[k]) fail(`${which} is missing a "## ${k}" section`);
  const style = styleOf(fields.Style, which);
  const base = { title: fields.Title, lead: fields.Lead, verdict: fields.Verdict, header: (fields.Header || '').trim() || null, image: null, wide: false, style };
  if (style === 'compare') return { ...base, colA: null, colB: null, leftHop: hopId(fields['Left hop'], 'Left hop', which), rightHop: hopId(fields['Right hop'], 'Right hop', which) };
  const a = Object.keys(fields).find((k) => k.startsWith('Column A:'));
  const b = Object.keys(fields).find((k) => k.startsWith('Column B:'));
  if (!a || !b) fail(`${which} needs both a "## Column A: ..." and a "## Column B: ..." heading`);
  return {
    title: fields.Title, lead: fields.Lead, verdict: fields.Verdict,
    header: (fields.Header || '').trim() || null,   // the demo's own name, shown above the title on the first page
    colA: { heading: a.split(':').slice(1).join(':').trim(), lines: bullets(fields[a]) },
    colB: { heading: b.split(':').slice(1).join(':').trim(), lines: bullets(fields[b]) },
    image: (fields.Image || '').trim() || null,
    wide: (fields.Layout || '').trim().toLowerCase() === 'wide',
    style,
  };
}

// -> { opening, closing, slides: {key: slide}, steps: {key: {title, text}} }
export function parseCaptions(text) {
  let opening = null; let closing = null; const slides = {}; const steps = {}; let basisRequired = false;
  for (const sec of splitSections(text)) {
    const head = /^#[ \t]+(.+?)[ \t]*(?:\n([\s\S]*))?$/.exec(sec);
    if (!head) fail(`a section has no "# " heading on its first line: ${JSON.stringify(sec.slice(0, 120))}`);
    const heading = head[1].trim(); const fields = splitFields(head[2] || '');
    if (heading === 'Opening Slide') {
      opening = slideFrom(fields, 'Opening Slide');
      // Owner rule (2026-11-24, STANDALONE-RULES rule 29): the first page of every demo and video says what is being shown.
      if (!opening.header) fail('the Opening Slide needs a "## Header" that names what the demo shows (rule 29: every first page has a title)');
    }
    else if (heading === 'Closing Slide') closing = slideFrom(fields, 'Closing Slide');
    else if (heading.startsWith('Slide:')) { const key = heading.slice(6).trim(); if (slides[key]) fail(`slide "${key}" appears twice`); slides[key] = slideFrom(fields, `Slide "${key}"`); }
    else if (heading.startsWith('Basis:')) { if (heading.slice(6).trim().toLowerCase() !== 'required') fail(`"# ${heading}": the only setting is "# Basis: required"`); basisRequired = true; }
    else if (heading.startsWith('Step:')) {
      const key = heading.slice(5).trim();
      if (steps[key]) fail(`step "${key}" appears twice`);
      if (!fields.Title || !fields.Text) fail(`step "${key}" needs both a "## Title" and a "## Text" section`);
      if (fields.Style) fail(`step "${key}" has "## Style": a style belongs on a slide, not on a step`);
      steps[key] = { title: fields.Title, text: fields.Text };
      const basis = basisOf(fields, key); if (basis) steps[key].basis = basis;
    } else fail(`unrecognised section heading "# ${heading}" (expected "Opening Slide", "Closing Slide", "Slide: <key>", "Step: <key>" or "Basis: required")`);
  }
  if (basisRequired) for (const [k, st] of Object.entries(steps)) if (!st.basis) fail(`step "${k}" has no "## Basis" and this file says "# Basis: required"`);
  if (!opening) fail('no "# Opening Slide" section found');
  if (!closing) fail('no "# Closing Slide" section found');
  return { opening, closing, slides, steps };
}

// The parity test: every key in captions.md has a step in the demo, and the reverse. `scriptKeys` = { steps: [...], slides: [...] } of the demo's script
// (the opening and closing slides are the keys "opening" and "closing"). Returns the problems; a lab's test asserts it is empty, so a mismatch fails the
// build and never fails silently at runtime. `scriptKeys.sampleKeys` are the Mock wording keys the steps use (a missing one would silently drop a scene in Mock). `allowUnused` lists caption keys the demo deliberately does not use (the video's sample-only wording).
export function parity(captions, scriptKeys, { allowUnused = [] } = {}) {
  const have = { steps: Object.keys(captions.steps), slides: ['opening', 'closing', ...Object.keys(captions.slides)] };
  const problems = [];
  for (const kind of ['steps', 'slides']) {
    const want = new Set([...(scriptKeys[kind] || []), ...(kind === 'steps' ? scriptKeys.sampleKeys || [] : [])]); const has = new Set(have[kind]);   // a step's Mock wording (sampleKey) must exist too
    for (const k of want) if (!has.has(k)) problems.push(`the demo has ${kind.slice(0, -1)} "${k}" but captions.md does not`);
    for (const k of has) if (!want.has(k) && !allowUnused.includes(k)) problems.push(`captions.md has ${kind.slice(0, -1)} "${k}" but the demo does not`);
  }
  return problems;
}

// Auto Story overrides (spec docs/specs/2026-12-07-auto-story.md, decision 4): a lab's story/captions.md in the same format, where each section is keyed by
// an auto step key (autoScript.js) and replaces that step's WORDS only. Unlike parseCaptions, every section is optional and may give only some fields:
// "# Step: <key>" with "## Title" and/or "## Text"; "# Slide: <key>" (or "# Opening Slide", key "opening"; "# Closing Slide", key "close") with any of
// "## Title", "## Lead", "## Verdict", "## Header", "## Column A: <label>", "## Column B: <label>". A key that matches no step is reported by
// autoScript.applyOverrides (a lab test asserts there is none), so an override never rots silently.
// -> { slides: {key: {title?, lead?, verdict?, header?, colA?, colB?}}, steps: {key: {title?, text?}} }
export function parseOverrides(text) {
  const slides = {}; const steps = {};
  for (const sec of splitSections(text)) {
    const head = /^#[ \t]+(.+?)[ \t]*(?:\n([\s\S]*))?$/.exec(sec);
    if (!head) fail(`a section has no "# " heading on its first line: ${JSON.stringify(sec.slice(0, 120))}`);
    const heading = head[1].trim(); const fields = splitFields(head[2] || '');
    if (heading === 'Opening Slide' || heading === 'Closing Slide' || heading.startsWith('Slide:')) {
      const key = heading === 'Opening Slide' ? 'opening' : heading === 'Closing Slide' ? 'close' : heading.slice(6).trim();
      if (slides[key]) fail(`slide "${key}" appears twice`);
      const o = {};
      for (const [f, k] of [['Title', 'title'], ['Lead', 'lead'], ['Verdict', 'verdict'], ['Header', 'header']]) if (fields[f]) o[k] = fields[f];
      for (const [prefix, k] of [['Column A:', 'colA'], ['Column B:', 'colB']]) {
        const name = Object.keys(fields).find((x) => x.startsWith(prefix));
        if (name) o[k] = { heading: name.split(':').slice(1).join(':').trim(), lines: bullets(fields[name]) };
      }
      if (!Object.keys(o).length) fail(`slide "${key}" overrides nothing: give at least one of Title, Lead, Verdict, Header, Column A, Column B`);
      slides[key] = o;
    } else if (heading.startsWith('Step:')) {
      const key = heading.slice(5).trim();
      if (steps[key]) fail(`step "${key}" appears twice`);
      const o = {};
      if (fields.Title) o.title = fields.Title;
      if (fields.Text) o.text = fields.Text;
      if (!Object.keys(o).length) fail(`step "${key}" overrides nothing: give a "## Title" or a "## Text"`);
      steps[key] = o;
    } else fail(`unrecognised section heading "# ${heading}" in an override file (expected "Opening Slide", "Closing Slide", "Slide: <key>" or "Step: <key>")`);
  }
  return { slides, steps };
}
