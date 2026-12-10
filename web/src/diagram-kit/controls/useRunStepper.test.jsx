import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useLayoutEffect } from "react";
import { act, renderHook } from "@testing-library/react";
import { counterText, planRun, useRunStepper } from "./useRunStepper.js";

const steps = (...definitions) => definitions.map(([n, kind = "step", verdict = "ok"], at) => ({ n, kind, verdict, label: `Step ${at + 1}` }));
const allowed = () => steps([2], [4], [6], [8]);
const held = () => steps([2], [4], [6, "tool-held", "held"], [8, "step", "skip"]);
const refused = () => steps([2], [4, "policy-check", "deny"], [6], [8]);
const failed = () => steps([2], [4], [6, "tool-dispatched", "error"], [8]);
const tickFor = (ms) => { for (let elapsed = 0; elapsed < ms;) { const delta = Math.min(50, ms - elapsed); act(() => vi.advanceTimersByTime(delta)); elapsed += delta; } };

describe("planRun", () => {
  test("an allowed run plays through to its last runnable step", () => {
    const hops = allowed();
    const plan = planRun(hops, "allowed");
    expect(plan).toMatchObject({ stop: 3, stopsEarly: false, stopHop: hops[3] });
    expect(plan.ns).toEqual([2, 4, 6, 8]);
    expect(plan.all).toBe(hops);
  });

  test("a refused or sign-in-requiring run stops at the first denying policy check", () => {
    for (const verdict of ["blocked", "needs-sign-in", "bad-request"]) {
      const plan = planRun(refused(), verdict);
      expect(plan.stopHop).toMatchObject({ n: 4, kind: "policy-check", verdict: "deny" });
      expect(plan.stopsEarly).toBe(true);
    }
  });

  test("an upstream failure stops at the last failed tool dispatch", () => {
    expect(planRun(failed(), "upstream").stopHop).toMatchObject({ kind: "tool-dispatched", verdict: "error" });
  });

  test("a held run waits at its last held step", () => {
    expect(planRun(held(), "held").stopHop).toMatchObject({ kind: "tool-held", verdict: "held" });
  });

  test("a run without a named stop still pauses at its first denial, error or hold", () => {
    expect(planRun(failed(), "other").stopHop).toMatchObject({ n: 6, verdict: "error" });
  });

  test("skipped hops remain available as details but are not counted in the walk", () => {
    const hops = allowed();
    hops.splice(2, 0, { n: 5, verdict: "skip" }, { n: 6, verdict: "ok" });
    const plan = planRun(hops, "allowed");
    expect(plan.all).toHaveLength(6);
    expect(plan.ns).toEqual([2, 4, 6, 6, 8]);
    expect(plan.total).toBe(5);
  });

  test("malformed or empty input gives an empty walk without throwing", () => {
    for (const hops of [undefined, null, {}]) {
      expect(planRun(hops, null)).toMatchObject({ ns: [], total: 0, stop: 0, stopsEarly: false, stopHop: null });
    }
  });
});

describe("public counterText", () => {
  test("uses Step N of M, including not-started, empty and skipped-step detail", () => {
    expect(counterText({ total: 8, step: 2 })).toBe("Step 3 of 8");
    expect(counterText({ total: 8, step: -1 })).toBe("Step 0 of 8, not started");
    expect(counterText({ total: 0, step: -1 })).toBe("No run yet");
    expect(counterText({ total: 8, step: -1, extra: 9 })).toBe("Step 9, not in this run");
  });
});

