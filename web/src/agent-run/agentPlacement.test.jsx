// Criterion 24 (final UI standard): the pure maths behind the agent column's width, floating place and storage.
import { afterEach, describe, expect, test } from "vitest";
import { MIN_W, clampRect, clampWidth, defaultWidth, firstFloatRect, inRect, labIdOf, labKey, outside, readJSON, viewportEdges, widthKey, widthLimits, writeJSON } from "./agentPlacement";

afterEach(() => { document.body.innerHTML = ""; localStorage.clear(); });

describe("width limits", () => {
  test("320px up to the work area minus 380px, at most 760px", () => {
    expect(widthLimits(1600)).toEqual({ min: 320, max: 760 });
    expect(widthLimits(1000)).toEqual({ min: 320, max: 620 });
    expect(widthLimits(900)).toEqual({ min: 320, max: 520 });
    expect(widthLimits(500)).toEqual({ min: 320, max: 320 });
  });
  test("an unmeasured work area (0) does not squeeze the column to the minimum", () => { expect(widthLimits(0).max).toBe(760); });
  test("a saved 760px is re-clamped for a 900px work area, and kept for a wider one", () => {
    expect(clampWidth(760, 900)).toBe(520);
    expect(clampWidth(760, 1600)).toBe(760);
    expect(clampWidth(100, 1600)).toBe(MIN_W);
  });
  test("the default gives Agent one third of the usable two-column width, clamped to the shared limits", () => {
    expect(defaultWidth(1468)).toBe(485);
    expect(defaultWidth(1268)).toBe(419);
    expect(defaultWidth(1468, 12)).toBe(485);
    expect(defaultWidth(2284, 16)).toBe(756);
    expect(defaultWidth(820, 24)).toBe(320); // the narrow-desktop exception
  });
});

describe("storage per lab", () => {
  test("keys include the lab id (every lab behind the lab-proxy shares one origin)", () => {
    expect(labKey("width", "/poppy-demo/")).toBe("agent-run.width:/poppy-demo/");
    expect(widthKey("/a/")).not.toBe(widthKey("/b/"));
  });
  test("the default lab id is the first path segment (the lab-proxy prefix), so a lab's own routes share one key", () => {
    const was = window.location.pathname;
    try {
      window.history.pushState({}, "", "/poppy-demo/run/step");
      expect(labIdOf()).toBe("/poppy-demo/");
      expect(labKey("width")).toBe("agent-run.width:/poppy-demo/");
      window.history.pushState({}, "", "/poppy-demo/");
      expect(labKey("width")).toBe("agent-run.width:/poppy-demo/");
      window.history.pushState({}, "", "/");
      expect(labIdOf()).toBe("/");
      expect(labIdOf("/given/")).toBe("/given/");
    } finally { window.history.pushState({}, "", was); }
  });
  test("blocked storage falls back to the default with no error", () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
    try {
      expect(readJSON("k", (v) => typeof v === "number", 5)).toBe(5);
      expect(() => writeJSON("k", 7)).not.toThrow();
    } finally { Object.defineProperty(globalThis, "localStorage", real); }
  });
  test("a stored value that fails the check is ignored", () => {
    localStorage.setItem("k", "\"wide\"");
    expect(readJSON("k", (v) => typeof v === "number", null)).toBeNull();
    writeJSON("k", 400);
    expect(readJSON("k", (v) => typeof v === "number", null)).toBe(400);
  });
});

describe("a floating agent's place", () => {
  const vp = { w: 1280, h: 800 };
  test("its header stays on screen, clear of the shell bar and the Story bar or chapter rail", () => {
    const edges = { top: 64, bottom: 740 };
    const r = clampRect({ x: -2000, y: -50, w: 400, h: 600 }, vp, edges);
    expect(r.y).toBeGreaterThanOrEqual(64);
    expect(r.x + r.w).toBeGreaterThanOrEqual(120); // a grab-able part of the header stays in view
    const low = clampRect({ x: 5000, y: 5000, w: 400, h: 600 }, vp, edges);
    expect(low.x).toBeLessThanOrEqual(vp.w - 120);
    expect(low.y + 56).toBeLessThanOrEqual(740);
  });
  test("size limits: at least 320 by 320, never wider than the window", () => {
    const r = clampRect({ x: 0, y: 0, w: 10, h: 10 }, vp, { top: 0, bottom: 800 });
    expect(r.w).toBe(320); expect(r.h).toBe(320);
    expect(clampRect({ x: 0, y: 0, w: 4000, h: 400 }, vp, { top: 0, bottom: 800 }).w).toBe(vp.w - 16);
  });
  test("it first floats at the work area's far edge, at its docked size", () => {
    const r = firstFloatRect({ left: 16, top: 80, right: 1264, width: 1248 }, { width: 420, height: 640 }, vp, { top: 64, bottom: 800 });
    expect(r.x + r.w).toBe(1264);
    expect(r.w).toBe(420);
    expect(r.y).toBe(80);
  });
  test("it first floats over no flow node: with nodes under the far edge it takes the side that covers none", () => {
    const work = { left: 16, top: 80, right: 1264, width: 1248 };
    const nodes = [{ left: 900, right: 1100, top: 100, bottom: 160 }, { left: 1120, right: 1250, top: 400, bottom: 460 }];
    const r = firstFloatRect(work, { width: 420, height: 640 }, vp, { top: 64, bottom: 800 }, nodes);
    const hit = (n) => !(r.x + r.w <= n.left || r.x >= n.right || r.y + r.h <= n.top || r.y >= n.bottom);
    expect(nodes.some(hit)).toBe(false);
    expect(r.w).toBe(420);
  });
  test("when every place covers a node it takes the one that covers the least, and with no nodes it keeps the far edge", () => {
    const work = { left: 16, top: 80, right: 1264, width: 1248 };
    const everywhere = [{ left: 0, right: 1280, top: 0, bottom: 800 }];
    expect(firstFloatRect(work, { width: 420, height: 640 }, vp, { top: 64, bottom: 800 }, everywhere).x + 420).toBe(1264);
    expect(firstFloatRect(work, { width: 420, height: 640 }, vp, { top: 64, bottom: 800 }, []).x + 420).toBe(1264);
  });
  test("viewportEdges reads the shell bar as the top edge and the chapter rail as the bottom edge", () => {
    document.body.innerHTML = '<div class="shell" id="s"></div><div class="story-rail" id="r"></div>';
    document.getElementById("s").getBoundingClientRect = () => ({ top: 0, bottom: 56, left: 0, right: 1280, height: 56, width: 1280 });
    document.getElementById("r").getBoundingClientRect = () => ({ top: 760, bottom: 800, left: 0, right: 1280, height: 40, width: 1280 });
    expect(viewportEdges(document, { w: 1280, h: 800 })).toEqual({ top: 56, bottom: 760 });
  });
  test("pointer tests: inside a rect, and outside the browser's edge", () => {
    expect(inRect({ x: 5, y: 5 }, { left: 0, top: 0, right: 10, bottom: 10 })).toBe(true);
    expect(inRect({ x: 50, y: 5 }, { left: 0, top: 0, right: 10, bottom: 10 })).toBe(false);
    expect(outside({ x: 0, y: 300 }, vp)).toBe(true);
    expect(outside({ x: 600, y: 300 }, vp)).toBe(false);
  });
});
