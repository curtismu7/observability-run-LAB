import { useEffect, useRef, useState } from "react";
import { ViewportPortal } from "@xyflow/react";
import { animate } from "motion/react";
import { createArrowPlayer } from "./arrowPlayer";

// The animation layer for PatternDiagram. Arrows, boxes, labels and the expanded box stay the kit's (click a box for its details, drag, zoom,
// ?box= links, Reset): the player (arrowPlayer.js) only borrows an arrow while it draws it in, sends a packet along it and pulses the box it
// lands on, then gives every inline style back. This file decides WHEN and WHICH arrows to animate.

const TONE = { ok: "var(--status-ok)", deny: "var(--status-deny)", wait: "var(--status-warn)" };
const INFO = "var(--status-info)";
const walkedOf = (steps) => steps.filter((s) => !s.ghost);
const sigOf = (steps) => walkedOf(steps).map((s) => `${s.from}>${s.to}`).join("|");

/** How long one arrow takes to draw: most of a Simulate tick, capped so the live view never lags the run. */
export const travelSeconds = (stepMs) => Math.min(0.9, Math.max(0.3, ((Number(stepMs) || 1000) / 1000) * 0.7));

/** prefers-reduced-motion, following the OS setting while the page is open. */
export function usePrefersReducedMotion() {
  const query = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null);
  const [reduce, setReduce] = useState(() => !!query()?.matches);
  useEffect(() => {
    const q = query();
    if (!q || typeof q.addEventListener !== "function") return undefined;
    const on = () => setReduce(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduce;
}

/**
 * Which arrow to start animating from, or null for "animate nothing" (pure, unit tested).
 * prev / next: { step, sig, count, runKey, replay, tone } (prev is null on first paint).
 * - first paint, or the walkthrough off (step < 0): nothing
 * - Replay pressed, or a new run (runKey changed): from the first arrow
 * - the same arrows:
 *     step moved forward (Simulate, Next): only the new arrows
 *     Simulate again from the last arrow (step back to 0): from the first arrow
 *     the run turned into a refusal (a human said no): the current arrow again, now red
 *     otherwise (Prev, a re-render): nothing
 * - the run grew (a retry appended its arrows): only the new arrows
 * - anything else (the trail was replaced): from the first arrow
 */
export function animateFrom(prev, next) {
  if (!prev || next.step < 0) return null;
  if (next.replay !== prev.replay || next.runKey !== prev.runKey) return 0;
  if (next.sig === prev.sig) {
    if (next.step > prev.step) return prev.step + 1;
    if (next.step === 0 && prev.step > 0 && prev.step === next.count - 1) return 0;
    if (next.step === prev.step && next.tone === "deny" && prev.tone !== "deny") return next.step;
    return null;
  }
  if (prev.step >= 0 && prev.sig && next.sig.startsWith(prev.sig) && next.step > prev.step) return prev.step + 1;
  return 0;
}

export default function ArrowAnimation({ steps, step, tone = "", colorFor, stepMs, replaySignal = 0, runKey = 0, cancelKey = 0, hidePacket = false, edgeSelector, boxSelector, playing = true }) {
  const reduce = usePrefersReducedMotion();
  const packet = useRef(null);
  const player = useRef(null);
  const selectors = useRef(null);
  selectors.current = { edgeSelector, boxSelector };
  const colorRef = useRef(null);
  colorRef.current = colorFor || null;
  if (!player.current) {
    player.current = createArrowPlayer({
      getRoot: () => packet.current?.closest(".react-flow") || null,
      getPacket: () => packet.current,
      animate,
      edgeSelector: (i) => selectors.current.edgeSelector?.(i),
      boxSelector: (id) => selectors.current.boxSelector?.(id),
    });
  }
  const last = useRef(null);
  // Read latest playback state inside the timer through createArrowPlayer's pause flag, not from the render that scheduled it.
  useEffect(() => {
    if (playing) player.current.resume();
    else player.current.pause();
  }, [playing]);

  useEffect(() => { player.current.setHidePacket(hidePacket); }, [hidePacket]);
  useEffect(() => { if (cancelKey) player.current.cancel(); }, [cancelKey]); // Reset positions
  useEffect(() => { if (reduce) player.current.cancel(); }, [reduce]);
  useEffect(() => () => player.current.cancel(), []);

  useEffect(() => {
    const next = { step, sig: sigOf(steps), count: walkedOf(steps).length, runKey, replay: replaySignal, tone };
    const prev = last.current;
    last.current = next;
    if (step < 0 || (prev && next.sig === prev.sig && step < prev.step)) player.current.cancel(); // Stop, Reset, Prev: nothing keeps moving
    const from = animateFrom(prev, next);
    if (reduce || from === null || from > step) return;
    player.current.play({
      from, to: step, steps,
      // A view that colours each step itself (Flow: the sender's lane, deny or warn) passes colorFor(i); otherwise the newest arrow carries
      // the run's verdict colour and the arrows before it are the way in. The packet takes the same colour as the arrow it rides.
      colorFor: (i) => (colorRef.current ? colorRef.current(i) : i === step ? TONE[tone] || INFO : "var(--flow-beam-seen)"),
      dur: travelSeconds(stepMs),
    });
  }, [step, steps, tone, stepMs, replaySignal, runKey, reduce]);

  // The packet layer sits above the boxes, so the player hides the packet while a box is expanded (hidePacket).
  return (
    <ViewportPortal>
      {!reduce && <div ref={packet} className="flow-packet" aria-hidden="true" />}
    </ViewportPortal>
  );
}
