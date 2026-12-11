import { describe, expect, it } from "vitest";
import { actorsForFlow, positionsForFlow, stepsOf, toneOf } from "./flowSteps";

const hop = (n, extra = {}) => ({ n, from: "agent", to: "gateway", verdict: "ok", title: `hop ${n}`, ...extra });

describe("flow steps", () => {
  it("joins chat and packet at the same revealed drawable hop", () => {
    const hops = [hop(1), hop(2, { verdict: "skip" }), hop(3, { from: "agent", to: "agent" }), hop(4, { to: "hitl" })];
    expect(stepsOf(hops, 3).map((h) => h.n)).toEqual([1]);
    expect(stepsOf(hops, 4).map((h) => h.n)).toEqual([1, 4]);
    expect(stepsOf(hops, 0)).toEqual([]);
  });

  it.each([[["ok"], "ok"], [["deny"], "deny"], [["error"], "deny"], [["held"], "wait"], [["obligation"], "wait"], [["unexpected"], "info"]])("tone %s => %s", ([verdict], tone) => expect(toneOf(hop(1, { verdict }))).toBe(tone));

  it("keeps known cast order and places unknown actors at the end with raw ids", () => {
    const hops = [hop(1, { from: "unknown-z", to: "gateway" }), hop(2, { from: "agent", to: "api" }), hop(3, { from: "hitl", to: "unknown-z" }), hop(4, { from: "unknown-a", to: "gateway" })];
    expect(actorsForFlow(hops)).toEqual(["agent", "gateway", "hitl", "api", "unknown-z", "unknown-a"]);
  });
});

describe("no Flow line is drawn behind a box (owner, 2026-12-10)", () => {
  const run = [["main", "gateway"], ["gateway", "analyst"], ["analyst", "gateway"], ["gateway", "mcp"], ["mcp", "gateway"], ["gateway", "analyst"], ["analyst", "gateway"], ["gateway", "main"]]
    .map(([from, to], i) => ({ n: i + 1, from, to, verdict: "ok" }));
  const cast = ["gateway", "mcp", "main", "analyst"];

  it("lays actors out as the run reaches them and puts a hub's third neighbour on a second row", () => {
    expect(positionsForFlow(cast, false, run)).toEqual({ main: { x: 0, y: 0 }, gateway: { x: 250, y: 0 }, analyst: { x: 500, y: 0 }, mcp: { x: 250, y: 170 } });
  });

  it("never moves a box that is already drawn", () => {
    const full = positionsForFlow(cast, false, run);
    for (let n = 1; n <= run.length; n += 1) {
      const part = run.slice(0, n);
      for (const [id, at] of Object.entries(positionsForFlow([...new Set(part.flatMap((h) => [h.from, h.to]))], false, part))) expect(at).toEqual(full[id]);
    }
  });

  it("keeps a phone's single column", () => {
    expect(positionsForFlow(["a", "b"], true, run)).toEqual({ a: { x: 0, y: 0 }, b: { x: 0, y: 170 } });
  });
});
