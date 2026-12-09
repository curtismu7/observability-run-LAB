import { useCallback, useState } from "react";
import { labKey } from "./agentPlacement";

// Which view the page opens on (criterion 29.2): "site" (the lab's home page with the agent in a corner panel), "full" (the same agent on a page of
// its own) or "details" (today's Agent + Evidence page). In order: ?details=1, then ?full=1, then this tab's memory (sessionStorage, per lab),
// then the lab's build-time VITE_START_VIEW (the test config sets "details"), then "site". Returns [view, setView]; setView remembers the choice.
export const VIEWS = ["site", "full", "details"];
const envStart = () => {
  try { return import.meta.env?.VITE_START_VIEW; } catch { return undefined; }
};

export function startViewOf(labId, env = envStart()) {
  try {
    const q = new URLSearchParams(globalThis.location?.search || "");
    if (q.has("details")) return "details";
    if (q.has("full")) return "full";
  } catch { /* no address bar */ }
  try {
    const kept = globalThis.sessionStorage.getItem(labKey("view", labId));
    if (VIEWS.includes(kept)) return kept;
  } catch { /* storage blocked */ }
  return VIEWS.includes(env) ? env : "site";
}

export default function useStartView(labId) {
  const [view, setState] = useState(() => startViewOf(labId));
  const setView = useCallback((next) => {
    if (!VIEWS.includes(next)) return;
    setState(next);
    try { globalThis.sessionStorage.setItem(labKey("view", labId), next); } catch { /* the view lasts for this page only */ }
  }, [labId]);
  return [view, setView];
}
