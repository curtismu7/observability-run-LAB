import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMediaQuery } from "./FlowControls";

export const consoleWidthsKey = (labId) => `agentRun.console-widths:${labId}`;
const MIN_CHAT = 240;
// The unsaved row is 2 : 3 : 2 (Chat : Agent activity : Token chain, owner reference 2026-12-10). Chat starts no
// narrower than this so its type box, Step and Send stay usable; a visitor can still drag it down to MIN_CHAT.
const DEFAULT_SHARE = 60;
const INITIAL_CHAT = 300;
const DEFAULT_CHAT = `minmax(${INITIAL_CHAT}px, 0.8fr)`;
const MIN_EVIDENCE = 220;
const PROMPT_WIDTH = 260;
const SEPARATORS = 36;
const MIN_ROW = PROMPT_WIDTH + SEPARATORS + MIN_CHAT + MIN_EVIDENCE * 2;

// Solve minmax(min, fr) tracks the way CSS does: freeze a track whose
// fraction cannot meet its minimum, then distribute the remaining space.
function fractionalTracks(tracks, total, flex) {
  const fraction = total / flex;
  const constrained = tracks.find((track) => track.min > track.fr * fraction);
  if (!constrained) return Object.fromEntries(tracks.map((track) => [track.name, track.fr * fraction]));
  return {
    ...fractionalTracks(tracks.filter((track) => track.name !== constrained.name), total - constrained.min, flex - constrained.fr),
    [constrained.name]: constrained.min,
  };
}

function readWidths(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    const chat = Number.isFinite(raw?.chat) && raw.chat >= MIN_CHAT ? raw.chat : null;
    // Migrate a valid two-column choice from the earlier independent resizers; otherwise use the reference's 60 / 40 evidence split.
    const legacyShare = Number.isFinite(raw?.trace) && raw.trace >= MIN_EVIDENCE && Number.isFinite(raw?.tokens) && raw.tokens >= MIN_EVIDENCE
      ? Math.round((raw.trace / (raw.trace + raw.tokens)) * 100) : DEFAULT_SHARE;
    const share = Number.isFinite(raw?.share) && raw.share >= 25 && raw.share <= 75 ? raw.share : legacyShare;
    return { chat, share };
  } catch { return { chat: null, share: DEFAULT_SHARE }; }
}

function bounds(total, share) {
  const evidence = Math.max(MIN_EVIDENCE * 2, total - PROMPT_WIDTH - SEPARATORS - MIN_CHAT);
  const min = Math.max(25, Math.ceil((MIN_EVIDENCE / evidence) * 100));
  const max = Math.min(75, 100 - min);
  return { evidence, min, max, share: Math.min(max, Math.max(min, share)) };
}

