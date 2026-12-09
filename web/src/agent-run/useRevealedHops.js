import { useCallback, useEffect, useRef, useState } from "react";

// Reveals a run's hops one at a time so the evidence views fill in live. It paces hops the engine already produced (mock or real alike):
// it never invents, reorders or drops one. `runKey` identifies the run: a new key plays from the first hop; the same key with new `hops`
// (a hold that was answered) carries on from where it stopped.
//   - A hop with verdict "held" pauses the reveal (a person has to decide). `held` is true until that hop changes; then it resumes.
//   - In test mode and under prefers-reduced-motion everything is shown at once (up to a hold), so jsdom tests do not stall at hop 1.
//   - animate: false (default true): a run that is only being RE-SHOWN (an old result picked again, a persona or Mock | Real switch, coming back from
//     another page) appears at once. The lab sets it per run: animate only the run it has just received.
//   - holds: "terminal" (default "pause"): a held hop is shown but nobody resumes it (the lab's simulated hold ends the run), so the reveal does not
//     stop there, `held` stays false, and `done` / Replay / Save come at the end.
//   - Hops with verdict "skip" (steps not in this run) are not paced: they appear in the same step as the hop before them.
// Returns { shown, revealed, total, playing, done, held, last, toggle, replay, skip, stepBack, stepForward, speed, setSpeed }.
const DEFAULT_MS = 650;
const instant = () => {
  try {
    if (import.meta.env && import.meta.env.MODE === "test") return true;
    return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch { return false; }
};
const firstHeld = (hops) => hops.findIndex((h) => h && h.verdict === "held");
// The count shown after revealing one more hop from `from`: the next hop plus the not-run (skip) hops that follow it, unless it is a hold we stop on.
const stepTo = (hops, from, pause) => {
  let n = Math.min(hops.length, from + 1);
  if (pause && hops[n - 1]?.verdict === "held") return n;
  while (n < hops.length && hops[n]?.verdict === "skip") n++;
  return n;
};

export function useRevealedHops({ hops = [], runKey = "", intervalMs = DEFAULT_MS, animate = true, holds = "pause" } = {}) {
  const pause = holds !== "terminal";
  const pauseRef = useRef(pause); pauseRef.current = pause;
  const animateRef = useRef(animate); animateRef.current = animate;
  const holdAt = (hs) => (pauseRef.current ? firstHeld(hs) : -1);
  const [revealed, setRevealed] = useState(hops.length);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(intervalMs);
  const [settled, setSettled] = useState(runKey); // the run whose reveal state is on screen: `done` is never true for a run that has only just started (a stale 'done' from the run before)
  const timer = useRef(null);
  const at = useRef(hops.length); // the position as the ticks see it, so a tick never runs past a hold or the end before React re-renders
  const paused = useRef(false); // stopped on a hold, so a later change of that hop resumes
  const justReset = useRef(false); // the run just (re)started in this commit: the hops-changed effect must not mistake it for an answered hold
  const stop = () => clearInterval(timer.current);
  useEffect(() => stop, []);

  at.current = revealed;
  const fresh = settled === runKey; // false only on the one render in which a new run starts, before the reset effect has run
  const held = pause && fresh && revealed > 0 && hops[revealed - 1]?.verdict === "held";

  // A new run (or the first) plays from the first hop; a cleared run shows nothing.
  useEffect(() => {
    stop(); paused.current = false; justReset.current = true;
    setSettled(runKey);
    if (!hops.length) { at.current = 0; setRevealed(0); setPlaying(false); return; }
    if (instant() || animateRef.current === false) { const h = holdAt(hops); at.current = h >= 0 ? h + 1 : hops.length; setRevealed(at.current); setPlaying(false); paused.current = h >= 0; return; }
    at.current = stepTo(hops, 0, pauseRef.current);
    setRevealed(at.current);
    setPlaying(hops.length > at.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey]);

  // The same run, new hops: a hold that was answered carries on from where it stopped.
  useEffect(() => {
    if (justReset.current) { justReset.current = false; return; }
    if (!paused.current || held) return;
    paused.current = false;
    if (instant()) { const h = holdAt(hops.slice(revealed)); setRevealed(h >= 0 ? revealed + h + 1 : hops.length); paused.current = h >= 0; return; }
    if (revealed < hops.length) setPlaying(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hops, runKey]);

  // Stop on a hold, and stop the moment the last hop is shown (no extra tick, so the spinner goes away with it).
  useEffect(() => {
    if (playing && held) { setPlaying(false); paused.current = true; }
    else if (playing && hops.length > 0 && revealed >= hops.length) setPlaying(false);
  }, [playing, held, revealed, hops.length]);

  useEffect(() => {
    if (!playing) return undefined;
    timer.current = setInterval(() => {
      if (at.current >= hops.length) { stop(); setPlaying(false); return; }
      const n = stepTo(hops, at.current, pauseRef.current);
      at.current = n;
      setRevealed(n);
      const onHold = pauseRef.current && hops[n - 1]?.verdict === "held";
      if (onHold || n >= hops.length) { stop(); setPlaying(false); paused.current = onHold; }
    }, speed);
    return () => stop();
  }, [playing, speed, hops.length, runKey]); // eslint-disable-line react-hooks/exhaustive-deps  (runKey: a new run of the same length restarts the interval)

  const toggle = useCallback(() => {
    if (held) return;
    setPlaying((p) => { if (!p && revealed >= hops.length) setRevealed(1); return !p; });
  }, [held, revealed, hops.length]);

  // Replay (owner 2026-11-28): play the same run again from the first hop (it stops again at a hold the run still has).
  const replay = useCallback(() => {
    if (!hops.length) return;
    paused.current = false;
    if (instant()) { const h = holdAt(hops); setRevealed(h >= 0 ? h + 1 : hops.length); setPlaying(false); paused.current = h >= 0; return; }
    at.current = stepTo(hops, 0, pauseRef.current);
    setRevealed(at.current);
    setPlaying(hops.length > at.current);
  }, [hops]);

  // Skip (a review finding): show the rest of the run at once (up to a hold), for a visitor who does not want to wait for the reveal.
  const skip = useCallback(() => {
    stop();
    const h = holdAt(hops);
    const n = h >= 0 ? h + 1 : hops.length;
    at.current = n; paused.current = h >= 0;
    setRevealed(n); setPlaying(false);
  }, [hops]); // eslint-disable-line react-hooks/exhaustive-deps

  // Manual moves stop the clock before updating the same cursor the interval reads: a queued tick cannot advance
  // past the requested hop. Moving back is not an answer to a hold, but does allow choosing another one explicitly.
  const stepBack = useCallback(() => {
    stop(); paused.current = false; setPlaying(false);
    at.current = Math.max(0, Math.min(at.current, hops.length) - 1);
    setRevealed(at.current);
  }, [hops.length]);
  const stepForward = useCallback(() => {
    stop(); setPlaying(false);
    if (!hops.length) return;
    if (held) { paused.current = true; return; }
    at.current = stepTo(hops, at.current, pauseRef.current);
    paused.current = pauseRef.current && hops[at.current - 1]?.verdict === "held";
    setRevealed(at.current);
  }, [held, hops]);

  // On the render in which a new run starts nothing of the run before is shown (no flash of all its hops, no stale Now line, no Replay / Save enabled).
  return {
    shown: fresh ? hops.slice(0, revealed) : [], revealed: fresh ? revealed : 0, total: hops.length, playing: fresh && playing, held,
    done: fresh && hops.length > 0 && revealed >= hops.length && !held, last: fresh ? hops[revealed - 1] || null : null,
    toggle, replay, skip, stepBack, stepForward, speed, setSpeed,
  };
}
export default useRevealedHops;
