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
});

describe("manual stepping", () => {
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

  it("no-ops at boundaries", () => {
    const { result } = renderHook((props) => useRevealedHops(props), { initialProps: { hops: [], runKey: "empty", animate: false } });
    expect(result.current.revealed).toBe(0);
    act(() => result.current.stepBack());
    act(() => result.current.stepForward());
    expect(result.current.revealed).toBe(0);
  });
});
