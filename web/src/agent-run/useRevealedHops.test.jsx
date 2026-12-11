import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRevealedHops } from "./useRevealedHops";

const hops = [
  { n: 1, verdict: "ok" }, { n: 2, verdict: "skip" }, { n: 3, verdict: "held" },
  { n: 4, verdict: "ok" }, { n: 5, verdict: "skip" },
];
const setup = (list = hops) => renderHook((props) => useRevealedHops(props), { initialProps: { hops: list, runKey: "run-1", animate: false } });
const automatic = () => renderHook((props) => useRevealedHops(props), { initialProps: { hops, runKey: "run-1", intervalMs: 100 } });

beforeEach(() => { vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("automatic reveal", () => {
  it("starts the first response published into an initially empty run under the same key", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const first = { n: 1, verdict: "ok" };
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: [], runKey: "run-1", intervalMs: 100 } });
    expect(result.current.revealed).toBe(0);
    expect(result.current.playing).toBe(false);
    rerender({ hops: [first], runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(true);
    expect(result.current.revealed).toBe(0);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(false);
  });

  it("schedules a new response arriving while the same run waits at its current last hop", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const only = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "ok" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: only.slice(0, 1), runKey: "run-1", intervalMs: 100 } });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(false);
    rerender({ hops: only, runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(true);
    expect(result.current.revealed).toBe(1);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
  });

  it.each(["toggle", "stepBack"])("%s remains stopped when an equivalent hops array is recreated", (control) => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = automatic();
    expect(result.current.playing).toBe(true);
    const revealed = result.current.revealed;
    act(() => result.current[control]());
    expect(result.current.playing).toBe(false);
    rerender({ hops: hops.map((hop) => ({ ...hop })), runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(false);
    expect(result.current.revealed).toBe(control === "stepBack" ? revealed - 1 : revealed);
    rerender({ hops: [...hops.map((hop) => ({ ...hop })), { n: 6, verdict: "ok" }], runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.playing).toBe(true);
  });

  it("reveals each same-run partial publication immediately under reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const only = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "ok" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: only.slice(0, 1), runKey: "run-1", animate: true } });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(false);
    rerender({ hops: only, runKey: "run-1", animate: true });
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
  });

  it.each(["replay", "toggle"])("%s at completion does not block a later same-run response under reduced motion", (control) => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const only = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "ok" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: only.slice(0, 1), runKey: "run-1", animate: true } });
    expect(result.current.done).toBe(true);
    act(() => result.current[control]());
    expect(result.current.revealed).toBe(1);
    rerender({ hops: only, runKey: "run-1", animate: true });
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
  });

  it("Skip survives equivalent hops recreation but resumes for an answered hold or a later response", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const stable = hops.map((hop) => ({ ...hop }));
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: stable, runKey: "run-1", intervalMs: 100 } });
    act(() => result.current.skip());
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    const same = hops.map((hop) => ({ ...hop }));
    rerender({ hops: same, runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(false);
    expect(result.current.revealed).toBe(3);
    const answered = same.map((hop) => hop.n === 3 ? { ...hop, verdict: "ok" } : hop);
    rerender({ hops: answered, runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current.revealed).toBe(5);
    rerender({ hops: [...answered, { n: 6, verdict: "ok" }], runKey: "run-1", intervalMs: 100 });
    act(() => result.current.skip());
    expect(result.current.revealed).toBe(6);
    rerender({ hops: [...answered, { n: 6, verdict: "ok" }, { n: 7, verdict: "ok" }], runKey: "run-1", intervalMs: 100 });
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(7);
  });

  it("clears the unresolved final animated hold after playback has stopped", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const waiting = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "held" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: waiting, runKey: "final-hold", intervalMs: 100 } });
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current.unresolvedHeld).toBe(true);
    expect(result.current.playing).toBe(false);
    rerender({ hops: waiting.map((hop) => ({ ...hop, verdict: "ok" })), runKey: "final-hold", intervalMs: 100 });
    expect(result.current.unresolvedHeld).toBe(false);
  });

  it("stops on the tick that reaches a held hop, before effect cleanup", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result } = automatic();
    expect(result.current.revealed).toBe(hops.findIndex((hop) => hop.verdict === "held"));
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    expect(result.current.playing).toBe(false);
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current.revealed).toBe(3);
  });
  it.each(["held", "obligation"])("stops the automatic restore and Next cursor at a %s approval", (verdict) => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const waiting = hops.map((hop) => hop.verdict === "held" ? { ...hop, verdict } : hop);
    const { result } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: waiting, runKey: "obligation-run", animate: false } });
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    expect(result.current.done).toBe(false);
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(false);
    // No later recorded hop becomes visible merely because playback was not animated.
    expect(result.current.last.verdict).toBe(verdict);
  });
  it("pauses on an obligation reached by the interval", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const waiting = hops.map((hop) => hop.verdict === "held" ? { ...hop, verdict: "obligation" } : hop);
    const { result } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: waiting, runKey: "run-1", intervalMs: 100 } });
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    expect(result.current.done).toBe(false);
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current.revealed).toBe(3);
  });
  it("appends newly recorded hops immediately when a restored run is not animated", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const prefix = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "ok" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: prefix, runKey: "restored-run", animate: false } });
    expect(result.current.shown).toEqual(prefix);
    rerender({ hops: [...prefix, { n: 3, verdict: "ok" }], runKey: "restored-run", animate: false });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
    expect(result.current.playing).toBe(false);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
  });
  it("resumes at the next hop when an unfinished animated reveal is appended", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: [{ n: 1, verdict: "ok" }], runKey: "running-run", intervalMs: 100 } });
    expect(result.current.revealed).toBe(1);
    expect(result.current.playing).toBe(false);
    rerender({ hops: [{ n: 1, verdict: "ok" }, { n: 2, verdict: "ok" }], runKey: "running-run", intervalMs: 100 });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1]);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2]);
    expect(result.current.playing).toBe(false);
  });
  it("keeps a stopped automatic reveal paused when a new record is appended", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops, runKey: "stopped-run", intervalMs: 100 } });
    act(() => result.current.toggle());
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
    rerender({ hops: [...hops, { n: 6, verdict: "ok" }], runKey: "stopped-run", intervalMs: 100 });
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.revealed).toBe(2);
    act(() => result.current.toggle());
    expect(result.current.revealed).toBe(2);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(3);
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    rerender({ hops: [...hops, { n: 6, verdict: "ok" }].map((hop, index) => index === 2 ? { ...hop, verdict: "ok" } : hop), runKey: "stopped-run", intervalMs: 100 });
    // The answered hold resumes from the current cursor; it never replays earlier hops.
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(false);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(5);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(6);
    expect(result.current.playing).toBe(false);
  });
  it.each(["skip", "stepForward"])("keeps a pending approval blocked after %s until its verdict changes", (control) => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops, runKey: "skip-hold", intervalMs: 100 } });
    if (control === "stepForward") act(() => result.current.skip());
    act(() => result.current[control]());
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    rerender({ hops: [...hops], runKey: "skip-hold", intervalMs: 100 });
    expect(result.current.revealed).toBe(3);
    rerender({ hops: hops.map((hop, index) => index === 2 ? { ...hop, verdict: "ok" } : hop), runKey: "skip-hold", intervalMs: 100 });
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(5);
    expect(result.current.playing).toBe(false);
  });
  it("keeps Step manual after Pause and a later append", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const started = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "ok" }, { n: 3, verdict: "ok" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: started, runKey: "manual-step", intervalMs: 100 } });
    act(() => result.current.toggle());
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(2);
    rerender({ hops: [...started, { n: 4, verdict: "ok" }], runKey: "manual-step", intervalMs: 100 });
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
  });
  it("Replay deliberately restarts a completed run after its hold was answered", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const completed = hops.map((hop, index) => index === 2 ? { ...hop, verdict: "ok" } : hop);
    const { result } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: completed, runKey: "replay-answered", intervalMs: 100 } });
    act(() => { vi.advanceTimersByTime(300); });
    expect(result.current.revealed).toBe(5);
    expect(result.current.playing).toBe(false);
    act(() => result.current.replay());
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(5);
    expect(result.current.playing).toBe(false);
  });
  it("keeps a previous-step inspection across an equivalent or extended same-run refresh", () => {
    const list = hops.filter((hop) => hop.verdict !== "held");
    const { result, rerender } = setup(list);
    act(() => result.current.stepBack());
    expect(result.current.revealed).toBe(list.length - 1);
    rerender({ hops: [...list], runKey: "run-1", animate: false });
    expect(result.current.revealed).toBe(list.length - 1);
    rerender({ hops: [...list, { n: 6, verdict: "ok" }], runKey: "run-1", animate: false });
    expect(result.current.revealed).toBe(list.length - 1);
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(list.length);
  });

  it("answers a hold in a run restored on mount and carries on with its returned remainder", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const restored = hops.map((hop) => ({ ...hop }));
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: restored, runKey: "remounted-held", intervalMs: 100, animate: false } });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
    expect(result.current.held).toBe(true);
    restored[2] = { ...restored[2], verdict: "ok" };
    rerender({ hops: [...restored], runKey: "remounted-held", intervalMs: 100, animate: false });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3, 4, 5]);
    expect(result.current.done).toBe(true);
    expect(result.current.playing).toBe(false);
  });

  it("does not reset an already revealed prefix to resume an explicit stop", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = automatic();
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.revealed).toBe(3);
    rerender({ hops: hops.map((hop, index) => index === 2 ? { ...hop, verdict: "ok" } : hop), runKey: "run-1", intervalMs: 100 });
    expect(result.current.revealed).toBe(3);
    act(() => result.current.stepBack());
    expect(result.current.revealed).toBe(2);
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(3);
  });

  it("does not reveal past an unchanged hold when the restored run appends", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops, runKey: "restored-run", animate: false } });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
    expect(result.current.held).toBe(true);
    rerender({ hops: [...hops, { n: 6, verdict: "ok" }], runKey: "restored-run", animate: false });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
    expect(result.current.held).toBe(true);
    expect(result.current.playing).toBe(false);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
  });
});

  it(" clears an unresolved hold on Reset even when it was first revealed at the initial cursor", () => {
    const waiting = [{ n: 1, verdict: "held" }, { n: 2, verdict: "ok" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: waiting, runKey: "before-reset", animate: false } });
    expect(result.current.unresolvedHeld).toBe(true);
    act(() => result.current.stepBack());
    expect(result.current.held).toBe(false);
    expect(result.current.unresolvedHeld).toBe(true);
    rerender({ hops: [], runKey: "after-reset", animate: false });
    expect(result.current.unresolvedHeld).toBe(false);
    expect(result.current.revealed).toBe(0);
  });


