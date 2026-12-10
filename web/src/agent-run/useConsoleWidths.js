import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMediaQuery } from "./FlowControls";

export const consoleWidthsKey = (labId) => `agentRun.console-widths:${labId}`;
const MIN_CHAT = 240;
const MIN_EVIDENCE = 220;
const PROMPT_WIDTH = 260;
const SEPARATORS = 36;
const MIN_ROW = PROMPT_WIDTH + SEPARATORS + MIN_CHAT + MIN_EVIDENCE * 2;

// A valid localStorage value or a resize in this mount owns the height. Merely crossing a
// breakpoint must not capture the previous responsive default as a saved user preference.
function useResponsiveHeight(key, stacked, defaultHeight, minimum, maximum) {
  const read = () => {
    try { const value = Number(localStorage.getItem(key)); return value >= minimum && value <= maximum ? value : null; } catch { return null; }
  };
  const [saved] = useState(read);
  const [custom, setCustom] = useState(null);
  return {
    height: custom ?? saved ?? defaultHeight,
    resize: (value) => {
      const next = Math.max(minimum, Math.min(maximum, Math.round(value)));
      setCustom(next);
      try { localStorage.setItem(key, String(next)); } catch { /* page only */ }
    },
  };
}

function readWidths(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null");
    const chat = Number.isFinite(raw?.chat) && raw.chat >= MIN_CHAT ? raw.chat : null;
    // Migrate a valid two-column choice from the earlier independent resizers; otherwise use A2A's equal split.
    const legacyShare = Number.isFinite(raw?.trace) && raw.trace >= MIN_EVIDENCE && Number.isFinite(raw?.tokens) && raw.tokens >= MIN_EVIDENCE
      ? Math.round((raw.trace / (raw.trace + raw.tokens)) * 100) : 50;
    const share = Number.isFinite(raw?.share) && raw.share >= 25 && raw.share <= 75 ? raw.share : legacyShare;
    return { chat, share };
  } catch { return { chat: null, share: 50 }; }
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
  const [total, setTotal] = useState(1180);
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
    return Math.max(MIN_CHAT, Math.min(maxChat, Math.round(measured || residual * 0.6)));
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
    onDoubleClick: () => { if (!narrow && !traceCollapsed && !tokensCollapsed) split(50); },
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
  // Flexible evidence factors make the default 3fr:1fr:1fr exactly 60:20:20 of the
  // flexible width. The fr unit is required: Chrome rejects a unitless minmax() maximum.
  const traceTrack = traceCollapsed ? "48px" : tokensCollapsed ? "minmax(220px, 1fr)" : `minmax(220px, ${share / 50}fr)`;
  const tokenTrack = tokensCollapsed ? "48px" : traceCollapsed ? "minmax(220px, 1fr)" : `minmax(220px, ${(100 - share) / 50}fr)`;
  // An explicit width is an exact Chat track, not merely its minimum: Chat trades space with the two evidence panels.
  const chatTrack = chat == null ? "minmax(240px, 3fr)" : `${chat}px`;
  const template = `260px 12px ${chatTrack} 12px ${traceTrack} 12px ${tokenTrack}`;
  return { grid, handles, template, wide };
}

export function useEvidenceHeight(labId, panel, collapsed) {
  const key = `agentRun.console-height:${labId}:${panel}`;
  const stacked = useMediaQuery("(max-width: 1100px)");
  const initialHeight = stacked ? 600 : 560;
  const { height, resize } = useResponsiveHeight(key, stacked, initialHeight, 200, 900);
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  const handle = {
    className: "console-height-resize", role: "separator", tabIndex: collapsed ? -1 : 0,
    "aria-label": `Resize ${panel} height`, "aria-orientation": "horizontal", "aria-disabled": collapsed ? "true" : undefined,
    "aria-valuemin": 200, "aria-valuemax": 900, "aria-valuenow": height, "aria-valuetext": `${height} pixel ${panel} height`,
    title: `Drag or use arrow keys to resize ${panel}`, onDoubleClick: () => { if (!collapsed) resize(initialHeight); },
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

export function useDiagramHeight(labId) {
  const phone = useMediaQuery("(max-width: 1100px)");
  const key = `agentRun.console-diagram-height:${labId}`;
  const { height, resize } = useResponsiveHeight(key, phone, phone ? 200 : 160, 160, 720);
  const stopDrag = useRef(() => {});
  useEffect(() => () => stopDrag.current(), []);
  const onKeyDown = (event) => {
    const steps = { ArrowUp: -40, ArrowDown: 40, Home: 160, End: 720 };
    if (!(event.key in steps)) return;
    event.preventDefault();
    resize(event.key === "ArrowUp" || event.key === "ArrowDown" ? height + steps[event.key] : steps[event.key]);
  };
  const onPointerDown = (event) => {
    if (event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    stopDrag.current();
    const startY = event.clientY, startHeight = height;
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
  return { height, onKeyDown, onPointerDown, onDoubleClick: () => resize(phone ? 200 : 160) };
}
