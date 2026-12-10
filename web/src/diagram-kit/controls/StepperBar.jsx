import { useId, useState } from "react";
import { SPEEDS } from "./stepper.js";

function Icon({ name }) {
  return (
    <svg className="ic" aria-hidden="true" viewBox="0 0 16 16" focusable="false">
      {name === "pause"
        ? <path d="M4 3h3v10H4zm5 0h3v10H9z" fill="currentColor" />
        : <path d="m4 2 10 6-10 6z" fill="currentColor" />}
    </svg>
  );
}

/**
 * Presentational controls for useRunStepper. `live` must be true on exactly
 * one visible bar for a walk. The hook's Reset is also its owner's onReset:
 * this bar deliberately calls only stepper.reset, never the owner a second time.
 */
export default function StepperBar({ stepper, live = false, extra = null, onReset = null }) {
  const none = stepper.total < 1;
  const [active, setActive] = useState("step-toggle");
  const resetHint = useId();
  const label = !stepper.started ? "Simulate" : stepper.playing ? "Pause" : stepper.atStop ? "Replay" : "Resume";
  const controlProps = (testid) => ({
    "data-testid": testid,
    tabIndex: active === testid ? 0 : -1,
    onFocus: () => setActive(testid),
    disabled: none,
  });

  // WAI toolbar movement coexists with the select's native Up/Down keys.
  // Enter and Space explicitly click a button so activation is consistent in
  // the browser and DOM test environments; disabled controls never activate.
  const onKeyDown = (event) => {
    const control = event.target.closest?.("button,select");
    if (!control || control.disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (["Enter", " "].includes(event.key) && control.tagName === "BUTTON") {
      event.preventDefault();
      control.click();
      return;
    }
    if (control.tagName === "SELECT" && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      const options = Array.from(control.options);
      const at = options.findIndex((option) => option.value === control.value);
      const option = options[Math.max(0, Math.min(options.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
      if (option && option.value !== control.value) stepper.setSpeed?.(option.value);
      control.focus();
      return;
    }
    const controls = Array.from(event.currentTarget.querySelectorAll("button:not(:disabled),select:not(:disabled)"));
    const at = controls.indexOf(control);
    if (at < 0) return;
    let next;
    if (event.key === "Home") next = controls[0];
    else if (event.key === "End") next = controls[controls.length - 1];
    else if (event.key === "ArrowRight" || event.key === "ArrowDown") next = controls[(at + 1) % controls.length];
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = controls[(at - 1 + controls.length) % controls.length];
    else return;
    event.preventDefault();
    if (next) { setActive(next.dataset.testid); next.focus(); }
  };

  return (
    <div className="dk-stepbar" role="toolbar" aria-label="Walkthrough controls" onKeyDown={onKeyDown} data-testid="stepper-bar">
      <button type="button" className="dk-stepbar__go" onClick={stepper.toggle} {...controlProps("step-toggle")} aria-keyshortcuts="Enter Space">
        <Icon name={stepper.playing ? "pause" : "play"} />{label}
      </button>
      <button type="button" onClick={stepper.prev} {...controlProps("step-prev")}>Prev</button>
      <button type="button" onClick={stepper.next} {...controlProps("step-next")} aria-label="Next step">Next</button>
      <label className="dk-stepbar__speed">Speed{" "}
        <select value={stepper.speed} onChange={none ? undefined : (event) => stepper.setSpeed(event.target.value)} aria-label="Walkthrough speed" {...controlProps("step-speed")}>
          {SPEEDS.map((speed) => <option key={speed.id} value={speed.id}>{speed.label}</option>)}
        </select>
      </label>
      <button type="button" onClick={stepper.reset} {...controlProps("step-reset")} aria-describedby={resetHint} title="Stop the walkthrough, cancel drawing and put every position back">Reset</button>
      <span id={resetHint} className="sr-only">Reset stops the walkthrough and drawing, and puts every position back.</span>
      {extra}
      <span className="dk-stepbar__count" aria-live={live ? "polite" : "off"} aria-atomic="true" data-testid="step-counter">{stepper.counter}</span>
    </div>
  );
}
