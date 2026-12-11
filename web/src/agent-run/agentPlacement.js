// Criterion 24 (final UI standard): the pure maths behind where the agent column sits. No React; DOM only where a function
// takes a document. Used by AgentRunLayout (the resize bar, the floating place, the drop slot) and AgentColumn (storage).
// Own helpers rather than shared/floating-dialog's: agent-run must not need a fifth vendored folder, and criterion 24's rules
// (header-only clamp, 120px grab margin, 6px lift) differ from FloatingDialog's defaults.

export const MIN_W = 320;          // the narrowest docked or floating agent
export const EVIDENCE_MIN = 380;   // the evidence keeps at least this much of the work area
export const MAX_W = 760;
export const WIDE = 900;           // float, own window and the resize bar exist from this width up
export const LIFT = 6;             // a header drag lifts the agent after this many pixels
export const GRAB = 120;           // this much of a floating agent's header stays on screen sideways
export const HEADER_H = 56;

export function widthLimits(workW) {
  const max = workW > 0 ? Math.max(MIN_W, Math.min(MAX_W, workW - EVIDENCE_MIN)) : MAX_W;
  return { min: MIN_W, max };
}
export const clampWidth = (w, workW) => { const { min, max } = widthLimits(workW); return Math.round(Math.min(max, Math.max(min, w))); };
// The default Agent : Evidence ratio is 1:2. Use the measured work area, not the viewport (a lab's own padding is not
// column space). Agent gets one third and the evidence takes the rest; the existing 320px minimum and 760px maximum may break that ratio.
export const defaultWidth = (workW, gap = 12) => Math.round(Math.min(widthLimits(workW).max, Math.max(MIN_W, (workW - gap) / 3)));

// "Remembered per lab": the lab's id is in every key, because every lab behind the lab-proxy shares one origin. The default is
// the path's first segment (the lab-proxy prefix, "/poppy-demo/"), so a lab's own client-side routes share one key.
export const labIdOf = (labId) => {
  if (labId) return labId;
  if (typeof window === "undefined") return "page";
  const first = window.location.pathname.split("/").filter(Boolean)[0];
  return first ? `/${first}/` : "/";
};
export const labKey = (name, labId) => `agent-run.${name}:${labIdOf(labId)}`;
export const widthKey = (labId) => labKey("width", labId);
export const floatKey = (labId) => labKey("float", labId);
export const stepsKey = (labId) => labKey("steps", labId);

// Storage blocked (a private window) falls back to the default with no error.
export function readJSON(key, ok, fallback) {
  try {
    const raw = globalThis.localStorage.getItem(key);
    if (raw == null) return fallback;
    const value = JSON.parse(raw);
    return ok(value) ? value : fallback;
  } catch { return fallback; }
}
export function writeJSON(key, value) {
  try {
    if (value == null) globalThis.localStorage.removeItem(key); else globalThis.localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage unavailable: the choice lasts for this page only */ }
}
export const isRect = (r) => Boolean(r) && ["x", "y", "w", "h"].every((k) => Number.isFinite(r[k]));

// The shell bar, the Story bar, the proof strip and the chapter rail count as the viewport's edges (§3.8): a bar in the top
// half moves the top edge down, one in the bottom half moves the bottom edge up. A lab can mark its own with data-viewport-edge.
const EDGE_BARS = ".shellwrap, .shell, .story-bar, .story-proof, .story-rail, [data-viewport-edge]";
export function viewportEdges(doc, vp) {
  let top = 0;
  let bottom = vp.h;
  for (const el of doc ? doc.querySelectorAll(EDGE_BARS) : []) {
    const r = el.getBoundingClientRect();
    if (!(r.height > 0)) continue;
    if (r.top < vp.h / 2) top = Math.max(top, r.bottom); else bottom = Math.min(bottom, r.top);
  }
  return { top, bottom };
}

// A floating agent: at least 320 by 320, never wider than the window; its header stays on screen, clear of the edge bars.
export function clampRect(r, vp, edges = { top: 0, bottom: vp.h }) {
  const w = Math.round(Math.min(Math.max(MIN_W, r.w), Math.max(MIN_W, vp.w - 16)));
  const room = Math.max(MIN_W, edges.bottom - edges.top - 16);
  const h = Math.round(Math.min(Math.max(MIN_W, r.h), room));
  const x = Math.round(Math.min(Math.max(GRAB - w, r.x), vp.w - GRAB));
  const y = Math.round(Math.min(Math.max(edges.top + 8, r.y), Math.max(edges.top + 8, edges.bottom - HEADER_H)));
  return { x, y, w, h };
}

// It first floats at the work area's far edge, at its docked size (the evidence then takes the width under it), over no flow
// node (criteria 8 and 24): `nodes` are the rects of the boxes on screen. If the far edge covers one, it tries the near edge,
// then lower down each edge, and takes the first place that covers none, else the one that covers the least.
const overlap = (r, n) => Math.max(0, Math.min(r.x + r.w, n.right) - Math.max(r.x, n.left)) * Math.max(0, Math.min(r.y + r.h, n.bottom) - Math.max(r.y, n.top));
export function firstFloatRect(work, col, vp, edges, nodes = []) {
  const w = col.width > 0 ? col.width : 460;
  const h = col.height > 0 ? col.height : Math.min(720, vp.h - 140);
  const top = Math.max(work.top, edges.top + 8);
  const left = Number.isFinite(work.left) ? work.left : 0;
  const low = Math.max(top, edges.bottom - h - 8);
  const places = [{ x: work.right - w, y: top }, { x: left, y: top }, { x: work.right - w, y: low }, { x: left, y: low }]
    .map((p) => clampRect({ ...p, w, h }, vp, edges));
  if (!nodes.length) return places[0];
  let best = places[0];
  let bestCover = Infinity;
  for (const r of places) {
    const cover = nodes.reduce((sum, n) => sum + overlap(r, n), 0);
    if (cover === 0) return r;
    if (cover < bestCover) { best = r; bestCover = cover; }
  }
  return best;
}

export const inRect = (p, r) => Boolean(r) && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
export const outside = (p, vp) => p.x <= 0 || p.y <= 0 || p.x >= vp.w - 1 || p.y >= vp.h - 1;
