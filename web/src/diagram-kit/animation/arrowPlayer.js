// The DOM side of the diagram animation, kept free of React so it can be tested against a plain DOM (React Flow draws no edges in jsdom).
// It borrows the kit's drawn arrows for a moment and always gives them back: every inline style it sets is removed when that arrow finishes,
// when a run is cancelled, or when a newer run starts. Nothing here decides WHICH arrows to animate; ArrowAnimation does (animateFrom).

const HIDE = "0 99999"; // a dash pattern that hides a path of any length
const ARROW_STYLES = ["animation", "strokeDasharray", "strokeDashoffset", "stroke", "markerEnd"];
const defaultFrame = () => new Promise((r) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => r()) : setTimeout(r, 16)));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** Give an arrow back to the kit: remove every inline style the player set. */
export function restoreArrow(path) {
  if (path) for (const k of ARROW_STYLES) path.style[k] = "";
}

/** Hide an arrow until its turn: no line, no head, and the kit's marching-dash animation paused (it animates stroke-dashoffset too). */
export function hideArrow(path) {
  path.style.animation = "none";
  path.style.markerEnd = "none";
  path.style.strokeDasharray = HIDE;
}

/**
 * @param getRoot   () => the diagram's `.react-flow` element (or null)
 * @param getPacket () => the packet element (or null)
 * @param animate   motion's animate(from, to, { duration, ease, onUpdate, onComplete }) -> { stop() }
 * @param nextFrame () => Promise resolved on the next frame (injectable for tests)
 * @param findTries how many frames to wait for an arrow the kit has not drawn yet (new edges reach the DOM a frame late)
 * @param edgeSelector (index) => selector for this arrow's React Flow path; defaults to the PR's e0/e1 ids
 * @param boxSelector (actor id) => selector for the destination box; defaults to the PR's pat-node ids
 */
export function createArrowPlayer({ getRoot, getPacket, animate, nextFrame = defaultFrame, findTries = 10, edgeSelector = (i) => `.react-flow__edge[data-id="e${i}"] path.react-flow__edge-path`, boxSelector = (id) => `[data-testid="pat-node-${id}"]` }) {
  let token = 0;
  let hidePacket = false;
  let controls = [];
  let borrowed = new Set();
  let paused = false;
  let resumeWaiters = [];
  let travelledAt = 0;

  const ready = async () => {
    if (!paused) return;
    await new Promise((resolve) => resumeWaiters.push(resolve));
  };
  const resume = () => {
    const wasPaused = paused;
    paused = false;
    for (const resolve of resumeWaiters) resolve();
    resumeWaiters = [];
    if (wasPaused) for (const control of controls) control.resume?.();
  };

  const edgeOf = (root, i) => root?.querySelector(edgeSelector(i)) || null;
  const showPacket = (on) => { const dot = getPacket(); if (dot) dot.style.opacity = on && !hidePacket ? "1" : "0"; };

  function cancel() {
    token++;
    resume();
    for (const c of controls) { try { c.stop(); } catch { /* already finished */ } }
    controls = [];
    for (const p of borrowed) restoreArrow(p);
    borrowed = new Set();
    travelledAt = 0;
    showPacket(false);
  }

  async function find(i, my) {
    for (let n = 0; n <= findTries; n++) {
      await ready();
      if (my !== token) return null;
      const path = edgeOf(getRoot(), i);
      if (path && typeof path.getTotalLength === "function") return path;
      await nextFrame();
    }
    return null;
  }

  function pulse(box) {
    // The browser's own animation with no fill: nothing is left on the element when it ends or is cancelled.
    if (!box || typeof box.animate !== "function") return;
    const a = box.animate([{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }], { duration: 420, easing: "ease-out" });
    controls.push({ stop: () => a.cancel() });
  }

  function drawOne(path, color, dur, my) {
    return new Promise((resolve) => {
      if (my !== token) { resolve(); return; }
      const dot = getPacket();
      path.style.stroke = color;
      if (dot) dot.style.setProperty("--pk", color);
      const c = animate(0, 1, {
        duration: dur, ease: "easeInOut",
        onTimeUpdate: (time) => {
          if (!paused) travelledAt = Date.now() - time * 1000;
        },
        onUpdate: (t) => {
          if (my !== token) return;
          const len = path.getTotalLength(); // re-read: a box dragged mid-draw changes the curve
          path.style.strokeDasharray = `${len}`;
          path.style.strokeDashoffset = `${len * (1 - t)}`;
          const p = path.getPointAtLength(len * t);
          if (dot) dot.style.transform = `translate(${p.x - 8}px, ${p.y - 8}px)`;
          showPacket(true);
        },
        onComplete: () => {
          restoreArrow(path);
          borrowed.delete(path);
          showPacket(false);
          resolve();
        },
      });
      controls.push(c);
    });
  }

  /**
   * Animate arrows from..to in order. steps[i] gives the target box (steps[i].to); colorFor(i) the colour. Resolves when done or cancelled.
   */
  async function play({ from, to, steps, colorFor, dur }) {
    cancel();
    const my = token;
    // Wait for the first arrow (a fresh run's edges reach the DOM a frame late), then hide every arrow of this run until its turn.
    if (!(await find(from, my))) { /* the first arrow never appeared: draw the rest */ }
    const root = getRoot();
    for (let i = from; i <= to; i++) {
      // Cancellation may land while `find` waited for a newly revealed edge.
      // Check before borrowing anything, or a reduced-motion frame can leave a hidden arrow behind.
      if (my !== token) return;
      const p = edgeOf(root, i);
      if (p && !steps[i]?.ghost) { hideArrow(p); borrowed.add(p); }
    }
    for (let i = from; i <= to; i++) {
      if (my !== token) return;
      const s = steps[i];
      if (!s || s.ghost) continue;
      const path = await find(i, my);
      if (!path) continue;
      if (!borrowed.has(path)) { hideArrow(path); borrowed.add(path); }
      await drawOne(path, colorFor(i), dur, my);
      if (my !== token) return;
      // Settle before the reveal tick, not behind it. Pause freezes the remainder and the motion control together.
      let left = dur * 1000 - (Date.now() - travelledAt);
      while (left > 0) {
        await ready();
        if (my !== token) return;
        const started = Date.now();
        await wait(left);
        if (my !== token) return;
        left -= Date.now() - started;
      }
      if (my !== token) return;
      pulse(getRoot()?.querySelector(boxSelector(s.to)));
    }
  }

  return {
    play,
    cancel,
    pause() { paused = true; for (const control of controls) control.pause?.(); },
    resume,
    setHidePacket(b) { hidePacket = !!b; if (hidePacket) showPacket(false); },
    get busy() { return borrowed.size > 0; },
  };
}
