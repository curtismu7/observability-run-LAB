import { describe, expect, it, vi } from "vitest";
import { createArrowPlayer, restoreArrow } from "./arrowPlayer";

// A fake diagram: what React Flow would draw (it draws no edges in jsdom), plus a hand-driven `animate`.
function setup({ edges = 2, missing = [] } = {}) {
  const root = document.createElement("div");
  root.className = "react-flow";
  const paths = [];
  const addEdge = (i) => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "react-flow__edge");
    g.setAttribute("data-id", `e${i}`);
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("class", "react-flow__edge-path");
    p.getTotalLength = () => 100;
    p.getPointAtLength = (d) => ({ x: d, y: 0 });
    g.appendChild(p);
    root.appendChild(g);
    paths[i] = p;
  };
  for (let i = 0; i < edges; i++) if (!missing.includes(i)) addEdge(i);
  const box = document.createElement("div");
  box.setAttribute("data-testid", "pat-node-policy");
  const pulses = [];
  box.animate = vi.fn(() => { const a = { cancel: vi.fn() }; pulses.push(a); return a; });
  root.appendChild(box);
  const packet = document.createElement("div");
  root.appendChild(packet);
  const runs = [];
  const animate = vi.fn((from, to, opts) => { const r = { opts, stop: vi.fn() }; runs.push(r); return r; });
  const pending = [];
  const nextFrame = () => new Promise((r) => pending.push(r));
  const tick = async () => { const fs = pending.splice(0); fs.forEach((f) => f()); await flush(); };
  const player = createArrowPlayer({ getRoot: () => root, getPacket: () => packet, animate, nextFrame, findTries: 3 });
  return { root, paths, packet, box, pulses, runs, animate, player, addEdge, tick };
}
const steps = [{ from: "agent", to: "policy" }, { from: "policy", to: "policy" }];
const flush = () => new Promise((r) => setTimeout(r, 0));
const STYLES = ["animation", "strokeDasharray", "strokeDashoffset", "stroke", "markerEnd"];
const clean = (p) => STYLES.every((k) => p.style[k] === "");

describe("arrowPlayer", () => {
  it("hides every arrow of the run first, then draws them one at a time and gives each back when done", async () => {
    const t = setup();
    const done = t.player.play({ from: 0, to: 1, steps, colorFor: (i) => (i === 1 ? "red" : "blue"), dur: 0.5 });
    await flush();
    // arrow 1 waits hidden while arrow 0 draws, so it never shows fully drawn and then blanks
    expect(t.paths[1].style.strokeDasharray).toBe("0 99999");
    expect(t.paths[1].style.markerEnd).toBe("none");
    expect(t.runs).toHaveLength(1);
    t.runs[0].opts.onUpdate(0.5);
    expect(t.paths[0].style.strokeDashoffset).toBe("50");
    expect(t.paths[0].style.animation).toBe("none");
    expect(t.paths[0].style.stroke).toBe("blue");
    expect(t.packet.style.opacity).toBe("1");
    t.runs[0].opts.onComplete();
    await flush();
    expect(clean(t.paths[0])).toBe(true);
    expect(t.box.animate).toHaveBeenCalledTimes(1); // the box it landed on pulses (no inline transform left behind)
    expect(t.box.style.transform).toBe("");
    expect(t.runs).toHaveLength(2);
    expect(t.paths[1].style.stroke).toBe("red"); // the newest arrow carries the verdict colour
    t.runs[1].opts.onComplete();
    await done;
    expect(clean(t.paths[1])).toBe(true);
    expect(t.packet.style.opacity).toBe("0");
  });

  it("cancel puts every borrowed arrow back, stops the motion and hides the packet", async () => {
    const t = setup();
    t.player.play({ from: 0, to: 1, steps, colorFor: () => "blue", dur: 0.5 });
    await flush();
    t.runs[0].opts.onUpdate(0.3);
    t.player.cancel();
    expect(t.runs[0].stop).toHaveBeenCalled();
    expect(clean(t.paths[0]) && clean(t.paths[1])).toBe(true);
    expect(t.packet.style.opacity).toBe("0");
    t.runs[0].opts.onUpdate(0.9); // a late frame from the stopped animation changes nothing
    expect(clean(t.paths[0])).toBe(true);
  });

  it("follows hidePacket live, not the value the run started with", async () => {
    const t = setup();
    t.player.play({ from: 0, to: 1, steps, colorFor: () => "blue", dur: 0.5 });
    await flush();
    t.runs[0].opts.onUpdate(0.2);
    expect(t.packet.style.opacity).toBe("1");
    t.player.setHidePacket(true);
    t.runs[0].opts.onUpdate(0.4);
    expect(t.packet.style.opacity).toBe("0");
    t.player.setHidePacket(false);
    t.runs[0].opts.onUpdate(0.6);
    expect(t.packet.style.opacity).toBe("1");
  });

  it("cancel while waiting for the first edge never hides a later-arriving arrow", async () => {
    const t = setup({ missing: [0] });
    const done = t.player.play({ from: 0, to: 1, steps, colorFor: () => "blue", dur: 0.5 });
    await flush();
    t.player.cancel(); // reduced motion can take effect while React Flow is still measuring
    t.addEdge(0);
    await t.tick();
    await done;
    expect(clean(t.paths[0])).toBe(true);
    expect(clean(t.paths[1])).toBe(true);
    expect(t.runs).toHaveLength(0);
  });

  it("waits a few frames for an arrow the kit has not drawn yet instead of skipping it", async () => {
    const t = setup({ missing: [0] });
    t.player.play({ from: 0, to: 0, steps, colorFor: () => "blue", dur: 0.5 });
    await flush();
    await t.tick(); // one frame later the kit still has not drawn it
    expect(t.runs).toHaveLength(0);
    t.addEdge(0);
    await t.tick();
    await t.tick();
    expect(t.runs).toHaveLength(1);
    expect(t.paths[0].style.animation).toBe("none");
  });

  it("re-reads the path length every frame (a box dragged mid-draw)", async () => {
    const t = setup();
    t.player.play({ from: 0, to: 0, steps, colorFor: () => "blue", dur: 0.5 });
    await flush();
    t.paths[0].getTotalLength = () => 200;
    t.runs[0].opts.onUpdate(0.5);
    expect(t.paths[0].style.strokeDasharray).toBe("200");
    expect(t.paths[0].style.strokeDashoffset).toBe("100");
  });

  it("restoreArrow clears exactly the styles the player sets", () => {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.style.animation = "none"; p.style.strokeDasharray = "5"; p.style.strokeDashoffset = "1"; p.style.stroke = "red"; p.style.markerEnd = "none";
    restoreArrow(p);
    expect(clean(p)).toBe(true);
  });
});