describe("useRunStepper", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  test("Next or Prev from a fresh page starts paused at step one", () => {
    const { result } = renderHook(() => useRunStepper(allowed(), "allowed"));
    expect(result.current).toMatchObject({ started: false, selected: null, playing: false });
    act(() => result.current.next());
    expect(result.current).toMatchObject({ step: 0, paused: true, playing: false, selected: 2, counter: "Step 1 of 4" });
    tickFor(3000);
    expect(result.current.step).toBe(0);
    act(() => result.current.reset());
    act(() => result.current.prev());
    expect(result.current).toMatchObject({ step: 0, paused: true });
  });

  test("Simulate's toggle plays to the stop, Next continues the replay, and toggle replays then pauses", () => {
    const { result } = renderHook(() => useRunStepper(refused(), "blocked"));
    const stop = planRun(refused(), "blocked").stop;
    act(() => result.current.simulate());
    expect(result.current).toMatchObject({ step: 0, playing: true });
    tickFor(3000);
    expect(result.current).toMatchObject({ step: stop, playing: false, atStop: true, selected: 4 });
    act(() => result.current.next());
    expect(result.current.step).toBe(stop + 1);
    act(() => result.current.toggle());
    expect(result.current).toMatchObject({ step: 0, playing: true });
    act(() => result.current.toggle());
    expect(result.current).toMatchObject({ step: 0, playing: false });
  });

  test("manual Next and Prev each pause a running walk", () => {
    const { result } = renderHook(() => useRunStepper(allowed(), "allowed"));
    for (const action of ["next", "prev"]) {
      act(() => { result.current.reset(); result.current.simulate(); });
      tickFor(650);
      expect(result.current.playing).toBe(true);
      act(() => result.current[action]());
      expect(result.current.playing).toBe(false);
    }
  });

  test("selecting pauses on a runnable hop; skipped detail does not move the walk", () => {
    const hops = allowed();
    hops.splice(2, 0, { n: 5, verdict: "skip" }, { n: 6, verdict: "ok" });
    const { result } = renderHook(() => useRunStepper(hops, "allowed"));
    act(() => result.current.select(6));
    expect(result.current).toMatchObject({ selected: 6, paused: true, step: 2 });
    act(() => result.current.select(5));
    expect(result.current).toMatchObject({ selected: 5, step: 2, counter: "Step 5, not in this run" });
    act(() => result.current.select(2));
    expect(result.current.selected).toBe(2);
    act(() => result.current.select(999));
    expect(result.current.step).toBe(0);
  });

  test("a new run resets synchronously, before its first committed screen render", () => {
    const first = allowed();
    const second = steps([10], [12], [14]);
    const drawn = [];
    const { result, rerender } = renderHook(({ hops }) => {
      const state = useRunStepper(hops, "allowed");
      useLayoutEffect(() => { drawn.push({ hops, step: state.step }); });
      return state;
    }, { initialProps: { hops: first } });
    act(() => result.current.select(8));
    rerender({ hops: second });
    expect(drawn.filter(({ hops }) => hops === second).every(({ step }) => step === -1)).toBe(true);
    expect(result.current).toMatchObject({ started: false, selected: null, counter: "Step 0 of 3, not started" });
  });

  test("changed verdicts reset, repeated inline hops keep playing, and stale ticks cannot affect a new run", () => {
    const { result, rerender } = renderHook(({ hops, verdictId }) => useRunStepper(hops, verdictId), { initialProps: { hops: allowed(), verdictId: "allowed" } });
    act(() => result.current.simulate());
    rerender({ hops: allowed(), verdictId: "allowed" });
    expect(result.current.playing).toBe(true);
    tickFor(325);
    rerender({ hops: refused(), verdictId: "blocked" });
    expect(result.current).toMatchObject({ total: 4, step: -1, selected: null });
    tickFor(650);
    expect(result.current).toMatchObject({ step: -1, playing: false });
  });

  test("all three speed factors change the one timer deterministically", () => {
    const { result } = renderHook(() => useRunStepper(allowed(), "allowed"));
    for (const [factor, ms] of [["0.5", 1300], ["1", 650], ["2", 325]]) {
      act(() => { result.current.reset(); result.current.setSpeed(factor); result.current.simulate(); });
      tickFor(ms - 1);
      expect(result.current.step).toBe(0);
      tickFor(1);
      expect(result.current).toMatchObject({ step: 1, speed: factor });
    }
  });

  test("Reset stops and owns the callback directly; there is no callback-only bypass", () => {
    const onReset = vi.fn();
    const { result } = renderHook(() => useRunStepper(allowed(), "allowed", onReset));
    act(() => result.current.simulate());
    expect(result.current.playing).toBe(true);
    act(() => result.current.reset());
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledWith();
    expect(result.current).toMatchObject({ started: false, playing: false, selected: null, counter: "Step 0 of 4, not started" });
    tickFor(3000);
    expect(result.current.step).toBe(-1);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  test("Reset without a callback still stops; a new run stops without invoking Reset", () => {
    const onReset = vi.fn();
    const { result, rerender } = renderHook(({ hops }) => useRunStepper(hops, "allowed", onReset), { initialProps: { hops: allowed() } });
    act(() => result.current.simulate());
    act(() => result.current.reset());
    expect(onReset).toHaveBeenCalledTimes(1);
    rerender({ hops: allowed() });
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  test("changing the callback does not change the walking state or restart its timer", () => {
    const props = { hops: allowed(), onReset: vi.fn() };
    const { result, rerender } = renderHook(({ hops, onReset }) => useRunStepper(hops, "allowed", onReset), { initialProps: props });
    act(() => result.current.simulate());
    tickFor(300);
    rerender({ ...props, onReset: vi.fn() });
    tickFor(349);
    expect(result.current.step).toBe(0);
    tickFor(1);
    expect(result.current.step).toBe(1);
  });

  test("unmount clears the timer and a stale callback is not invoked later", () => {
    const { result, unmount } = renderHook(() => useRunStepper(allowed(), "allowed"));
    act(() => result.current.simulate());
    unmount();
    act(() => vi.runOnlyPendingTimers());
    expect(vi.getTimerCount()).toBe(0);
  });

  test("an empty or malformed run never starts from either toggle or manual stepping", () => {
    const { result } = renderHook(() => useRunStepper(undefined, null));
    act(() => { result.current.toggle(); result.current.next(); result.current.prev(); result.current.setSpeed("2"); result.current.reset(); });
    tickFor(3000);
    expect(result.current).toMatchObject({ total: 0, started: false, counter: "No run yet", selected: null });
  });
});
