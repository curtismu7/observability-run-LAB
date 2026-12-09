// One walkthrough, with step -1 = off and 0..total-1 = the focused step.
// The hook owns its timer; this pure reducer owns the walk's state.
export const SPEEDS = [
  { id: "0.5", label: "0.5x", ms: 1300 },
  { id: "1", label: "1x", ms: 650 },
  { id: "2", label: "2x", ms: 325 },
];
export const DEFAULT_SPEED = "1";
export const speedMs = (id) => (SPEEDS.find((speed) => speed.id === id) || SPEEDS[1]).ms;

export const initial = (total) => ({ total, step: -1, paused: false, speed: DEFAULT_SPEED });

export function reduce(state, action) {
  const last = state.total - 1;
  switch (action.type) {
    case "simulate": {
      const total = action.total ?? state.total;
      return total < 1 ? state : { ...state, total, step: 0, paused: false };
    }
    case "tick":
      if (state.step < 0 || state.paused) return state;
      return state.step >= last ? { ...state, paused: true } : { ...state, step: state.step + 1 };
    case "pause": return state.step < 0 ? state : { ...state, paused: true };
    case "resume": return state.step < 0 ? state : { ...state, step: state.step >= last ? 0 : state.step, paused: false };
    case "next": return state.step < 0 ? state : { ...state, step: Math.min(state.step + 1, last) };
    case "prev": return state.step < 0 ? state : { ...state, step: Math.max(state.step - 1, 0) };
    case "goto": return state.total < 1 ? state : { ...state, step: Math.max(0, Math.min(action.step, last)), paused: true };
    case "speed": return SPEEDS.some((speed) => speed.id === action.speed) ? { ...state, speed: action.speed } : state;
    case "stop": return { ...state, step: -1, paused: false };
    case "total": return { ...initial(action.total), speed: state.speed };
    default: return state;
  }
}