describe("manual stepping", () => {
  it("steps onto an approval, then resumes only when its verdict changes", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const prefix = [{ n: 1, verdict: "ok" }, { n: 2, verdict: "skip" }, { n: 3, verdict: "held" }, { n: 4, verdict: "ok" }, { n: 5, verdict: "skip" }];
    const { result, rerender } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: prefix, runKey: "stepped-hold", intervalMs: 100, animate: false } });
    act(() => result.current.stepBack());
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    expect(result.current.playing).toBe(false);
    rerender({ hops: [...prefix, { n: 6, verdict: "ok" }], runKey: "stepped-hold", intervalMs: 100, animate: false });
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(false);
    rerender({ hops: [...prefix, { n: 6, verdict: "ok" }].map((hop, index) => index === 2 ? { ...hop, verdict: "ok" } : hop), runKey: "stepped-hold", intervalMs: 100, animate: false });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.current.playing).toBe(false);
  });

  it("Next pauses, honours skip hops and stops at a held hop", () => {
    const { result } = setup();
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(false);
    expect(result.current.last.n).toBe(3);
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3]);
    expect(result.current.done).toBe(false);
  });

  it("Prev includes skipped hops in the detail rail and stops playing", () => {
    const { result } = setup();
    const { result: r } = setup([{ ...hops[0], verdict: "held" }, { n: 2, verdict: "ok" }]);
    act(() => result.current.stepBack());
    expect(result.current.revealed).toBe(2);
    expect(result.current.playing).toBe(false);
    expect(result.current.last.n).toBe(2);
    expect(result.current.held).toBe(false);
    act(() => result.current.stepForward());
    act(() => result.current.stepForward());
    expect(result.current.last.n).toBe(3);
    expect(result.current.held).toBe(true);
    expect(r.current.held).toBe(true);
    act(() => r.current.stepForward());
    expect(r.current.last.n).toBe(1);
  });

  it("Prev then Next controls onto a hold stays stopped until answering it resumes later hops", () => {
    vi.useFakeTimers(); vi.stubEnv("MODE", "production");
    const { result, rerender } = automatic();
    act(() => result.current.stepBack());
    act(() => result.current.stepForward()); // skipped hop
    act(() => result.current.stepForward()); // hold
    expect(result.current.revealed).toBe(3);
    expect(result.current.held).toBe(true);
    expect(result.current.playing).toBe(false);
    const same = hops.map((hop) => ({ ...hop }));
    rerender({ hops: same, runKey: "run-1", intervalMs: 100 });
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(false);
    const answered = same.map((hop) => hop.n === 3 ? { ...hop, verdict: "ok" } : hop);
    rerender({ hops: answered, runKey: "run-1", intervalMs: 100 });
    expect(result.current.revealed).toBe(3);
    expect(result.current.playing).toBe(true);
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current.shown.map((hop) => hop.n)).toEqual([1, 2, 3, 4, 5]);
    expect(result.current.playing).toBe(false);
  });

  it("no-ops at boundaries", () => {
    const { result } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: [], runKey: "empty", animate: false } });
    expect(result.current.revealed).toBe(0);
    act(() => result.current.stepBack());
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(0);
  });
});
