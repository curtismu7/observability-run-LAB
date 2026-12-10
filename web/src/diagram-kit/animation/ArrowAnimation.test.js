import { describe, expect, it } from "vitest";
import { animateFrom, travelSeconds } from "./ArrowAnimation";

const count = (sig) => (sig ? sig.split("|").length : 0);
const at = (step, sig, runKey = 0, replay = 0, tone = "") => ({ step, sig, count: count(sig), runKey, replay, tone });
const AB = "agent>policy|policy>mfa";
const ABC = "agent>policy|policy>mfa|policy>transfer";

describe("animateFrom: which arrows a change animates", () => {
  it("draws nothing on first paint or with the walkthrough off", () => {
    expect(animateFrom(null, at(1, AB))).toBeNull();
    expect(animateFrom(at(1, AB), at(-1, AB))).toBeNull();
  });
  it("draws a fresh run from the first arrow", () => {
    expect(animateFrom(at(-1, ""), at(1, AB, 1))).toBe(0);
  });
  it("draws the same scenario run again from the first arrow (new run key, same arrows)", () => {
    expect(animateFrom(at(1, AB, 1), at(1, AB, 2))).toBe(0);
  });
  it("draws only the arrow a retry appended", () => {
    expect(animateFrom(at(1, AB, 1), at(2, ABC, 1))).toBe(2);
  });
  it("draws from the first arrow when the trail was replaced", () => {
    expect(animateFrom(at(1, AB, 1), at(1, "agent>policy|policy>approver", 1))).toBe(0);
  });
  it("Simulate and Next draw only the new arrow", () => {
    expect(animateFrom(at(0, ABC), at(1, ABC))).toBe(1);
  });
  it("Simulate again from the end starts at the first arrow", () => {
    expect(animateFrom(at(2, ABC), at(0, ABC))).toBe(0);
  });
  it("Prev back to the first arrow draws nothing (only a restart from the last arrow does)", () => {
    expect(animateFrom(at(1, ABC), at(0, ABC))).toBeNull();
  });
  it("redraws the current arrow when the run turns into a refusal (a human said no)", () => {
    expect(animateFrom(at(1, AB, 1, 0, "wait"), at(1, AB, 1, 0, "deny"))).toBe(1);
    expect(animateFrom(at(1, AB, 1, 0, "deny"), at(1, AB, 1, 0, "deny"))).toBeNull();
  });
  it("Prev and a plain re-render draw nothing", () => {
    expect(animateFrom(at(2, ABC), at(1, ABC))).toBeNull();
    expect(animateFrom(at(1, ABC), at(1, ABC))).toBeNull();
  });
  it("Replay draws every walked arrow from the first", () => {
    expect(animateFrom(at(2, ABC, 1, 0), at(2, ABC, 1, 1))).toBe(0);
  });
});

describe("travelSeconds", () => {
  it("is most of a Simulate tick, between 0.3 s and 0.9 s", () => {
    expect(travelSeconds(1500)).toBe(0.9);
    expect(travelSeconds(200)).toBe(0.3);
    expect(travelSeconds(undefined)).toBeCloseTo(0.7);
  });
});
