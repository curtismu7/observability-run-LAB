// hold.js: how long a Story bubble or slide is held when Play for me runs. THE one copy of the video's timing: the recorded video (take.py) and the live
// Story use these numbers, and a test fails if they ever differ. Pure, no imports, no DOM. Vendor byte-for-byte; never edit a lab's copy.
//
// Normal speed is an EXACT match of the video's hold() and hold_slide():
//   bubble: max(5.0, words x 0.30 + 2.2) seconds, or the step's own fixed seconds (a prompt step holds 4.5 or 5.0)
//   slide : min(15.0, max(6.0, words x 0.25 + 3.0)) seconds   (ceiling 10 s until 2026-11-30, when the owner relaxed it to 15 s so a slide can be read: docs/specs/2026-11-30-readable-holds.md)
// Reading floor: Faster never takes a hold below words x 60 / READ_WPM_MAX seconds, or below the Normal hold when that is shorter (Faster shortens the
// padding, never the reading time). It never lengthens Normal or Slower: text too long for its Normal hold is a wording problem (unreadable()).
// "words" is Python's str.split(): runs of whitespace separate words.

export const SLIDE_MAX_SECS = 15.0;
export const READ_WPM_MAX = 220;   // the fastest a viewer is asked to read unfamiliar technical text (owner-approved 2026-11-30)
export const SPEEDS = Object.freeze({ slower: 1.5, normal: 1, faster: 0.67 });
export const SPEED_NAMES = Object.freeze(['slower', 'normal', 'faster']);

export const words = (text) => String(text ?? '').split(/\s+/).filter(Boolean).length;

// The video builds the bubble's hold text as caption text + " ".join(lines): NO space between the text and the first line, so the last word of the text
// and the first word of the first line count as one word. That quirk is kept on purpose so Normal is exact; do not "fix" it here without changing take.py.
export function bubbleHold(text, lines = [], fixedSecs = null) {
  if (fixedSecs !== null && fixedSecs !== undefined) return fixedSecs;
  return Math.max(5.0, words(String(text ?? '') + (lines || []).join(' ')) * 0.30 + 2.2);
}

// The slide's hold text is lead + column A lines + column B lines + verdict (the title is not counted).
export const slideWords = (slide) => words([slide.lead, ...(slide.colA?.lines || []), ...(slide.colB?.lines || []), slide.verdict].join(' '));
export const bubbleWords = (text, lines = []) => words(String(text ?? '') + (lines || []).join(' '));   // the same no-space quirk as bubbleHold
export function slideHold(slide) {
  return Math.min(SLIDE_MAX_SECS, Math.max(6.0, slideWords(slide) * 0.25 + 3.0));
}

// The least time the words need at READ_WPM_MAX. holdMs caps it at the hold itself. A step with its own fixed seconds (a prompt step) has no floor.
export const readFloorSecs = (wordCount) => (Math.max(0, wordCount || 0) * 60) / READ_WPM_MAX;
export const wordsPerMinute = (wordCount, secs) => (secs > 0 ? (wordCount * 60) / secs : Infinity);

// Wording check: every slide and bubble whose Normal hold is shorter than its own reading floor. The fix is fewer words, not a longer hold.
// `doc` is the parsed captions ({ opening, closing, slides: {key: slide}, steps: {key: {text, lines?, fixedSecs?}} }). A step with fixed seconds (a prompt step) is skipped.
export function unreadable(doc) {
  const out = [];
  // A list, not one object: a named slide keyed 'opening' or 'closing' must not be overwritten by the Opening or Closing slide. `where` tells them apart.
  const slides = [];
  if (doc?.opening) slides.push(['opening', doc.opening, 'opening']);
  if (doc?.closing) slides.push(['closing', doc.closing, 'closing']);
  for (const [key, s] of Object.entries(doc?.slides || {})) slides.push([key, s, 'slides']);
  for (const [key, s, where] of slides) {
    const n = slideWords(s); const secs = slideHold(s);
    if (readFloorSecs(n) > secs + 1e-9) out.push({ key, kind: 'slide', where, words: n, secs, wpm: Math.round(wordsPerMinute(n, secs)) });
  }
  for (const [key, s] of Object.entries(doc?.steps || {})) {
    if (s.fixedSecs !== null && s.fixedSecs !== undefined) continue;
    const n = bubbleWords(s.text, s.lines); const secs = bubbleHold(s.text, s.lines);
    if (readFloorSecs(n) > secs + 1e-9) out.push({ key, kind: 'step', where: 'steps', words: n, secs, wpm: Math.round(wordsPerMinute(n, secs)) });
  }
  return out;
}

export const speedFactor = (name) => (name in SPEEDS ? SPEEDS[name] : 1);
// The floor is capped at the hold itself, so it only ever limits Faster: Normal and its 15 s ceiling, and Slower, are the plain formula.
export const holdMs = (secs, speed = 'normal', floorSecs = 0) => Math.round(Math.max(secs * speedFactor(speed), Math.min(floorSecs || 0, secs)) * 1000);
