import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { initial, reduce, SPEEDS, speedMs } from "./stepper.js";

const EMPTY = [];

/** Plan the same hop-shaped run used by the diagram's detail panels. Skipped hops are detail, not walk steps. */
export function planRun(hops = EMPTY, verdictId = null) {
  const ran = (Array.isArray(hops) ? hops : EMPTY).filter((hop) => hop.verdict !== "skip");
  const last = (test) => { for (let i = ran.length - 1; i >= 0; i -= 1) if (test(ran[i])) return i; return -1; };
  const first = (test) => ran.findIndex(test);
  let at = -1;
  if (verdictId === "upstream") at = last((hop) => hop.kind === "tool-dispatched" && hop.verdict === "error");
  else if (verdictId === "held") at = last((hop) => hop.verdict === "held");
  else if (["blocked", "needs-sign-in", "bad-request"].includes(verdictId)) at = first((hop) => hop.kind === "policy-check" && hop.verdict === "deny");
  if (at < 0 && verdictId !== "allowed") at = first((hop) => ["deny", "error", "held"].includes(hop.verdict));
  const stop = at >= 0 ? at : Math.max(ran.length - 1, 0);
  return {
    ran, ns: ran.map((hop) => hop.n), total: ran.length, stop,
    stopsEarly: at >= 0 && at < ran.length - 1, stopHop: ran[stop] ?? null,
    all: Array.isArray(hops) ? hops : EMPTY,
  };
}

// Internal steps stay zero-based; every public display says "Step N of M".
export const counterText = ({ total, step, extra }) => {
  if (total < 1) return "No run yet";
  if (extra != null) return `Step ${extra}, not in this run`;
  return step >= 0 ? `Step ${step + 1} of ${total}` : `Step 0 of ${total}, not started`;
};

// Keep the run identity out of the source reducer's public state shape. Hop
// content identifies a run: equivalent inline arrays survive local renders,
// while changed hops reset even when the run has the same number of steps.
// Derive a reset for that run's first render instead of dispatching in render.
function runReducer(state, action) {
  if (action.type === "run") return state.run === action.plan ? state : { ...initial(action.total), speed: state.speed, run: action.plan };
  if (action.plan !== state.run) return state;
  const next = reduce(state, action);
  return next === state ? state : { ...next, run: state.run };
}

export function useRunStepper(hops = EMPTY, verdictId = null, onReset = null) {
  const runKey = `${verdictId ?? ""}:${JSON.stringify(Array.isArray(hops) ? hops : EMPTY)}`;
  const plan = useMemo(() => planRun(hops, verdictId), [runKey]);
  const [stored, dispatch] = useReducer(runReducer, plan, (nextPlan) => ({ ...initial(nextPlan.total), run: nextPlan }));
  const [extraState, setExtraState] = useState(null);
  const isCurrentRun = stored.run === plan;
  const state = isCurrentRun ? stored : { ...initial(plan.total), speed: stored.speed, run: plan };
  const extra = isCurrentRun && extraState?.plan === plan ? extraState.value : null;

  useEffect(() => {
    if (!isCurrentRun) dispatch({ type: "run", plan, total: plan.total });
  }, [isCurrentRun, plan]);

  useEffect(() => {
    if (!isCurrentRun || state.step < 0 || state.paused) return undefined;
    const id = setTimeout(() => dispatch({ type: state.step >= plan.stop ? "pause" : "tick", plan }), speedMs(state.speed));
    return () => clearTimeout(id);
  }, [isCurrentRun, state.step, state.paused, state.speed, plan]);

  const dispatchForRun = useCallback((action) => dispatch({ ...action, plan }), [plan]);
  const playing = state.step >= 0 && !state.paused;
  const simulate = useCallback(() => {
    if (plan.total < 1) return;
    setExtraState(null);
    dispatchForRun({ type: "simulate", total: plan.total });
  }, [plan.total, dispatchForRun]);
  const toggle = useCallback(() => {
    if (plan.total < 1) return;
    if (state.step < 0 || (state.paused && state.step >= plan.stop)) { simulate(); return; }
    setExtraState(null);
    dispatchForRun({ type: playing ? "pause" : "resume" });
  }, [plan.total, state.step, state.paused, plan.stop, playing, simulate, dispatchForRun]);
  const startPaused = useCallback(() => {
    if (plan.total < 1) return;
    setExtraState(null);
    dispatchForRun({ type: "simulate", total: plan.total });
    dispatchForRun({ type: "pause" });
  }, [plan.total, dispatchForRun]);
  const next = useCallback(() => {
    if (plan.total < 1) return;
    if (state.step < 0) { startPaused(); return; }
    setExtraState(null);
    dispatchForRun({ type: "pause" });
    dispatchForRun({ type: "next" });
  }, [plan.total, state.step, startPaused, dispatchForRun]);
  const prev = useCallback(() => {
    if (plan.total < 1) return;
    if (state.step < 0) { startPaused(); return; }
    setExtraState(null);
    dispatchForRun({ type: "pause" });
    dispatchForRun({ type: "prev" });
  }, [plan.total, state.step, startPaused, dispatchForRun]);
  const reset = useCallback(() => {
    if (plan.total < 1) return;
    setExtraState(null);
    dispatchForRun({ type: "stop" });
    if (typeof onReset === "function") onReset();
  }, [plan.total, onReset, dispatchForRun]);
  const setSpeed = useCallback((speed) => dispatchForRun({ type: "speed", speed }), [dispatchForRun]);
  const select = useCallback((n) => {
    const at = plan.ns.indexOf(n);
    if (at >= 0) {
      setExtraState(null);
      dispatchForRun({ type: "goto", step: at });
    } else if (plan.all.some((hop) => hop.n === n)) {
      setExtraState({ plan, value: n });
      dispatchForRun({ type: "pause" });
    }
  }, [plan, dispatchForRun]);

  const selected = extra ?? (state.step >= 0 ? plan.ns[state.step] ?? null : null);
  return {
    hops: plan.all, total: plan.total, step: state.step, playing, paused: state.paused,
    started: state.step >= 0, speed: state.speed, speeds: SPEEDS, selected,
    counter: counterText({ total: plan.total, step: state.step, extra }),
    atStop: state.step >= plan.stop, stopsEarly: plan.stopsEarly, stopHop: plan.stopHop,
    toggle, simulate, next, prev, reset, setSpeed, select,
  };
}
