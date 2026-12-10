import { useEffect, useState } from "react";

export const BASE_INTERVAL_MS = 650;
export const factorOf = (speed) => BASE_INTERVAL_MS / (Number(speed) || BASE_INTERVAL_MS);

/** Flow's replay and manual reveal controls. All changes go through useRevealedHops; nothing here owns a second timer. */
export default function FlowControls({ revealed = 0, total = 0, playing = false, held = false, speed = BASE_INTERVAL_MS,
  onToggle, onReplay, onStepBack, onStepForward, onSpeed, setSpeed, reducedMotion = false, active = true }) {
  const none = total < 1;
  const label = playing ? "Pause" : "Play";
  const announce = active && !none ? `Step ${Math.min(revealed, total)} of ${total}${held ? ", waiting for approval" : ""}` : "";
  const [said, setSaid] = useState("");
  useEffect(() => { setSaid(announce); }, [announce]);
  return (
    <div className="flow-controls" role="toolbar" aria-label="Flow walkthrough controls" data-testid="flow-controls">
      {!reducedMotion && <button type="button" onClick={onReplay} aria-disabled={none ? "true" : undefined} data-testid="flow-replay">Replay</button>}
      {!reducedMotion && <button type="button" onClick={onToggle} aria-disabled={none || held ? "true" : undefined} aria-label={label} data-testid="flow-play">{label}</button>}
      <button type="button" onClick={onStepBack} aria-disabled={revealed < 1 ? "true" : undefined} data-testid="flow-prev">Prev</button>
      <button type="button" onClick={onStepForward} aria-disabled={none || revealed >= total ? "true" : undefined} data-testid="flow-next">Next</button>
      <label className="flow-controls__speed">Speed
        <select value={String(factorOf(speed))} onChange={(event) => (onSpeed || setSpeed)?.(BASE_INTERVAL_MS / Number(event.target.value))} aria-label="Flow speed">
          <option value="0.5">0.5x</option>
          <option value="1">1x</option>
          <option value="2">2x</option>
        </select>
      </label>
      <span className="flow-controls__count" aria-live="polite" aria-atomic="true" data-testid="flow-count">{!active ? "" : (said || announce) || "No run yet"}</span>
    </div>
  );
}

/** Kept separate so SSR does not read matchMedia; reduced motion is also reactive in ArrowAnimation. */
export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query)?.matches);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return undefined;
    const change = () => setMatches(media.matches);
    change();
    media.addEventListener?.("change", change);
    return () => media.removeEventListener?.("change", change);
  }, [query]);
  return !!matches;
}
