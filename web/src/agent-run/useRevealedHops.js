import { useCallback, useEffect, useRef, useState } from "react";

// Reveals a run's hops one at a time so the evidence views fill in live. It paces hops the engine already produced (mock or real alike):
// it never invents, reorders or drops one. `runKey` identifies the run: a new key plays from the first hop; the same key with new `hops`
// (a hold that was answered) carries on from where it stopped.
//   - A hop with verdict "held" or "obligation" pauses the reveal (a person has to decide). `held` is true until that hop changes; then it resumes.
//   - With animate:false the same run's newly appended hops appear immediately, preserving the prefix; in test mode
//     and under reduced motion everything is likewise shown at once (up to a hold).
//   - animate: false (default true): a run that is only being RE-SHOWN (an old result picked again, a persona or Mock | Real switch, coming back from
//     another page) appears at once. The lab sets it per run: animate only the run it has just received.
//   - holds: "terminal" (default "pause"): a held hop is shown but nobody resumes it (the lab's simulated hold ends the run), so the reveal does not
//     stop there, `held` stays false, and `done` / Replay / Save come at the end.
//   - Hops with verdict "skip" (steps not in this run) are not paced: they appear in the same step as the hop before them.
// Returns { shown, revealed, total, playing, done, held, unresolvedHeld, last, toggle, replay, skip, stepBack, stepForward, speed, setSpeed }.
// unresolvedHeld remembers the seen hold when Step back moves the cursor; only changed evidence or a new run clears it.
const DEFAULT_MS = 650;
const instant = () => {
  try {
    if (import.meta.env && import.meta.env.MODE === "test") return true;
    return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch { return false; }
};
const isHold = (hop) => hop && (hop.verdict === "held" || hop.verdict === "obligation");
const firstHeld = (hops) => hops.findIndex(isHold);
// The count shown after revealing one more hop from `from`: the next hop plus the not-run (skip) hops that follow it, unless it is a hold we stop on.
const stepTo = (hops, from, pause) => {
  let n = Math.min(hops.length, from + 1);
  if (pause && isHold(hops[n - 1])) return n;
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
  const [unresolvedHeld, setUnresolvedHeld] = useState(false);
  const timer = useRef(null);
  const at = useRef(hops.length); // the position as the ticks see it, so a tick never runs past a hold or the end before React re-renders
  const paused = useRef(false); // stopped on a hold, so a later change of that hop resumes
  const heldRun = useRef(null); // preserve a seen hold while its cursor moves; only changed evidence or a run key clears it
  const justReset = useRef(false); // the run just (re)started in this commit: the hops-changed effect must not mistake it for an answered hold
  const inspecting = useRef(false); // Prev owns its cursor on every view, so the recorded hold cannot undo that inspection.
  const stoppedByVisitor = useRef(false); // Pause, Skip and manual stepping stop endpoint continuation
  const previousLength = useRef(hops.length);
  const holdAwaitingAnswer = useRef(null); // the observed approval's cursor, not its polling snapshot's identity
  const initializedHold = useRef(null); // the reset effect's cursor, before the state update reaches the next effect
  const stop = () => clearInterval(timer.current);
  useEffect(() => stop, []);

  at.current = revealed;
  const fresh = settled === runKey; // false only on the one render in which a new run starts, before the reset effect has run
  const held = pause && !inspecting.current && fresh && revealed > 0 && isHold(hops[revealed - 1]);
  if (heldRun.current !== null && heldRun.current.key !== runKey) heldRun.current = null;
  // Keep the old hold until the evidence effect sees its answer. Clearing it during render
  // erases the identity needed to resume, especially after Step back in instant mode.
  if (held) heldRun.current = { key: runKey, at: revealed - 1 };
  useEffect(() => { setUnresolvedHeld(heldRun.current !== null); });
  // A new run (or the first) plays from the first hop; a cleared run shows nothing.
  useEffect(() => {
    stop(); paused.current = false; inspecting.current = false; stoppedByVisitor.current = false; justReset.current = true; previousLength.current = hops.length; holdAwaitingAnswer.current = null; initializedHold.current = null; heldRun.current = null;
    setSettled(runKey);
    if (!hops.length) { at.current = 0; setRevealed(0); setPlaying(false); return; }
    if (instant() || animateRef.current === false) {
      const h = holdAt(hops); at.current = h >= 0 ? h + 1 : hops.length; setRevealed(at.current); setPlaying(false); paused.current = h >= 0;
      if (h >= 0) initializedHold.current = { index: h, verdict: hops[h]?.verdict };
      return;
    }
    at.current = stepTo(hops, 0, pauseRef.current);
    setRevealed(at.current);
    setPlaying(hops.length > at.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey]);

  // Only real state transitions carry on a reveal. An unchanged or appended same-run polling snapshot
  // cannot take over a Prev cursor, and an endpoint append cannot restart playback the visitor stopped.
  useEffect(() => {
    const appended = hops.length > previousLength.current;
    previousLength.current = hops.length;
    if (justReset.current) {
      justReset.current = false;
      holdAwaitingAnswer.current = initializedHold.current || (held ? { index: revealed - 1, verdict: hops[revealed - 1]?.verdict } : null);
      initializedHold.current = null;
      return;
    }
    const waiting = heldRun.current !== null
      ? { index: heldRun.current.at, verdict: hops[heldRun.current.at]?.verdict }
      : holdAwaitingAnswer.current;
    const answered = Boolean(waiting && !isHold(hops[waiting.index]));
    // An unanswered hold remembers its place during Step back. An actual answer clears
    // inspection and continues only when evidence changes, not on a polling snapshot.
    if (inspecting.current && !answered) { holdAwaitingAnswer.current = null; return; }
    if (answered) { heldRun.current = null; setUnresolvedHeld(false); inspecting.current = false; stoppedByVisitor.current = false; paused.current = false; }
    if (waiting) {
      const hop = hops[waiting.index];
      // A genuine answer clears an earlier Step stop; unchanged records still cannot take over its cursor.
      if (hop && !isHold(hop)) { holdAwaitingAnswer.current = null; paused.current = false; stoppedByVisitor.current = false; }
      else if (hops[revealed - 1]?.verdict === waiting.verdict) return;
      else holdAwaitingAnswer.current = null;
    }
    if (stoppedByVisitor.current && !answered) return;
    const continueImmediate = appended && animateRef.current === false && !paused.current && !held;
    const continueAnimated = appended && !paused.current && !held;
    if (held) return;
    if (!answered && !paused.current && !continueImmediate && !continueAnimated) return;
    paused.current = false;
    // Step back preserves paused.current: answering an inspected hold continues from its cursor.
    if (instant() || animateRef.current === false) { const h = holdAt(hops.slice(revealed)); at.current = h >= 0 ? revealed + h + 1 : hops.length; setRevealed(at.current); paused.current = h >= 0; return; }
    if (revealed < hops.length) setPlaying(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hops, runKey]);

  // Stop on a hold, and stop the moment the last hop is shown (no extra tick, so the spinner goes away with it).
  useEffect(() => {
    if (playing && held) { setPlaying(false); paused.current = true; holdAwaitingAnswer.current = { index: revealed - 1, verdict: hops[revealed - 1]?.verdict }; }
    else if (playing && hops.length > 0 && revealed >= hops.length) setPlaying(false);
  }, [playing, held, revealed, hops.length]);

  useEffect(() => {
    if (!playing) return undefined;
    timer.current = setInterval(() => {
      if (at.current >= hops.length) { stop(); setPlaying(false); return; }
      const n = stepTo(hops, at.current, pauseRef.current);
      at.current = n;
      setRevealed(n);
      const onHold = pauseRef.current && isHold(hops[n - 1]);
      if (onHold || n >= hops.length) { stop(); setPlaying(false); paused.current = onHold; if (onHold) holdAwaitingAnswer.current = { index: n - 1, verdict: hops[n - 1]?.verdict }; }
    }, speed);
    return () => stop();
  }, [playing, speed, hops.length, runKey]); // eslint-disable-next-line react-hooks/exhaustive-deps  (runKey: a new run of the same length restarts the interval)

  const toggle = useCallback(() => {
    if (held) return;
    setPlaying((p) => {
      stoppedByVisitor.current = p;
      if (!p && revealed >= hops.length) setRevealed(1);
      return !p;
    });
  }, [held, revealed, hops.length]);

  // Replay: play the same run again from the first hop (it stops again at a hold the run still has).
  const replay = useCallback(() => {
    if (!hops.length) return;
    paused.current = false; inspecting.current = false; stoppedByVisitor.current = false; holdAwaitingAnswer.current = null;
    if (instant()) { const h = holdAt(hops); setRevealed(h >= 0 ? h + 1 : hops.length); setPlaying(false); paused.current = h >= 0; return; }
    at.current = stepTo(hops, 0, pauseRef.current);
    setRevealed(at.current);
    setPlaying(hops.length > at.current);
  }, [hops]);

  // Skip: show the rest of the run at once (up to a hold), for a visitor who does not want to wait for the reveal.
  const skip = useCallback(() => {
    stop(); inspecting.current = false; stoppedByVisitor.current = false;
    const h = holdAt(hops);
    const n = h >= 0 ? h + 1 : hops.length;
    at.current = n; paused.current = h >= 0;
    if (h >= 0) holdAwaitingAnswer.current = { index: h, verdict: hops[h]?.verdict };
    else holdAwaitingAnswer.current = null;
    setRevealed(n); setPlaying(false);
  }, [hops]); // eslint-disable-next-line react-hooks/exhaustive-deps

  // Manual moves stop the clock before updating the same cursor the interval reads: a queued tick cannot advance
  // past the requested hop. Moving back is not an answer to a hold, but does allow choosing another one explicitly.
  const stepBack = useCallback(() => {
    stop(); inspecting.current = true; stoppedByVisitor.current = false; holdAwaitingAnswer.current = null; setPlaying(false);
    at.current = Math.max(0, Math.min(at.current, hops.length) - 1);
    setRevealed(at.current);
  }, [hops.length]);
  const stepForward = useCallback(() => {
    stop(); setPlaying(false);
    if (!hops.length) return;
    inspecting.current = false; stoppedByVisitor.current = false;
    if (held) { paused.current = true; stoppedByVisitor.current = true; holdAwaitingAnswer.current = { index: revealed - 1, verdict: hops[revealed - 1]?.verdict }; return; }
    stoppedByVisitor.current = true;
    at.current = stepTo(hops, at.current, pauseRef.current);
    paused.current = pauseRef.current && isHold(hops[at.current - 1]);
    // First landing on a hold through Step owns the same answer transition as
    // the interval: resolution clears this manual stop without replaying it.
    if (paused.current) holdAwaitingAnswer.current = { index: at.current - 1, verdict: hops[at.current - 1]?.verdict };
    setRevealed(at.current);
  }, [held, hops]);

  // On the render in which a new run starts nothing of the run before is shown (no flash of all its hops, no stale Now line, no Replay / Save enabled).
  return {
    shown: fresh ? hops.slice(0, revealed) : [], revealed: fresh ? revealed : 0, total: hops.length, playing: fresh && playing, held, unresolvedHeld: heldRun.current !== null || unresolvedHeld,
    done: fresh && hops.length > 0 && revealed >= hops.length && !held, last: fresh ? hops[revealed - 1] || null : null,
    toggle, replay, skip, stepBack, stepForward, speed, setSpeed,
  };
}
export default useRevealedHops;
