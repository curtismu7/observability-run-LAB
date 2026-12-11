import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LIFT, MIN_W, clampRect, clampWidth, defaultWidth, firstFloatRect, floatKey, inRect, isRect, labIdOf, outside, readJSON, viewportEdges, widthKey, widthLimits, writeJSON } from "./agentPlacement";

// Criterion 24 (final UI standard): where the agent column sits. AgentRunLayout owns this hook and hands it to AgentColumn
// through context, so one React tree keeps one state wherever the column is drawn:
//   place   "dock" (always on load) | "float" (fixed over the page, moved by its header) | "window" (its own browser window;
//           AgentColumn portals into a host node that moves into that window's body)
//   width   the docked column's width from the resize bar, remembered per lab and re-clamped on every resize
// Story (the "story:view" event) and a take (the "agent-run:take" event, { detail: { on } }, which a lab's video/take.py
// dispatches when it starts and ends) dock the agent, close its window and use the default width while they run.
// Code here uses the page's own window; AgentColumn uses its element's ownerDocument, so it works in either document.

const TAB_ID = Math.random().toString(36).slice(2, 8); // one agent window per lab per tab
const BLOCKED = "The browser kept the agent's window closed. Allow pop-ups for this page to open the agent in its own window.";
const DRAG_BLOCKED = "The browser kept the agent's window closed. Allow pop-ups for this page, or use the pop-out button in the agent's header: browsers allow it more readily than a drag.";
const SAID = { float: "The agent is floating", window: "The agent is in its own window", dock: "The agent is back in the page" };
const SKIP_DRAG = "button, a, input, select, textarea, label, [role='switch'], .chip, [data-no-drag]";
const SHEETS = 'link[rel="stylesheet"], style';

const slug = (id) => String(id).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "lab";
const media = (view) => (view && typeof view.matchMedia === "function" ? view.matchMedia("(min-width: 900px)") : null);
const nameOf = (doc, el) => {
  const label = el.getAttribute("aria-label");
  if (label) return label;
  const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
  const text = ids.map((id) => doc.getElementById(id)?.textContent || "").join(" ").trim();
  return text || "a dialog";
};
// A true modal open in the page: aria-modal="true", or a <dialog> opened with showModal().
function modalIn(doc) {
  for (const el of doc.querySelectorAll('[aria-modal="true"], dialog[open]')) {
    if (el.closest("[hidden]")) continue;
    let modal = el.getAttribute("aria-modal") === "true";
    if (!modal) { try { modal = el.matches(":modal"); } catch { modal = false; } }
    if (modal) return `Finish "${nameOf(doc, el)}" in the page first.`;
  }
  return "";
}

