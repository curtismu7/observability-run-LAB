import { describe, expect, it } from "vitest";
import { actorsForFlow, stepsOf, toneOf } from "./flowSteps";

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
