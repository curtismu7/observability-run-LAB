// One page-scroll gesture for every page (criterion 27; spec docs/specs/2026-12-06-page-scroll-one-gesture.md).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import React from "react";
import { render } from "@testing-library/react";
import { installPageScroll } from "./pageScroll.js";
import TopMenu from "./TopMenu.jsx";

const html = () => document.documentElement;
const down = (init) => { const e = new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init }); document.body.dispatchEvent(e); return e; };
const chord = () => { down({ button: 0, buttons: 1, clientX: 50, clientY: 200 }); down({ button: 2, buttons: 3, clientX: 50, clientY: 200 }); };
const up = (buttons) => window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 2, buttons }));
const move = (clientY) => window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, buttons: 3, clientX: 50, clientY }));
const wheel = (init, at = document.body) => { const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init }); at.dispatchEvent(e); return e; };

let panel, top, left, seen, onCanvas;
beforeEach(() => {
  // A full-screen panel is the scroller the gesture picks first, so the test controls scrollTop without a real layout.
  panel = document.createElement("div");
  panel.className = "fullscreen--fixed";
  top = 100; left = 0;
  Object.defineProperty(panel, "scrollTop", { configurable: true, get: () => top, set: (v) => { top = v; } });
  Object.defineProperty(panel, "scrollLeft", { configurable: true, get: () => left, set: (v) => { left = v; } });
  Object.defineProperty(panel, "clientHeight", { configurable: true, get: () => 500 });
  document.body.appendChild(panel);
  // Stands in for React Flow's wheel handler on the canvas.
  seen = 0;
  onCanvas = () => { seen += 1; };
  panel.addEventListener("wheel", onCanvas);
});
afterEach(() => { panel.remove(); up(0); });

