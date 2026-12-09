// useAutoStory: the ONE hook that gives a kit lab its Story (spec docs/specs/2026-12-07-auto-story.md). The kit calls it inside ConsumerViews; a lab
// passes data only. It wires top-menu T2 (`demoStory`, decision 1), builds the walk (autoScript.js) and its host (autoHost.js) when Story turns on,
// and restores the view the visitor started from when Story ends. Engine, overlay and host load lazily, so Demo mode does not pay for them.
// Vendor byte for byte to web/src/story/useAutoStory.js; never edit a lab's copy.
//
//   const auto = useAutoStory({ labId, site, prompts, api, enabled });
//   <ShellBar ... demoStory={auto.demoStory} />  {auto.bar}
//     api        the view interface (autoHost.js): { view, setView, sendPrompt, answerHold, runHops, busy, held, holdApproved, mode, modeKnown }, a new object each render is fine.
//                Story never starts until modeKnown is true and mode is 'mock' or 'real' (a Story remembered across a reload waits for the lab's
//                /api/info: modeKnown stays false until /api/info has answered, and when it fails; never a default 'mock'); anything but mode
//                'mock' is Real. holdApproved is false after the person declines or dismisses a hold; undefined leaves it pending.
//     overrides  parsed overrides; leave it out to read them from the lab's own GET api/story (`overrides` field; none when that fails)
//     enabled    false: no Story control and nothing runs
import { createElement, useEffect, useRef, useState } from "react";
import StoryBar from "./StoryBar.jsx";
import { useStoryView } from "./StoryToggle.jsx";
import "./story.css";   // the bar's look comes with the hook: a kit lab imports nothing for Story

async function readOverrides(fetchImpl) {
  try {
    const r = await fetchImpl("api/story", { headers: { accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j.overrides === "object" ? j.overrides : null;
  } catch { return null; }   // no overrides: the shared words stand
}

export default function useAutoStory({ labId = "story", site, prompts, api, overrides, enabled = true, fetchImpl = globalThis.fetch, root, isVisible }) {
  const [value, choose] = useStoryView(labId);
  const apiRef = useRef(api);
  apiRef.current = api;
  const live = useRef(null);
  const [story, setStory] = useState(null);

  // Every render: a run that started, landed or reached a hold (busy / held changed).
  useEffect(() => { live.current?.made.update(); });

  const mode = typeof api?.mode === "function" ? api.mode() : api?.mode;
  // Starts only once the lab has read its mode AND says which one: a mode it was never told (missing, null, unknown) is refused, so a lab whose
  // /api/info failed cannot start Story by accident (the host would treat it as Real anyway; this stops it earlier).
  const modeKnown = (typeof api?.modeKnown === "function" ? api.modeKnown() : api?.modeKnown) === true && (mode === "mock" || mode === "real");
  useEffect(() => {
    if (!enabled || value !== "story" || !modeKnown) return undefined;
    let cancelled = false; let made = null; let engine = null; let off = null;
    (async () => {
      const [{ createStory }, { createOverlay }, { createAutoHost }] = await Promise.all([import("./engine.js"), import("./overlay.js"), import("./autoHost.js")]);
      const ov = overrides === undefined ? await readOverrides(fetchImpl) : overrides;
      if (cancelled) return;
      made = createAutoHost({ api: () => apiRef.current, site, prompts, overrides: ov, ...(root ? { root } : {}), ...(isVisible ? { isVisible } : {}) });
      let store = null; try { store = globalThis.localStorage; } catch { /* no storage: the speed lasts for this page */ }
      engine = createStory({ steps: made.steps, captions: made.doc, overlay: createOverlay(), host: made.host, store, prefix: labId });
      made.attach(engine);
      let started = false;
      off = engine.subscribe((s) => { if (s.active) started = true; else if (started) choose("demo"); });   // Exit (or Esc) turns the control back to Demo
      live.current = { made, engine };
      setStory(engine);
      engine.start();
    })();
    return () => {
      cancelled = true;
      if (off) off();
      if (engine) { engine.exit(); engine.destroy(); }
      // Exit returns to the view the visitor started from (criterion 25); nothing is re-run, it is a view switch only.
      const a = apiRef.current;
      if (made && a && (typeof a.view === "function" ? a.view() : a.view) !== made.startView) a.setView?.(made.startView);
      live.current = null;
      setStory(null);
    };
  }, [value, enabled, modeKnown]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    demoStory: enabled ? { value, onChange: choose } : undefined,
    story,
    bar: story ? createElement(StoryBar, { story, mock: mode === "mock" }) : null,
  };
}
