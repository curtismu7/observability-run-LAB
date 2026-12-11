import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMediaQuery } from "./FlowControls";

export const consoleWidthsKey = (labId) => `agentRun.console-widths:${labId}`;
const MIN_CHAT = 240;
// The unsaved row is 2 : 3 : 2 (Chat : Agent activity : Token chain, owner reference 2026-12-10). Chat starts no
// narrower than this so its type box, Step and Send stay usable; a visitor can still drag it down to MIN_CHAT.
const DEFAULT_SHARE = 60;
const DEFAULT_CHAT = "minmax(300px, 0.8fr)";
const MIN_EVIDENCE = 220;
const PROMPT_WIDTH = 260;
const SEPARATORS = 36;
const MIN_ROW = PROMPT_WIDTH + SEPARATORS + MIN_CHAT + MIN_EVIDENCE * 2;

function readWidths(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    const chat = Number.isFinite(raw?.chat) && raw.chat >= MIN_CHAT ? raw.chat : null;
    // Migrate a valid two-column choice from the earlier independent resizers; otherwise use A2A's equal split.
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
  // The geometry starts at its narrowest track even before a browser can measure the grid.
  const [total, setTotal] = useState(976);
  const grid = useRef(null);
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return undefined;
    // Grid tracks live inside the border, not in the border-box rectangle.
    const measure = () => setTotal(element.clientWidth || element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver !== "function") { window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const update = useCallback((name, value) => {
    setWidths((old) => {
      const next = { ...old, [name]: value };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* lasts for this page */ }
      return next;
    });
  }, [key]);
  // Fractional tracks are useful at desktop widths; compact rows need their real minimums instead.
  // The stacking query alone disables resizing: a compact row still has two visible, working splitters.
  const stacked = useMediaQuery("(max-width: 1100px)");
  // Match the viewport stack boundary: a narrower grid still owns its seven tracks
  // until that query stacks them. Otherwise 1101–1165px gets the fixed fallback
  // columns without desktop placement, putting evidence on splitter tracks.
  const wide = total >= MIN_ROW && !stacked;
  const narrow = stacked;
  const residual = total - PROMPT_WIDTH - SEPARATORS;
  const maxChat = Math.max(MIN_CHAT, residual - MIN_EVIDENCE * 2);
  const chat = widths.chat == null ? null : Math.max(MIN_CHAT, Math.min(maxChat, Math.round(widths.chat)));
  const evidence = Math.max(MIN_EVIDENCE * 2, residual - (chat ?? 0));
  const min = Math.max(25, Math.ceil((MIN_EVIDENCE / evidence) * 100));
  const max = Math.min(75, 100 - min);
  const share = Math.min(max, Math.max(min, widths.share));
  const split = (next) => update("share", Math.min(max, Math.max(min, Math.round(next))));
  const renderedChat = () => {
    if (chat != null) return chat;
    const measured = grid.current ? Number.parseFloat(getComputedStyle(grid.current).gridTemplateColumns.split(" ")[2]) : NaN;
    return Math.max(MIN_CHAT, Math.min(maxChat, Math.round(measured || MIN_CHAT)));
  };
  const splitter = {
    className: "console-resize console-evidence-splitter", role: "separator", tabIndex: narrow ? -1 : 0,
    "aria-label": "Resize Agent activity and Token chain", "aria-orientation": "vertical",
    "aria-valuemin": min, "aria-valuemax": max, "aria-valuenow": share,
    "aria-valuetext": `${share}% Agent activity, ${100 - share}% Token chain`,
    title: "Drag or use arrow keys to resize Agent activity and Token chain",
    "aria-disabled": traceCollapsed || tokensCollapsed ? "true" : undefined,
    onKeyDown: (event) => {
      if (narrow || traceCollapsed || tokensCollapsed) return;
      const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? share + 5
        : event.key === "ArrowLeft" || event.key === "ArrowDown" ? share - 5
          : event.key === "Home" ? min : event.key === "End" ? max : null;
      if (next == null) return;
      event.preventDefault(); split(next);
    },
    onDoubleClick: () => { if (!narrow && !traceCollapsed && !tokensCollapsed) split(DEFAULT_SHARE); },
    onPointerDown: (event) => {
      if (narrow || event.button !== 0 || event.ctrlKey || traceCollapsed || tokensCollapsed) return;
      event.preventDefault();
      const handle = event.currentTarget;
      handle.setPointerCapture?.(event.pointerId);
      const startX = event.clientX;
      // Like A2A, measure the rendered evidence tracks, not the viewport or assumed panel widths.
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
      const trace = Number.parseFloat(columns[4]) || 1;
      const tokens = Number.parseFloat(columns[6]) || 1;
      const evidenceWidth = Math.max(1, trace + tokens);
      const startShare = (trace / evidenceWidth) * 100;
      const move = (e) => {
        const next = ((trace + e.clientX - startX) / evidenceWidth) * 100;
        setWidths((old) => {
          // Pointer geometry can need a fractional percentage to follow actual track widths.
          const share = Math.min(max, Math.max(min, Math.round(next * 100) / 100));
          try { localStorage.setItem(key, JSON.stringify({ ...old, share })); } catch { /* page only */ }
          return { ...old, share };
        });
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
      event.preventDefault(); update("chat", Math.max(MIN_CHAT, Math.min(maxChat, next)));
    },
    onDoubleClick: () => { if (!narrow) update("chat", null); },
    onPointerDown: (event) => {
      if (narrow || event.button !== 0 || event.ctrlKey) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      stopDrag.current();
      // An elastic Chat track need not equal its maximum. Start from what the user sees.
      const columns = getComputedStyle(grid.current).gridTemplateColumns.split(" ");
      const startX = event.clientX, startWidth = chat ?? (Number.parseFloat(columns[2]) || maxChat);
      const move = (e) => update("chat", Math.max(MIN_CHAT, Math.min(maxChat, startWidth + e.clientX - startX)));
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
  const template = `260px 12px ${chatTrack} 12px ${traceTrack} 12px ${tokenTrack}`;
  return { grid, handles, template, wide };
}

// A wide window that is short (a laptop): the Console trims its unsized evidence and working row so the prompt box and Send stay on the
// first screen (owner 2026-12-09). Saved sizes and the agreed 160/200px diagram defaults still win.
export const useShortScreen = () => useMediaQuery("(min-width: 1101px) and (max-height: 900px)");
export function useEvidenceHeight(labId, panel, collapsed) {
  const key = `agentRun.console-height:${labId}:${panel}`;
  const stacked = useMediaQuery("(max-width: 1100px)");
  const short = useShortScreen();
  // The resize handle owns the documented default; CSS stretches both evidence
  // panels together to fill the workspace without changing this baseline.
  const initialHeight = stacked ? 600 : (short ? 300 : 560);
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