describe("the page-scroll gesture (criterion 27)", () => {
  it("without the chord the wheel is untouched: the canvas sees it and the page stays put", () => {
    const off = installPageScroll();
    try {
      const e = wheel({ deltaY: 120 }, panel);
      expect(e.defaultPrevented).toBe(false);
      expect(seen).toBe(1);
      expect(top).toBe(100);
    } finally { off(); }
  });

  it("left then right, then the wheel: the page moves by the wheel's distance and the canvas never sees it", () => {
    const off = installPageScroll();
    try {
      chord();
      expect(html().classList.contains("rds-dragging")).toBe(true);
      let atWindow = 0;
      const later = () => { atWindow += 1; }; // a window capture listener added after the gesture's (React Flow and React register late too)
      window.addEventListener("wheel", later, true);
      const e = wheel({ deltaY: 120, deltaX: 30 }, panel);
      window.removeEventListener("wheel", later, true);
      expect(e.defaultPrevented).toBe(true);
      expect(seen).toBe(0);
      expect(atWindow).toBe(0);
      expect(top).toBe(220);
      expect(left).toBe(30);
    } finally { off(); }
  });

  it("line and page wheel units scroll 16 px a line and one scroller height a page", () => {
    const off = installPageScroll();
    try {
      chord();
      wheel({ deltaY: 3, deltaMode: 1 }, panel);
      expect(top).toBe(148);
      wheel({ deltaY: 1, deltaMode: 2 }, panel);
      expect(top).toBe(648);
    } finally { off(); }
  });

  it("a wheel and a drag in the same chord add up; the next move does not snap back", () => {
    const off = installPageScroll();
    try {
      chord();
      wheel({ deltaY: 100, clientY: 200 }, panel); // a real wheel event carries the pointer's position
      expect(top).toBe(200);
      move(150); // dragged 50 px up: the page moves 50 px further down
      expect(top).toBe(250);
    } finally { off(); }
  });

  it("a wheel turn past the top leaves no dead zone: the next drag moves the page at once (the browser clamps scrollTop)", () => {
    Object.defineProperty(panel, "scrollTop", { configurable: true, get: () => top, set: (v) => { top = Math.max(0, v); } });
    top = 0;
    const off = installPageScroll();
    try {
      chord(); // pointer at y 200
      wheel({ deltaY: -300, clientY: 200 }, panel); // already at the top: nothing moves
      expect(top).toBe(0);
      move(150); // dragged 50 px up: the page moves 50 px down straight away
      expect(top).toBe(50);
    } finally { off(); }
  });

  it("listens to the wheel only while the chord is held, so ordinary scrolling is never held up by a non-passive listener", () => {
    const added = [];
    const removed = [];
    const add = window.addEventListener;
    const rem = window.removeEventListener;
    window.addEventListener = function (type, ...rest) { if (type === "wheel") added.push(type); return add.call(this, type, ...rest); };
    window.removeEventListener = function (type, ...rest) { if (type === "wheel") removed.push(type); return rem.call(this, type, ...rest); };
    const off = installPageScroll();
    try {
      expect(added.length).toBe(0);
      chord();
      expect(added.length).toBe(1);
      up(1);
      expect(removed.length).toBe(1);
    } finally {
      off();
      window.addEventListener = add;
      window.removeEventListener = rem;
    }
  });

  it("releasing one button ends the chord: the next wheel goes to the canvas again", () => {
    const off = installPageScroll();
    try {
      chord();
      up(1);
      expect(html().classList.contains("rds-dragging")).toBe(false);
      const e = wheel({ deltaY: 120 }, panel);
      expect(e.defaultPrevented).toBe(false);
      expect(seen).toBe(1);
      expect(top).toBe(100);
    } finally { off(); }
  });

  it("losing window focus mid-chord ends it", () => {
    const off = installPageScroll();
    try {
      chord();
      window.dispatchEvent(new Event("blur"));
      expect(html().classList.contains("rds-dragging")).toBe(false);
      expect(wheel({ deltaY: 120 }, panel).defaultPrevented).toBe(false);
    } finally { off(); }
  });

  it("a right press on its own keeps the browser's menu (no chord, wheel untouched)", () => {
    const off = installPageScroll();
    try {
      expect(down({ button: 2, buttons: 2 }).defaultPrevented).toBe(false);
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2 });
      document.body.dispatchEvent(menu);
      expect(menu.defaultPrevented).toBe(false);
      expect(wheel({ deltaY: 120 }, panel).defaultPrevented).toBe(false);
    } finally { off(); }
  });

  it("two installs share one set of listeners; the gesture stays until the last one is removed", () => {
    const offA = installPageScroll();
    const offB = installPageScroll();
    try {
      chord();
      wheel({ deltaY: 100 }, panel);
      expect(top).toBe(200); // handled once, not twice
      up(0);
      offA();
      offA(); // a second call is harmless
      chord();
      wheel({ deltaY: 100 }, panel);
      expect(top).toBe(300);
    } finally { offB(); }
    up(0);
    chord();
    expect(html().classList.contains("rds-dragging")).toBe(false);
    expect(wheel({ deltaY: 100 }, panel).defaultPrevented).toBe(false);
  });

  it("the wheel listener count stays 0 or 1: across blur, a repeated press, two installs and an uninstall mid-chord", () => {
    let live = 0;
    const add = window.addEventListener;
    const rem = window.removeEventListener;
    const fns = new Set(); // the same function counts once, as the browser does
    window.addEventListener = function (type, fn, ...rest) { if (type === "wheel" && !fns.has(fn)) { fns.add(fn); live += 1; } return add.call(this, type, fn, ...rest); };
    window.removeEventListener = function (type, fn, ...rest) { if (type === "wheel" && fns.delete(fn)) live -= 1; return rem.call(this, type, fn, ...rest); };
    try {
      const offA = installPageScroll();
      const offB = installPageScroll(); // a second install shares the first one's listeners
      expect(live).toBe(0);
      chord();
      expect(live).toBe(1);
      down({ button: 2, buttons: 3, clientX: 50, clientY: 200 }); // the right button pressed again while the chord is on
      expect(live).toBe(1);
      window.dispatchEvent(new Event("blur"));
      expect(live).toBe(0);
      window.dispatchEvent(new Event("blur")); // a second blur removes nothing twice
      expect(live).toBe(0);
      up(0);
      chord();
      expect(live).toBe(1);
      offA(); // one installer gone mid-chord: the other still holds the gesture
      expect(live).toBe(1);
      offB(); // the last one gone mid-chord: the wheel listener goes with it
      expect(live).toBe(0);
      expect(html().classList.contains("rds-dragging")).toBe(false);
      expect(wheel({ deltaY: 120 }, panel).defaultPrevented).toBe(false);
      expect(top).toBe(100);
    } finally {
      window.addEventListener = add;
      window.removeEventListener = rem;
    }
  });

  it("TopMenu installs the gesture while it is mounted, and removes it on unmount", () => {
    const view = render(<TopMenu />);
    chord();
    expect(wheel({ deltaY: 50 }, panel).defaultPrevented).toBe(true);
    expect(top).toBe(150);
    up(0);
    view.unmount();
    chord();
    expect(wheel({ deltaY: 50 }, panel).defaultPrevented).toBe(false);
  });
});