export default function useAgentPlacement({ labId, workRef }) {
  const view = typeof window === "undefined" ? undefined : window;
  const doc = typeof document === "undefined" ? undefined : document;
  const colRef = useRef(null);   // AgentColumn's <section>
  const slotRef = useRef(null);  // the dashed drop slot
  const [place, setPlace] = useState("dock"); // never restored floating or windowed (criterion 24)
  const placeRef = useRef("dock");
  const [rect, setRect] = useState(null);
  const rectRef = useRef(readJSON(floatKey(labId), isRect, null)); // the last floating place, kept for the next float
  const [savedW, setSavedW] = useState(() => readJSON(widthKey(labId), Number.isFinite, null));
  const savedRef = useRef(savedW);
  savedRef.current = savedW;
  const [workW, setWorkW] = useState(0);
  const [wide, setWide] = useState(() => media(view)?.matches ?? true);
  const wideRef = useRef(wide);
  wideRef.current = wide;
  const [storyOn, setStoryOn] = useState(false);
  const [takeOn, setTakeOn] = useState(false);
  const story = storyOn || takeOn; // Story or a take: both hold the agent docked
  const storyRef = useRef(false);
  storyRef.current = story;
  const [dragging, setDragging] = useState(false);
  const [hot, setHot] = useState(false);
  const [edgeOn, setEdgeOn] = useState(false);
  const [note, setNote] = useState("");
  const [announce, setAnnounce] = useState("");
  const [focusReq, setFocusReq] = useState({ target: null, n: 0 });
  const [win, setWin] = useState(null);
  const winRef = useRef(null);
  const [modalReason, setModalReason] = useState("");

  const vp = () => ({ w: view?.innerWidth || 0, h: view?.innerHeight || 0 });
  // the flow's boxes on screen (Flow, Topology): the first float covers none of them (criteria 8 and 24)
  const flowNodes = () => [...(doc?.querySelectorAll(".react-flow__node") || [])].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  const edges = () => viewportEdges(doc, vp());
  const go = (next, focusTarget) => {
    placeRef.current = next;
    setPlace(next);
    setNote("");
    setAnnounce(SAID[next]);
    if (focusTarget) setFocusReq((r) => ({ target: focusTarget, n: r.n + 1 }));
  };

  // ---- the width of the docked column ----
  const measure = useCallback(() => {
    const el = workRef.current;
    if (!el) return setWorkW(0);
    // clientWidth includes the work area's own padding; CSS flex-basis percentages use its content box.
    const padding = view ? parseFloat(view.getComputedStyle(el).paddingLeft) + parseFloat(view.getComputedStyle(el).paddingRight) : 0;
    setWorkW(Math.max(0, el.clientWidth - (Number.isFinite(padding) ? padding : 0)));
  }, [workRef, view]);
  useLayoutEffect(() => { measure(); }, [measure]);
  const limits = widthLimits(workW);
  // A measured default fixes the old content-grown flex basis, which could make Agent wider than Evidence. An explicit
  // visitor width still wins. Small desktop widths retain the 320px minimum; narrow screens use natural stacked sizing.
  const effW = wide && place === "dock" && workW > 0 ? story ? defaultWidth(workW) : clampWidth(savedW ?? defaultWidth(workW), workW) : null;
  const measuredW = () => Math.round(colRef.current?.getBoundingClientRect?.().width || 0);
  // Before work-area measurement, or while the window takes the phone layout, the separator reads the column's drawn
  // width. Read after layout rather than during render (a phone resize otherwise reports the previous width).
  const [drawnW, setDrawnW] = useState(0);
  useLayoutEffect(() => {
    if (effW != null) return;
    const w = measuredW();
    if (w !== drawnW) setDrawnW(w);
  });
  const nowW = effW ?? Math.min(limits.max, Math.max(limits.min, drawnW || measuredW() || defaultWidth(view?.innerWidth || 0)));
  const setWidth = (w, save = true) => {
    const next = w == null ? null : clampWidth(w, workW);
    setSavedW(next);
    savedRef.current = next;
    if (save) writeJSON(widthKey(labId), next);
  };
  const sepKeyDown = (e) => {
    const step = e.shiftKey ? 96 : 24;
    if (e.key === "ArrowLeft") setWidth(nowW - step);
    else if (e.key === "ArrowRight") setWidth(nowW + step);
    else if (e.key === "Home") setWidth(limits.min);
    else if (e.key === "End") setWidth(limits.max);
    else if (e.key === "Enter") setWidth(null);
    else return;
    e.preventDefault();
  };
  const sepPointerDown = (e) => {
    if (e.button) return;
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = nowW;
    doc?.body.classList.add("agentcol-resizing");
    const move = (m) => setWidth(w0 + (m.clientX - x0), false);
    const up = () => {
      view.removeEventListener("pointermove", move); view.removeEventListener("pointerup", up); view.removeEventListener("pointercancel", up);
      doc?.body.classList.remove("agentcol-resizing");
      writeJSON(widthKey(labId), savedRef.current);
    };
    view.addEventListener("pointermove", move); view.addEventListener("pointerup", up); view.addEventListener("pointercancel", up);
  };
  const sepDoubleClick = () => setWidth(null);

  // ---- float ----
  const float = (r, focus = true) => {
    if (!wideRef.current || storyRef.current || placeRef.current !== "dock") return;
    const v = vp();
    const e = edges();
    const next = r ? clampRect(r, v, e)
      : rectRef.current ? clampRect(rectRef.current, v, e)
        : firstFloatRect(workRef.current?.getBoundingClientRect() || { right: v.w, top: 0 }, colRef.current?.getBoundingClientRect() || {}, v, e, flowNodes());
    rectRef.current = next;
    setRect(next);
    go("float", focus ? "putback" : null);
  };

  // ---- its own window ----
  const observers = useRef([]);
  const stopWatching = () => { observers.current.forEach((stop) => stop()); observers.current = []; };
  const closeWin = () => {
    const W = winRef.current;
    winRef.current = null;
    setWin(null);
    stopWatching();
    setModalReason("");
    if (W && !W.closed) { try { W.close(); } catch { /* already gone */ } }
  };
  const dock = (focus = true) => {
    if (placeRef.current === "dock") return;
    if (placeRef.current === "window") closeWin();
    go("dock", focus ? "float" : null);
  };
  // The window closed itself (the visitor closed it, or it reloaded): the column comes back docked, with the run and the card.
  const lost = (W) => {
    if (winRef.current !== W) return;
    winRef.current = null;
    setWin(null);
    stopWatching();
    setModalReason("");
    go("dock", "float");
  };
  const syncRoot = (d) => {
    const from = doc.documentElement;
    const to = d.documentElement;
    [...to.attributes].forEach((a) => { if (!from.hasAttribute(a.name)) to.removeAttribute(a.name); });
    [...from.attributes].forEach((a) => to.setAttribute(a.name, a.value));
  };
  const copySheets = (d) => {
    d.head.querySelectorAll("[data-agent-copy]").forEach((n) => n.remove());
    doc.querySelectorAll(SHEETS).forEach((n) => {
      const copy = d.importNode(n, true);
      if (copy.tagName === "LINK" && n.href) copy.setAttribute("href", n.href); // absolute, whatever the window's base URL
      copy.setAttribute("data-agent-copy", "");
      d.head.appendChild(copy);
    });
  };
  const prepare = (W) => {
    const d = W.document;
    d.head.replaceChildren(); // a window with this name may still hold an earlier copy
    d.body.replaceChildren();
    const meta = d.createElement("meta"); meta.setAttribute("name", "viewport"); meta.setAttribute("content", "width=device-width, initial-scale=1");
    d.head.appendChild(meta);
    copySheets(d);
    doc.querySelectorAll("body > svg").forEach((s) => { if (s.querySelector("symbol")) d.body.appendChild(d.importNode(s, true)); }); // the icon sprite
    syncRoot(d);
    d.body.className = `${doc.body.className} agentcol-window`.trim();
    const name = colRef.current?.querySelector(".agentcol__who b")?.textContent?.trim() || "Agent";
    d.title = `${name} · ${doc.title || "Agent run"}`;
    const Mut = view.MutationObserver;
    const rootObs = new Mut(() => syncRoot(d)); // theme and text size follow the page
    rootObs.observe(doc.documentElement, { attributes: true });
    const headObs = new Mut(() => copySheets(d)); // stylesheets that load after the window opened
    headObs.observe(doc.head, { childList: true, subtree: true, characterData: true });
    const check = () => setModalReason(modalIn(doc));
    const bodyObs = new Mut(check); // a true modal in the page (the mode modal, "Reset the lab?")
    bodyObs.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "hidden", "open"] });
    check();
    const gone = () => lost(W);
    W.addEventListener("pagehide", gone);
    const poll = view.setInterval(() => { if (W.closed) lost(W); }, 700); // a browser that sends no pagehide when a pop-up closes
    observers.current = [() => rootObs.disconnect(), () => headObs.disconnect(), () => bodyObs.disconnect(), () => W.removeEventListener("pagehide", gone), () => view.clearInterval(poll)];
  };
  const popOut = (at, fromDrag = false) => {
    if (!wideRef.current || storyRef.current) return false;
    if (winRef.current && !winRef.current.closed) { winRef.current.focus?.(); return true; }
    const b = colRef.current?.getBoundingClientRect?.() || {};
    const w = Math.round(Math.max(380, Math.min(560, b.width || 460)));
    const h = Math.round(Math.max(560, Math.min((view.screen?.availHeight || 900) - 80, b.height || 760)));
    const left = at ? Math.round(at.x - w / 2) : Math.round((view.screenX || 0) + (view.outerWidth || 0) - w - 24);
    const top = at ? Math.round(at.y - 24) : Math.round((view.screenY || 0) + 80);
    let W = null;
    try { W = view.open("", `agent-${slug(labIdOf(labId))}-${TAB_ID}`, `popup=yes,width=${w},height=${h},left=${left},top=${top}`); } catch { W = null; }
    if (!W || !W.document) { setNote(fromDrag ? DRAG_BLOCKED : BLOCKED); return false; }
    prepare(W);
    winRef.current = W;
    setWin(W);
    go("window", "away");
    return true;
  };

  // ---- drag by the header: from the dock it lifts after 6px; on the slot it docks; past the browser's edge it opens a window ----
  const headerDown = (e) => {
    if (e.button || !wideRef.current || storyRef.current || placeRef.current === "window") return;
    if (e.target?.closest?.(SKIP_DRAG)) return;
    const col = colRef.current;
    if (!col) return;
    const b = col.getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let ox = x0 - b.left;
    const oy = y0 - b.top;
    let moved = false;
    let out = false;
    let isHot = false;
    const move = (m) => {
      if (!moved) {
        if (Math.hypot(m.clientX - x0, m.clientY - y0) < LIFT) return;
        moved = true;
        if (placeRef.current === "dock") float({ x: b.left, y: b.top, w: Math.min(b.width || 460, 520), h: Math.min(b.height || 640, vp().h - 120) }, false);
        ox = Math.min(ox, (rectRef.current?.w || 460) - 40);
        setDragging(true);
        doc?.body.classList.add("agentcol-dragging"); // no text selection across the page while the agent is carried
        try { view.getSelection?.()?.removeAllRanges(); } catch { /* none */ }
      }
      const next = clampRect({ ...rectRef.current, x: m.clientX - ox, y: m.clientY - oy }, vp(), edges());
      rectRef.current = next;
      setRect(next);
      const p = { x: m.clientX, y: m.clientY };
      isHot = inRect(p, slotRef.current?.getBoundingClientRect?.());
      setHot(isHot);
      out = outside(p, vp());
      setEdgeOn(out);
    };
    const up = (u) => {
      view.removeEventListener("pointermove", move); view.removeEventListener("pointerup", up); view.removeEventListener("pointercancel", up);
      setDragging(false); setHot(false); setEdgeOn(false);
      doc?.body.classList.remove("agentcol-dragging");
      if (!moved) return;
      if (u.type === "pointerup" && out) { popOut({ x: u.screenX || u.clientX, y: u.screenY || u.clientY }, true); return; }
      if (isHot) dock(true); else writeJSON(floatKey(labId), rectRef.current);
    };
    view.addEventListener("pointermove", move); view.addEventListener("pointerup", up); view.addEventListener("pointercancel", up);
  };

  // ---- size a floating agent from its left, right and bottom edges and corners (pointer only) ----
  const edgeDown = (e, dir) => {
    if (e.button || placeRef.current !== "float" || !rectRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const r0 = { ...rectRef.current };
    const move = (m) => {
      const dx = m.clientX - x0;
      const dy = m.clientY - y0;
      const r = { ...r0 };
      if (dir.includes("e")) r.w = r0.w + dx;
      if (dir.includes("s")) r.h = r0.h + dy;
      if (dir.includes("w")) { r.w = Math.max(MIN_W, r0.w - dx); r.x = r0.x + r0.w - r.w; }
      const next = clampRect(r, vp(), edges());
      rectRef.current = next;
      setRect(next);
    };
    const up = () => {
      view.removeEventListener("pointermove", move); view.removeEventListener("pointerup", up); view.removeEventListener("pointercancel", up);
      writeJSON(floatKey(labId), rectRef.current);
    };
    view.addEventListener("pointermove", move); view.addEventListener("pointerup", up); view.addEventListener("pointercancel", up);
  };

  // Answer (criteria 20 and 24): a floating agent docks; a windowed one is raised (the column then focuses its card).
  const answer = () => {
    if (placeRef.current === "float") dock(false);
    else if (placeRef.current === "window") { try { winRef.current?.focus?.(); } catch { /* the browser may refuse: the side tab's "Held" is the fallback */ } }
  };

  // The page: re-clamp on every resize; narrow docks a floating agent (a window stays); Story docks; closing the page closes the window.
  const live = useRef({});
  live.current = { dock, closeWin, measure };
  useEffect(() => {
    if (!view) return undefined;
    const resize = () => {
      live.current.measure();
      if (placeRef.current === "float" && rectRef.current) { const next = clampRect(rectRef.current, vp(), edges()); rectRef.current = next; setRect(next); }
    };
    const mq = media(view);
    const change = (m) => { setWide(m.matches); wideRef.current = m.matches; if (!m.matches && placeRef.current === "float") live.current.dock(false); };
    const held = { story: false, take: false };
    const hold = (kind, set) => (event) => {
      held[kind] = Boolean(event.detail?.on);
      set(held[kind]);
      storyRef.current = held.story || held.take;
      if (held[kind] && placeRef.current !== "dock") live.current.dock(false);
    };
    const storyView = hold("story", setStoryOn);
    const takeView = hold("take", setTakeOn);
    const pageGone = () => { if (winRef.current && !winRef.current.closed) winRef.current.close(); };
    const ro = typeof view.ResizeObserver === "function" && workRef.current ? new view.ResizeObserver(() => live.current.measure()) : null;
    if (ro) ro.observe(workRef.current);
    view.addEventListener("resize", resize);
    mq?.addEventListener?.("change", change);
    view.addEventListener("story:view", storyView);
    view.addEventListener("agent-run:take", takeView);
    view.addEventListener("pagehide", pageGone);
    return () => {
      view.removeEventListener("resize", resize);
      mq?.removeEventListener?.("change", change);
      view.removeEventListener("story:view", storyView);
      view.removeEventListener("agent-run:take", takeView);
      view.removeEventListener("pagehide", pageGone);
      ro?.disconnect();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { live.current.closeWin(); }, []); // the layout leaves the page: its window goes with it
  // The pop-ups-blocked line stays until the visitor's next action (a press or a key anywhere in the page), not a timer.
  useEffect(() => {
    if (!note || !doc) return undefined;
    const clear = () => setNote("");
    doc.addEventListener("pointerdown", clear, true);
    doc.addEventListener("keydown", clear, true);
    return () => { doc.removeEventListener("pointerdown", clear, true); doc.removeEventListener("keydown", clear, true); };
  }, [note]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    place, rect, wide, story, dragging, hot, edgeOn, note, announce, focusReq, modalReason,
    windowDoc: place === "window" && win ? win.document : null,
    colRef, slotRef, effW, nowW, limits,
    float, dock, popOut, headerDown, edgeDown, answer, sepKeyDown, sepPointerDown, sepDoubleClick,
  };
}
