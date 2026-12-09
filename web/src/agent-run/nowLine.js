import { txt } from "../evidence/lanes";

// The "Now" line (owner 2026-11-28): one plain sentence of what the run is doing, read from the hops themselves, never written by the page.
//   nowOf(live) takes what useRevealedHops returns ({ shown, total, playing, held, done, last }) and gives
//   { state: "working" | "held" | "paused" | "done" | "stopped", text, announce } or null when nothing has run.
// `announce` is set only for the states a screen reader should be told about (held, done, stopped), so a run that fills in hop by hop does not
// read out every step.
const CLIP = 140;
const clip = (s) => (s.length > CLIP ? `${s.slice(0, CLIP - 1)}…` : s);
const said = (h) => clip(txt(h.label || h.title || h.kind || "a step"));
const WORD = { working: "Now", held: "Waiting", paused: "Paused", done: "Done", stopped: "Stopped" };

export function nowOf(live) {
  const shown = (live && live.shown) || [];
  const total = (live && live.total) || 0;
  const last = live && live.last;
  if (!last) return null;
  let state, text;
  if (live.held) {
    state = "held"; text = `${said(last)} (step ${last.n} of ${total})`;
  } else if (live.playing) {
    state = "working"; text = `Step ${last.n} of ${total}: ${said(last)}${last.verdict === "skip" ? " (not in this path)" : ""}`;
  } else if (live.done) {
    const stop = shown.find((h) => h.verdict === "deny" || h.verdict === "error");
    const lastRan = [...shown].reverse().find((h) => h.verdict !== "skip");
    if (stop) { state = "stopped"; text = `at step ${stop.n}: ${said(stop)}`; }
    else if (lastRan && (lastRan.verdict === "held" || lastRan.verdict === "obligation")) { state = "stopped"; text = `at step ${lastRan.n}: ${said(lastRan)} (a hold: the run ends here)`; }
    else {
      const ran = shown.filter((h) => h.verdict !== "skip").length;
      state = "done"; text = `${ran} ${ran === 1 ? "step" : "steps"} ran${shown.length > ran ? `, ${shown.length - ran} not in this path` : ""}`;
    }
  } else {
    state = "paused"; text = `at step ${last.n} of ${total}: ${said(last)}`;
  }
  return { state, text, word: WORD[state], announce: state === "working" || state === "paused" ? "" : `${WORD[state]}: ${text}` };
}
