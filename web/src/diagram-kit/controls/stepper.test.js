import { describe, expect, test } from "vitest";
import { DEFAULT_SPEED, initial, reduce, SPEEDS, speedMs } from "./stepper.js";

const run = (state, ...actions) => actions.reduce((s, action) => reduce(s, typeof action === "string" ? { type: action } : action), state);

describe("diagram walkthrough reducer", () => {
  test("starts off with a zero-based internal step and a normal-speed public factor", () => {
    expect(initial(5)).toEqual({ total: 5, step: -1, paused: false, speed: DEFAULT_SPEED });
    expect(DEFAULT_SPEED).toBe("1");
  });

  test("simulate starts at step zero playing; an empty run stays off", () => {
    expect(reduce(initial(5), { type: "simulate" })).toMatchObject({ step: 0, paused: false });
    expect(reduce(initial(0), { type: "simulate" }).step).toBe(-1);
    expect(reduce(initial(0), { type: "simulate", total: 3 })).toMatchObject({ total: 3, step: 0, paused: false });
  });

  test("tick walks forward and pauses on the final step rather than looping", () => {
    let state = reduce(initial(3), { type: "simulate" });
    state = run(state, "tick", "tick");
    expect(state.step).toBe(2);
    expect(run(state, "tick")).toMatchObject({ step: 2, paused: true });
  });

  test("tick does nothing while paused or off", () => {
    expect(reduce(initial(3), { type: "tick" }).step).toBe(-1);
    expect(run(initial(3), "simulate", "pause", "tick").step).toBe(0);
  });

  test("resume continues, except from the last step where it restarts", () => {
    expect(run(initial(3), "simulate", "tick", "pause", "resume")).toMatchObject({ step: 1, paused: false });
    expect(run(initial(3), "simulate", "tick", "tick", "tick", "resume")).toMatchObject({ step: 0, paused: false });
  });

  test("next and previous clamp to the ends and do nothing while off", () => {
    expect(reduce(initial(3), { type: "next" }).step).toBe(-1);
    expect(reduce(initial(3), { type: "prev" }).step).toBe(-1);
    expect(run(initial(3), "simulate", "prev").step).toBe(0);
    expect(run(initial(3), "simulate", "next", "next", "next", "next").step).toBe(2);
  });

  test("goto clamps, pauses, and leaves an empty run off", () => {
    expect(reduce(initial(4), { type: "goto", step: 9 })).toMatchObject({ step: 3, paused: true });
    expect(reduce(initial(4), { type: "goto", step: -3 })).toMatchObject({ step: 0, paused: true });
    expect(reduce(initial(0), { type: "goto", step: 1 }).step).toBe(-1);
  });

  test("speeds are exactly the Flow factors 0.5, 1 and 2 over its 650ms baseline", () => {
    const normal = speedMs("1");
    expect(SPEEDS).toEqual([
      { id: "0.5", label: "0.5x", ms: normal * 2 },
      { id: "1", label: "1x", ms: normal },
      { id: "2", label: "2x", ms: normal / 2 },
    ]);
    expect(normal).toBe(650);
    expect(reduce(initial(2), { type: "speed", speed: "2" }).speed).toBe("2");
    expect(reduce(initial(2), { type: "speed", speed: "fast" }).speed).toBe(DEFAULT_SPEED);
    expect(reduce(initial(2), { type: "speed", speed: "0.75" }).speed).toBe(DEFAULT_SPEED);
    expect(speedMs("nope")).toBe(650);
  });

  test("stop and total preserve the internal boundaries, with total retaining speed", () => {
    expect(run(initial(3), "simulate", "tick", "stop")).toMatchObject({ step: -1, paused: false });
    const state = run(initial(3), { type: "speed", speed: "0.5" }, "simulate", "tick", { type: "total", total: 7 });
    expect(state).toEqual({ total: 7, step: -1, paused: false, speed: "0.5" });
    expect(run(initial(3), "unknown")).toMatchObject(initial(3));
  });
});