export default function useConsoleWidths(labId, { traceCollapsed = false, tokensCollapsed = false } = {}) {
  const key = consoleWidthsKey(labId);
  const [widths, setWidths] = useState(() => readWidths(key));
  const current = useRef(widths);
  current.current = widths;
  // Start conservatively until the browser measures the content box.
  const [total, setTotal] = useState(976);
  const grid = useRef(null);
  const stopDrag = useRef(() => {});
  // Native order is pointer-down, pointer-up, click, then dblclick. Suppress the
  // actual second press, before its capture/drag listener is installed. Ordinary
  // synthetic events (detail 0) and right/Ctrl-modified presses keep their path.
  const resetPointer = (event) => event.detail >= 2 && event.button === 0 && !event.ctrlKey;
  useEffect(() => () => stopDrag.current(), []);
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return undefined;
    // Grid tracks live inside the border, not in the border-box rectangle.
    // CSS tracks use the padding box: clientWidth excludes only the symmetric border.
    // The rect alone would charge those two pixels to the evidence tracks at 1024px.
    const measure = () => {
      const border = element.clientWidth ? (element.getBoundingClientRect().width - element.clientWidth) / 2 : 0;
      setTotal(element.getBoundingClientRect().width - border * 2);
    };
    measure();
    if (typeof ResizeObserver !== "function") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const update = useCallback((name, value) => {
    const next = { ...current.current, [name]: value };
    current.current = next;
    setWidths(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* lasts for this page */ }
  }, [key]);
  // Fractional tracks are useful at desktop widths; compact rows need their real minimums instead.
  // The stacking query alone disables resizing: a compact row still has two visible, working splitters.
  const stacked = useMediaQuery("(max-width: 900px)");
  // Match the viewport stack boundary: a narrower grid still owns its working tracks
  // until that query stacks them. Otherwise 901–1023px gets the fixed fallback
  // columns without desktop placement, putting evidence on splitter tracks.
  // The unsaved reference layout is six tracks: four panels and two splitters (no reserved gap).
  // A saved exact Chat width keeps the established seven-track layout and its evidence bounds.
  const gap = widths.chat == null ? 0 : 12;
  // The unsaved six tracks have one fewer separator but a 300px initial Chat.
  // Keep saved 240px rows at MIN_ROW; do not clip Token chain below 1024px.
  const wide = total >= (widths.chat == null ? PROMPT_WIDTH + 24 + INITIAL_CHAT + MIN_EVIDENCE * 2 : MIN_ROW) && !stacked;
  const narrow = !wide;
  const residual = total - PROMPT_WIDTH - 24 - gap;
  // An unsaved position can be dragged into a saved one, inserting the third 12px track.
  const savedMaxChat = Math.max(MIN_CHAT, total - PROMPT_WIDTH - SEPARATORS - MIN_EVIDENCE * 2);
  const maxChat = widths.chat == null ? Math.max(INITIAL_CHAT, total - PROMPT_WIDTH - 24 - MIN_EVIDENCE * 2) : savedMaxChat;
  // An unsaved six-track row keeps its rendered track even when inserting the
  // saved layout's third separator would reduce that track. Directional actions
  // use savedMaxChat and stop rather than move opposite to the request.
  const chat = widths.chat == null ? null : Math.max(MIN_CHAT, Math.min(savedMaxChat, Math.round(widths.chat)));
  const evidenceSpace = residual - (chat ?? fractionalTracks([
    { name: "chat", min: INITIAL_CHAT, fr: .8 },
    { name: "activity", min: MIN_EVIDENCE, fr: 1.2 },
    { name: "tokens", min: MIN_EVIDENCE, fr: .8 },
  ], residual, 2.8).chat);
  // An exact saved Chat changes the reserved third track: solve the evidence
  // region in both cases so a constrained key step cannot snap back.
  const layoutFor = (nextShare) => fractionalTracks([
    ...(widths.chat == null ? [{ name: "chat", min: INITIAL_CHAT, fr: .8 }] : []),
    { name: "activity", min: MIN_EVIDENCE, fr: nextShare / 50 },
    { name: "tokens", min: MIN_EVIDENCE, fr: (100 - nextShare) / 50 },
  ], widths.chat == null ? residual : evidenceSpace, widths.chat == null ? 2.8 : 2);
  const defaultLayout = layoutFor(DEFAULT_SHARE);
  const physicalShareForDefault = (defaultLayout.activity / (defaultLayout.activity + defaultLayout.tokens)) * 100;
  const min = Math.max(25, (MIN_EVIDENCE / evidenceSpace) * 100);
  // A saved Chat leaves both evidence tracks flexible. When unsaved Chat holds
  // its 300px track, that releaseable space can still take Activity to 9 / 11.
  // The default Token floor may clip the current position, but not that maximum.
  const max = Math.min(75, Math.max(min, 100 - min));
  // Below the unsaved desktop boundary, neither splitter has a horizontal track to move.
  // An ordinary right arrow at a floor-clamped maximum can store its nearest
  // representable preference, allowing a following left arrow to move. Home/End
  // and pointer bounds retain the unrounded physical percentage.
  const keyboardMax = Math.min(75, Math.max(min, Math.ceil(max * 100) / 100));
  // Preserve the default flex preference: the solver can narrow its physical
  // ratio when Chat reaches its floor, without rewriting the preferred 60:40.
  const share = Math.max(0, Math.min(100, widths.share));
  const layout = layoutFor(share);
  const physicalShare = (layout.activity / (layout.activity + layout.tokens)) * 100;
  // Only a real track floor retains the full ratio; near-floor fractional
  // arithmetic and ordinary values use the two-decimal accessible preference.
  const boundaryShare = physicalShareForDefault < DEFAULT_SHARE || widths.chat != null;
  const actualShare = widths.share < min || widths.share > max ? physicalShare : widths.share === min || widths.share === max ? widths.share
    : boundaryShare && physicalShare <= min + 1e-10 ? min
        : boundaryShare && physicalShare >= max - 1e-10 ? max
          : Math.abs(widths.share - min) <= 0.01 ? min
            : Math.abs(widths.share - max) <= 0.01 ? max
              : Math.round(widths.share * 100) / 100;
  const defaultChat = layout.chat ?? 0;
  const split = (next, boundary = false, rightMax = max) => {
    // Round once after clamping: a physical maximum can be a repeating fraction.
    const rounded = Math.round(next * 100) / 100;
    const bounded = Math.min(rightMax, Math.max(min, rounded));
    update("share", boundary ? next : Math.round(bounded * 100) / 100);
  };
  const renderedChat = () => {
    // During layout the grid ref has not received its first measurement; do not
    // replace the solved fallback with the initializer's nominal 1180px row.
    const measured = chat == null && grid.current?.clientWidth === total
      ? Number.parseFloat(getComputedStyle(grid.current).gridTemplateColumns.split(" ")[2]) : NaN;
    return Math.max(MIN_CHAT, Math.min(maxChat, chat ?? Math.round(measured || defaultChat)));
  };
  const splitter = {
    className: "console-resize console-evidence-splitter", role: "separator", tabIndex: narrow ? -1 : 0,
    "aria-label": "Resize Agent activity and Token chain", "aria-orientation": "vertical",
    "aria-valuemin": min, "aria-valuemax": max, "aria-valuenow": actualShare,
    "aria-valuetext": `${actualShare}% Agent activity, ${100 - actualShare}% Token chain`,
    title: "Drag or use arrow keys to resize Agent activity and Token chain",
    "aria-disabled": traceCollapsed || tokensCollapsed ? "true" : undefined,
    onKeyDown: (event) => {
      if (narrow || traceCollapsed || tokensCollapsed) return;
      // An unrepresentable upper preference starts its first left step at the
      // physical maximum; the rounded saved value itself is already correct.
      const from = Math.abs(physicalShare - max) < 1e-8 && widths.share > max ? max : current.current.share;
      const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? from + 5
        : event.key === "ArrowLeft" || event.key === "ArrowDown" ? from - 5
          : event.key === "Home" ? min : event.key === "End" ? max : null;
      if (next == null) return;
      event.preventDefault();
      const right = event.key === "ArrowRight" || event.key === "ArrowUp";
      // A step that would cross either physical bound stops at that exact bound.
      // Never swallow a directional step merely because five points overshoots.
      const rightMax = right ? keyboardMax : max;
      const target = next < min ? min : next > rightMax ? rightMax : next;
      // A physical boundary is stored exactly. An ordinary interior step keeps
      // its two-decimal preference instead of accumulating solver precision.
      split(target, target !== next, rightMax);
    },
    onDoubleClick: () => {
      if (!narrow && !traceCollapsed && !tokensCollapsed) split(DEFAULT_SHARE);
    },
    onPointerDown: (event) => {
      // Resetting moves this handle. Its second click must not start a drag at the new coordinates.
      if (resetPointer(event) || narrow || event.button !== 0 || event.ctrlKey || traceCollapsed || tokensCollapsed) return;
      event.preventDefault();
      const handle = event.currentTarget;
      handle.setPointerCapture?.(event.pointerId);
      const startX = event.clientX;
      // Like A2A, measure the rendered evidence tracks, not the viewport or assumed panel widths.
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
      const trace = Number.parseFloat(columns[widths.chat == null ? 3 : 4]) || 1;
      const tokens = Number.parseFloat(columns[widths.chat == null ? 5 : 6]) || 1;
      const evidenceWidth = Math.max(1, trace + tokens);
      const move = (e) => {
        const next = ((trace + e.clientX - startX) / evidenceWidth) * 100;
        // Two-decimal drag preferences snap to the nearest honest physical bound.
        const physicalMin = Math.max(25, Math.min(75, Math.max(min, 100 - max)));
        const share = Math.min(100 - physicalMin, Math.max(physicalMin, Math.round(next * 100) / 100));
        const updated = { ...current.current, share };
        current.current = updated;
        setWidths(updated);
        try { localStorage.setItem(key, JSON.stringify(updated)); } catch { /* page only */ }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        stopDrag.current = () => {};
      };
      stopDrag.current = up;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
  };
  const chatResize = {
    className: "console-resize console-chat-splitter", role: "separator", tabIndex: narrow ? -1 : 0,
    "aria-label": "Resize Chat and Agent activity", "aria-orientation": "vertical",
    "aria-valuemin": MIN_CHAT, "aria-valuemax": maxChat, "aria-valuenow": renderedChat(),
    "aria-valuetext": `${renderedChat()} pixel Chat width; Agent activity and Token chain share the remaining space`,
    title: "Drag or use arrow keys to resize Chat and Agent activity",
    onKeyDown: (event) => {
      if (narrow) return;
      const value = renderedChat();
      const next = event.key === "ArrowLeft" ? value - (event.shiftKey ? 96 : 24)
        : event.key === "ArrowRight" ? value + (event.shiftKey ? 96 : 24)
          : event.key === "Home" ? MIN_CHAT : event.key === "End" ? maxChat : null;
      if (next == null) return;
      event.preventDefault();
      const rightward = next > value;
      const target = Math.max(MIN_CHAT, Math.min(savedMaxChat, next));
      // Saving an unsaved row inserts a third 12px track. If the resulting cap
      // is below the current six-track Chat, do not shrink on a rightward key.
      if (rightward && target < value) return;
      if (target !== value || widths.chat != null) update("chat", target);
    },
    onDoubleClick: () => {
      if (narrow) return;
      // The Chat default is the whole reference proportion, not just its track.
      const updated = { ...current.current, chat: null, share: DEFAULT_SHARE };
      current.current = updated;
      setWidths(updated);
      try { localStorage.setItem(key, JSON.stringify(updated)); } catch { /* lasts for this page */ }
    },
    onPointerDown: (event) => {
      if (resetPointer(event) || narrow || event.button !== 0 || event.ctrlKey) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      stopDrag.current();
      // A measuring failure uses the same ratio as the accessible width, never the old 240px floor.
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
      const startX = event.clientX, startWidth = chat ?? (Number.parseFloat(columns[2]) || renderedChat());
      // Saving an unsaved position introduces the established third separator immediately.
      // One 12px allowance is enough: maxChat already excludes that new track after saving.
      const move = (e) => {
        const delta = e.clientX - startX;
        const target = Math.max(MIN_CHAT, Math.min(savedMaxChat, startWidth + delta));
        if (delta > 0 && target < startWidth) return;
        update("chat", target);
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        stopDrag.current = () => {};
      };
      stopDrag.current = up;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
  };
  const handles = { chat: chatResize, evidence: splitter };
  // Flexible factors: at the default share the evidence tracks are 1.2fr and 0.8fr against Chat's 0.8fr.
  // The fr unit is required: Chrome rejects a unitless minmax() maximum.
  const traceTrack = traceCollapsed ? "48px" : tokensCollapsed ? "minmax(220px, 1fr)" : `minmax(220px, ${share / 50}fr)`;
  const tokenTrack = tokensCollapsed ? "48px" : traceCollapsed ? "minmax(220px, 1fr)" : `minmax(220px, ${(100 - share) / 50}fr)`;
  // A width the visitor set is an exact track: both evidence panels keep the remaining space.
  const chatTrack = chat == null ? DEFAULT_CHAT : `${chat}px`;
  const template = `260px 12px ${chatTrack}${gap ? " 12px" : ""} ${traceTrack} 12px ${tokenTrack}`;
  return { grid, handles, template, wide, evidenceColumn: gap ? 5 : 4 };
}

// A wide window that is short (a laptop): the Console trims its unsized evidence and working row so the prompt box and Send stay on the
// first screen (owner 2026-12-09). Saved sizes and the agreed 160/200px diagram defaults still win.
export const useShortScreen = () => useMediaQuery("(min-width: 1101px) and (max-height: 900px)");
export function useEvidenceHeight(labId, panel, collapsed, fill = 0) {
  const key = `agentRun.console-height:${labId}:${panel}`;
  const stacked = useMediaQuery("(max-width: 900px)");
  const short = useShortScreen();
  // The diagram/evidence defaults retain their established 1100px threshold; only
  // the four-column working-row stacking boundary moved to 900px. The resize
  // handle owns the documented baseline; CSS stretches evidence to fill only
  // the actual workspace.
  const compactDefaults = useMediaQuery("(max-width: 1100px)");
  const initialHeight = stacked || compactDefaults ? 600 : Math.min(900, Math.max(short ? 300 : 560, fill));
  const [saved, setSaved] = useState(() => {
    try { const value = Number(localStorage.getItem(key)); return value >= 200 && value <= 900 ? value : null; } catch { return null; }
  });
  const height = saved ?? initialHeight;
  // Resize controls report and increment the agreed baseline. The CSS-only workspace
  // fill can be taller, but must not turn the next ArrowDown into a larger jump.
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  const resize = useCallback((next) => {
    const value = Math.max(200, Math.min(900, Math.round(next)));
    setSaved(value);
    try { localStorage.setItem(key, String(value)); } catch { /* page only */ }
  }, [key]);
  const reset = () => { setSaved(null); try { localStorage.removeItem(key); } catch { /* page only */ } };
  const handle = {
    className: "console-height-resize", role: "separator", tabIndex: collapsed ? -1 : 0,
    "aria-label": `Resize ${panel} height`, "aria-orientation": "horizontal", "aria-disabled": collapsed ? "true" : undefined,
    "aria-valuemin": 200, "aria-valuemax": 900, "aria-valuenow": height, "aria-valuetext": `${height} pixel ${panel} height`,
    title: `Drag or use arrow keys to resize ${panel}`, onDoubleClick: () => { if (!collapsed) reset(); },
    onKeyDown: (event) => {
      if (collapsed) return;
      const next = event.key === "ArrowUp" ? height - (event.shiftKey ? 80 : 40)
        : event.key === "ArrowDown" ? height + (event.shiftKey ? 80 : 40)
          : event.key === "Home" ? 200 : event.key === "End" ? 900 : null;
      if (next == null) return;
      event.preventDefault(); resize(next);
    },
    onPointerDown: (event) => {
      if (collapsed || event.button !== 0 || event.ctrlKey) return;
      event.preventDefault();

      stopDrag.current();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const startY = event.clientY, startHeight = height;
      const move = (e) => resize(startHeight + e.clientY - startY);
      const up = () => {
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); stopDrag.current = () => {};
      };
      stopDrag.current = up;
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    },
  };
  return { height, handle };
}

export function useDiagramHeight(labId, { fitContent = false, resizeOnReset = false } = {}) {
  const phone = useMediaQuery("(max-width: 600px)");
  const key = `agentRun.console-diagram-height:${labId}`;
  const minimum = 160;
  const initial = phone ? 200 : 160;
  const [saved, setHeight] = useState(() => {
    try { const value = Number(localStorage.getItem(key)); return value >= minimum && value <= 720 ? value : null; } catch { return null; }
  });
  const [measured, setMeasured] = useState(initial);
  const onMeasure = useCallback((next) => {
    const value = Math.max(phone ? 200 : 160, Math.min(720, Math.round(next || (phone ? 200 : 160))));
    setMeasured((old) => old === value ? old : value);
  }, [phone]);
  const resizedInitial = useRef(initial);
  // A breakpoint change restores the unsaved responsive default in the same
  // render; it does not discard a visitor's deliberate saved override.
  const breakpointChanged = resizedInitial.current !== initial;
  if (breakpointChanged) resizedInitial.current = initial;
  const responsiveMeasured = breakpointChanged && saved == null ? initial : measured;
  const height = saved;
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  const resize = (next) => {
    const value = next == null ? null : Math.max(minimum, Math.min(720, Math.round(next)));
    setHeight(value);
    try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, String(value)); } catch { /* page only */ }
  };
  const currentHeight = height ?? (fitContent ? responsiveMeasured : initial);
  // A lab Reset removes the visitor override and restores the responsive initial size.
  useEffect(() => {
    if (!resizeOnReset) return undefined;
    const reset = () => { setMeasured(initial); resize(null); };
    window.addEventListener("lab:top-menu-reset-succeeded", reset);
    return () => window.removeEventListener("lab:top-menu-reset-succeeded", reset);
  }, [key, initial, resizeOnReset]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKeyDown = (event) => {
    if (event.key === "Enter" || event.key === "Delete") { event.preventDefault(); resize(null); return; }
    const steps = { ArrowUp: -40, ArrowDown: 40, Home: minimum, End: 720 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    resize(event.key === "ArrowUp" || event.key === "ArrowDown" ? currentHeight + steps[event.key] : steps[event.key]);
  };
  const onPointerDown = (event) => {
    if (event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    stopDrag.current();
    const startY = event.clientY, startHeight = currentHeight;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const move = (e) => resize(startHeight + e.clientY - startY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      stopDrag.current = () => {};
    };
    stopDrag.current = up;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return { height: currentHeight, onMeasure, onKeyDown, onPointerDown, onDoubleClick: () => resize(null) };
}

// The room between the top of the Console grid and the bottom of the page (44px: the padding below the grid).
export function useFillHeight(gridRef, active) {
  const [fill, setFill] = useState(0);
  useLayoutEffect(() => {
    if (!active) { setFill(0); return undefined; }
    const measure = () => {
      const element = gridRef.current;
      if (!element || !element.getBoundingClientRect().width) return; // not laid out yet
      setFill(Math.max(0, Math.floor(window.innerHeight - (element.getBoundingClientRect().top + window.scrollY) - 44)));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(document.body);
    return () => { window.removeEventListener("resize", measure); observer?.disconnect(); };
  }, [active, gridRef]);
  return fill;
}
