import { cloneElement, isValidElement, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ToolCallLine from "./ToolCallLine";
import TurnSteps from "./TurnSteps";
import { useAgentFold, useAgentPlace } from "./AgentRunLayout";
import { readPref, writePref } from "../evidence/lanes";
import { Tag } from "../evidence/Tag";
import PingSpinner from "./PingSpinner";
import CopyButton from "./CopyButton";
import { isParked } from "./smartScroll";
import { norm, tryNext } from "./tryNext";
import { BUSY, BeatHost } from "./beatHost";
import { labKey, readJSON, stepsKey, writeJSON } from "./agentPlacement";
import { useConsumerView } from "./consumerView";
import { AgentHoldContext, AgentPresetContext, AgentResetContext } from "./AgentSlot";
import { clearChat } from "./chatResume";
import { STARTUP_GREETING } from "./startupGreeting";

// The agent column of the standard agent-run page: header, the Now line, starter or chat turns, a footer (chips), and the composer. It is presentational
// and slot-based so a lab keeps everything its own column had: it passes what its engine produced and its own pieces, nothing here decides anything.
//
//   agent      { initials, name, actingFor }        header line "<name> acting for <actingFor>"
//   status     "idle"|"ready"|"running"|"waiting"|"held"|"handoff"|"done"|"refused"   the tag in the header (a word, never colour alone)
//   now        nowOf(live) from ./nowLine.js, or null  the Now line: one sentence of what the run is doing, read from the hops
//   beat       node, usually <Beat>                  docked above Now and the composer; Send/Run wait until this approval closes
//   starter    node, or { title, blurb, greeting? }  shown until the first turn. Omitted and object
//              starters use the standard greeting; greeting: false retains title. A custom node owns its greeting.
//   turns      array, and renderTurn(turn) => <li>  the lab's own turn (its replies, hand-off cards, notes); default: one You / AI exchange
//              default turn fields: { id, you, who, text, outcome, working, workingNode, extra, governance, call, steps }   governance = governanceOf(hops)
//              steps = this turn's own hops, listed inside the reply (TurnSteps.jsx): the working turn takes the live reveal (live.shown, so it grows);
//              a finished turn keeps the hops it was given when it ended, never a later run's
//              call { hop, hops } is the turn's own tool dispatch + same run (never the selected inspector's record)
//   scrollKey  anything that changes when the newest turn changes (smart scroll)
//   chips      { label, items: [{ id, text, onPick, pressed, stops?, outcome? }], tryNext?: false, nextLabel?, stopsLabel? }   "What to type" chips, or use cases
//   picker     { heading, label, groups: [{ label, items: [{ id, text, title?, testId?, onPick }] }] }   "What to type" as a drop-down (owner amendment 2) above
//              the composer, one <optgroup> per group (e.g. "Runs here" / "Opens its own app"). By default choosing an option calls onPick() (it sends, like a chip click).
//              Opt-in fillInput: true puts the words in the composer's input, where the visitor sees them land, then submits that form
//              (owner 2026-12-08: fill and send); add picker.fillOnly: true to keep that draft unsent. Editing or clearing the input first calls the send off, and onPick() is not called. In either mode the select returns to its heading
//              and the composer gets focus. Locked while the agent works. A prompt already used reads "· tried".
//   foot       node                                  the lab's own footer (replaces chips), e.g. a "no demo pack yet" note
//   composer   { kind: "chat", onSubmit(text), running, maxLength, placeholder }          free text + Send (uncontrolled; Enter or Send)
//   composer.actions  a native button rendered beside Send; the kit disables it while the composer is busy or held
//              { kind: "chat", value, onChange, onSubmit(), running, placeholder }       controlled
//              { kind: "run", onSubmit(), running, disabled, disabledReason, label }      one Run button (testers and tools with no agent); say WHY it is off in disabledReason
//   composer.multiLine  opt-in three-row textarea beside Send; Enter sends, Shift+Enter adds a newline (default one-line input)
//   composer.inputId  the input's id (default "composer-input"); give each column its own when a page has two
//   composer.pickerRef  receives { fill(text, fillOnly) }; picker.fillInput calls it, putting a chosen prompt in the input and then sending it
//   onStartOver, denyHeld, heldAt   Start over (criterion 25); AgentRunLayout's props win. See AgentRunLayout.jsx.
//   renderTurn(turn, { showSteps, thinking, stepsNode, mark })  a lab's own turn (kit round 6): the column decides, the turn only draws.
//              showSteps  "Show each step" is on; thinking  this turn is still working (its run pending or still being revealed): hold the
//              reply back; stepsNode  what goes at the top of the turn body (TurnSteps, the "N steps hidden" note, or nothing in the consumer
//              views); mark  the agent's avatar, the Ping mark, dancing while thinking. A lab's reply card (the turn's `extra`) still renders.
//   live       the lab's useRevealedHops result: while it plays, the newest turn counts as working (the reply waits for the reveal)
//   panel      the planned control panel (criterion 29.10, build plan P5): a slot in the dock above the chips and the composer; Start over never resets it
// Consumer views (criterion 29, inside ConsumerViews): the consumer greeting replaces the starter, and no outcome tag, status tag, Now line,
// "N steps hidden" note or See evidence line is drawn. The details page is unchanged.
//
// Every agent has these (owner 2026-11-28, "all agents"; each is built in, a lab only feeds it data):
//   1. Up / Down arrow in the input walks the prompts the visitor used before (history = composer.history, else the turns' you / said); Down past the
//      newest restores the half-typed draft. Typing leaves the walk. No modifier keys.
//   2. composer.suggestions { label, items: [{ id, text }] }: a drop-down of the possible prompts for the use case just selected; choosing one fills the
//      input (it does not send), so the visitor can edit it, then Enter.
//   3. The dancing Ping mark while the agent works (a turn with working: true).
//   4. The Now line (now): what the run is doing, in one sentence.
//   5. Smart scroll: new turns follow only while the visitor is at the newest end (the newest turn comes into view whole when it fits); otherwise a
//      "N new / Jump to latest" pill. The scroller is a labelled, keyboard-focusable region, and the turn list is a polite live region, so a reply is spoken.
//   6. Try next: a prompt already used drops out of the chips (it comes back with "Show all"); cases that stop (stops / outcome DENY, HOLD) sit in their
//      own group. chips.tryNext === false turns this off (a tester's use cases are run again on purpose). Chat chips are locked while the agent works, and a
//      pick hands keyboard focus to the composer. The lab must clear composer.history on Reset (that is what "tried" means).
//   7. A copy button on every reply, and a governance line under it when the turn carries one.
//   8. A Send / Run button that says why it is unavailable (aria-disabled + aria-describedby), and stays focusable.
const STATUS = {
  idle: ["info", "Ready"], ready: ["info", "Ready"], running: ["info", "Running"], waiting: ["warn", "Waiting for you"], held: ["warn", "Waiting for approval"],
  handoff: ["info", "Ready to hand off"], done: ["ok", "Done"], refused: ["bad", "Refused"],
};
const OUTCOME = { PERMIT: "ok", DENY: "bad", HOLD: "warn" };

// The prompts used before, oldest first, with repeats in a row dropped.
export const historyOf = (composer, turns) =>
  ((composer && composer.history) || turns.map((t) => t.you ?? t.said)).filter((x) => typeof x === "string" && x.trim()).filter((x, i, a) => x !== a[i - 1]);

// "Show each step" off (criterion 25): where the steps were, say in real text how many are hidden. The evidence is unchanged.
export function HiddenSteps({ steps }) {
  const n = (Array.isArray(steps) ? steps : []).filter(Boolean).length;
  if (!n) return null;
  return <p className="turn__hidden-steps" data-testid="steps-hidden">{n === 1 ? "1 step hidden" : `${n} steps hidden. The evidence shows each one.`}</p>;
}

// The agent's avatar everywhere (criterion 29.6): the official Ping mark, still when idle, dancing (ping-spinner.css's keyframes, via consumer.css
// and agent-run.css) while its turn works. It hides itself when branding/ping-logo.png is missing.
export function Mark({ working = false, big = false }) {
  return (
    <span className={`avatar avatar--agent avatar--mark${big ? " avatar--big" : ""}${working ? " is-working" : ""}`} aria-hidden="true" data-testid="agent-mark">
      <img className="avatar__mark" src="branding/ping-logo.png" alt="" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
    </span>
  );
}

// What goes at the top of a turn's body: the steps when "Show each step" is on, else the "N steps hidden" note (details page) or nothing
// (consumer views, criterion 29.6).
export const stepsNodeOf = (steps, showSteps, consumer) => (showSteps ? <TurnSteps steps={steps} /> : consumer ? null : <HiddenSteps steps={steps} />);

function DefaultTurn({ t, newest = false, showSteps = true, thinking = false, consumer = false }) {
  return (
    <li className="turn" data-testid="turn">
      <div className="turn__you">
        <span className="avatar" aria-hidden="true">You</span>
        <p className="turn__said">{t.you}</p>
      </div>
      <div className="turn__agent">
        <Mark working={thinking} />
        <div className="turn__body">
          {stepsNodeOf(t.steps, showSteps, consumer)}
          {thinking ? (t.workingNode || <PingSpinner size={44} label="Working on it…" />) : (
            <div className="turn__answer" data-testid="turn-answer">
              {t.who && <p className="turn__who kicker">{t.who}</p>}
              <p data-testid="turn-answer-text">{t.text}</p>
              <div className="turn__tools">
                {t.outcome && !consumer && <Tag state={OUTCOME[t.outcome] || "info"}>{t.outcome}</Tag>}
                {t.text && <CopyButton text={t.text} label="Copy reply" />}
              </div>
              {!consumer && <ToolCallLine call={t.call} newest={newest} />}
              {t.governance && <p className="turn__gov" data-testid="turn-governance"><span className="turn__gov-k">Governance</span> {t.governance.text}</p>}
            </div>
          )}
          {t.extra}
        </div>
      </div>
    </li>
  );
}

// The agent is busy when the lab says so or any turn is still working. A turn is marked working in the same event as the send, so a second send in the
// same breath is blocked by the next render and cannot start a second run on top of the first.
const busyOf = (composer, turns) => Boolean((composer && composer.running) || turns.some((t) => t && t.working));

const PICK_SEND_MS = 600; // long enough to see the picked words in the input before they go
// Owner 2026-12-10: a pick is typed into the box the way a person would, a few characters at a time (about 1.2s whatever the length),
// then held for PICK_SEND_MS and sent. Reduced motion (or no matchMedia) fills at once.
const TYPE_TICK_MS = 25;
const TYPE_TICKS = 48;
const typesPicks = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === false;

function Composer({ composer, turns, inputRef, promptRevision, resetRevisionRef, restorePromptRef, resetPending, resetPendingRef, consumedPresetId, beatOpen = false, liveHold = false, blockedReason = "", evidenceHold = null, preset = null, onCancelPreset = null }) {
  const hintId = useId();
  const busy = resetPending || preset?.busy || busyOf(composer, turns) || beatOpen || liveHold || Boolean(blockedReason) || Boolean(evidenceHold);
  const [own, setOwn] = useState("");
  const [pos, setPos] = useState(null); // null: a fresh draft; a number: the prompt from history being shown
  const draft = useRef("");
  const form = useRef(null);
  const fillOnly = useRef(false); // the chosen pick's own mode; console presets use the ordinary auto-send fill
  const acceptedRevision = useRef(0); // never decreases during an asynchronous Reset
  const pickerCancel = useRef(null);
  const retainResetPreset = useRef(false);
  const cancelPreset = () => {
    if (resetPendingRef.current && retainResetPreset.current) return;
    retainResetPreset.current = false;
    preset?.cancel?.();
  };
  const [picked, setPicked] = useState(null); // a picked prompt waiting in the input to be sent
  const shown = composer.value !== undefined ? composer.value : own;
  const previousPreset = useRef(null);
  const retainedSendCancelled = useRef(false);
  const failedResetPreset = useRef(null);
  if (resetPending && preset && previousPreset.current !== preset) {
    retainResetPreset.current = true;
    retainedSendCancelled.current = false;
  }
  const presetRef = useRef(preset);
  presetRef.current = preset;
  const typing = useRef(null);
  const typingText = useRef(null);
  const stopTyping = () => { clearTimeout(typing.current); typing.current = null; };
  useEffect(() => {
    if (preset?.failedReset && previousPreset.current !== preset) {
      retainedSendCancelled.current = true;
      retainResetPreset.current = false;
      failedResetPreset.current = preset.id;
    }
    if (resetPending && preset && previousPreset.current !== preset && consumedPresetId.current !== preset.id) {
      retainResetPreset.current = true;
      retainedSendCancelled.current = false;
    }
  }, [resetPending, preset]);
  useEffect(() => {
    if (!onCancelPreset) return undefined;
    onCancelPreset(() => {
      stopTyping(); typingText.current = null; pickerCancel.current?.(); setPicked(null);
      retainedSendCancelled.current = true;
      retainResetPreset.current = false;
      resetPendingRef.current = false;
      presetRef.current?.cancel?.();
    });
    return () => onCancelPreset(null);
  }, [onCancelPreset]);
  // Any editing path cancels automatic Send and can complete the requested words without leaving a half-typed draft.
  const interruptTyping = () => {
    if (!typing.current) return null;
    const requested = typingText.current;
    stopTyping(); typingText.current = null; pickerCancel.current?.(); setPicked(null); preset?.cancel?.();
    return requested;
  };
  useEffect(() => {
    // Releasing Console's pending request also cancels its already filled pick. The picked
    // timer must not restart as an ordinary picker fill when the preset context disappears.
    if (previousPreset.current && !preset) {
      // Reset deliberately retains the filled request until its asynchronous
      // prerequisite resolves. Context removal while locked must not turn it
      // back into an ordinary picker with a fresh Send timer. Context removal
      // during a same-commit unsuccessful completion carries the same ownership.
      if (retainResetPreset.current) { previousPreset.current = preset; return; }
      // Leaving Console during a typewriter fill cancels its Send, not the requested words.
      // A host who supplied fillInput=false animates no text to complete.
      const finished = interruptTyping();
      stopTyping();
      pickerCancel.current?.();
      setPicked(null);
      previousPreset.current.cancel?.();
      if (finished !== null) setText(finished);
    }
    previousPreset.current = preset;
  }, [preset]);
  // Unlock does not mean failure: successful Reset deliberately releases the
  // same retained request. Failed paths dispose of it explicitly before unlock.
  useEffect(() => {
    if (picked === null) return undefined;
    // Reset pauses a retained pick, rather than consuming the request it must
    // visibly refill after the lab clears its draft. Ordinary busy/run behaviour
    // still cancels both the timer and its automatic-Send request.
    // A lab's controlled Reset clears its draft at the successful boundary. That
    // clear is not a visitor edit: retain the request for the refill below.
    if (resetPendingRef.current && retainResetPreset.current) { pickerCancel.current?.(); return undefined; }
    // A visible edit always cancels the picked request, including while Reset is holding it.
    // Otherwise successful Reset would refill the stale preset over the visitor's newer words.
    if (shown !== picked) { pickerCancel.current?.(); setPicked(null); preset?.cancel?.(); return undefined; }
    if (busy || resetPendingRef?.current) {
      pickerCancel.current?.();
      if (!resetPendingRef.current || !retainResetPreset.current) { setPicked(null); preset?.cancel?.(); }
      return undefined;
    }
    // fillOnly is the explicit editable-draft opt-out; ordinary fillInput still uses Send's path and blocks.
    const timer = setTimeout(() => {
      pickerCancel.current = null;
      setPicked(null);
      preset?.done?.();
      if (!fillOnly.current && !composer.preset?.fillOnly && !busy && !resetPendingRef.current && !retainedSendCancelled.current && !preset?.cancelled) form.current?.requestSubmit();
    }, PICK_SEND_MS);
    pickerCancel.current = () => { clearTimeout(timer); pickerCancel.current = null; };
    return () => { pickerCancel.current?.(); preset?.cancel?.(); };
  }, [picked, shown, busy]);
  useEffect(() => {
    if (!composer.pickerRef) return undefined;
    composer.pickerRef.current = {
      fill(value, keepDraft = false) {
        // Only a fresh fill arms its timer; a failed Reset never re-arms it.
        retainedSendCancelled.current = Boolean(presetRef.current?.failedReset || (failedResetPreset.current && !presetRef.current));
        // A preset selected during a Reset remains visible in its pending-fill state;
        // the consumed request is held until deny plus reset has successfully finished.
        retainResetPreset.current = resetPendingRef.current;
        stopTyping(); typingText.current = null; pickerCancel.current?.(); fillOnly.current = keepDraft; setPos(null); draft.current = value;
        // fillOnly is an immediate editable draft, including when a Console preset follows it.
        // Only keepDraft (the lab's onFill) opts out of the ordinary/auto-send typewriter delay.
        if (keepDraft || !typesPicks()) { setText(value); setPicked(value); return; }
        setPicked(null);
        const step = Math.max(1, Math.ceil(value.length / TYPE_TICKS));
        let typed = 0;
        const tick = () => {
          typed = Math.min(value.length, typed + step);
          setText(value.slice(0, typed));
          if (typed < value.length) typing.current = setTimeout(tick, TYPE_TICK_MS);
          else { typing.current = null; typingText.current = null; setPicked(value); }
        };
        typingText.current = value;
        typing.current = setTimeout(tick, TYPE_TICK_MS);
      },
      cancel() { stopTyping(); typingText.current = null; pickerCancel.current?.(); setPos(null); setPicked(null); cancelPreset(); },
      fail() {
        stopTyping(); typingText.current = null; pickerCancel.current?.(); setPicked(null);
        retainedSendCancelled.current = true;
        retainResetPreset.current = false;
        presetRef.current?.cancel?.();
      },
      reset() {
        stopTyping(); typingText.current = null;
        // A retained request is already pinned by its id. A successful Reset
        // clears that id so release can refill it after the lab has cleared state.
        if (retainResetPreset.current) { consumedPresetId.current = null; return true; }
        pickerCancel.current?.(); setPos(null); setPicked(null); cancelPreset();
        return false;
      },
      clear() { stopTyping(); typingText.current = null; pickerCancel.current?.(); setPos(null); setPicked(null); setText(""); },
    };
    return undefined;
  });
  useEffect(() => () => { if (composer.pickerRef) composer.pickerRef.current = null; }, [composer.pickerRef]);
  useEffect(() => stopTyping, []);
  // A run that starts, or an approval that opens, while a pick is still typing calls it off.
  useEffect(() => {
    if (!busy || !typing.current) return;
    // A run or approval cancels automatic Send but still leaves the full requested words editable.
    const finished = interruptTyping();
    if (finished !== null) setText(finished);
  }, [busy]);
  const own_ = useRef(null);
  const input = inputRef || own_;
  const inputId = composer.inputId || "composer-input"; // two agent columns on one page pass different ids
  if (composer.kind === "run") {
    const off = Boolean(busy || composer.disabled);
    const why = busyOf(composer, turns) ? "A run is in progress." : evidenceHold || blockedReason || (beatOpen ? "Respond to the approval request first." : busy ? "A run is in progress." : composer.disabledReason || "Not available right now.");
    return (
      <>
        <button type="button" className="primary agentcol__run" aria-disabled={off ? "true" : undefined} aria-describedby={off ? hintId : undefined}
          onClick={() => { if (!off) composer.onSubmit(); }} data-testid="composer-run">
          {busyOf(composer, turns) ? "Running…" : beatOpen ? "Approval required" : composer.label || "Run"}
        </button>
        <span id={hintId} className="sr-only">{off ? why : ""}</span>
      </>
    );
  }
  const controlled = composer.value !== undefined;
  const text = controlled ? composer.value : own;
  const setText = (v) => controlled ? composer.onChange(v) : setOwn(v);
  const editText = (v) => {
    if (v !== text) {
      acceptedRevision.current = Math.max(acceptedRevision.current, promptRevision.current + 1);
      promptRevision.current = acceptedRevision.current;
      // Only a visible visitor edit enters here; preset fills and history helpers
      // keep their own contracts. Preserve these exact words over a later lab clear.
      resetRevisionRef.current = promptRevision.current;
      restorePromptRef.current = v;
    }
    return setText(v);
  };
  const visitorEdit = (requested, value) => {
    // Cancel the timer synchronously, but leave clearing the half-typed request to
    // the ordinary edit path; a pending fill must never become a visitor revision.
    if (requested === null && typing.current) { stopTyping(); typingText.current = null; pickerCancel.current?.(); setPicked(null); preset?.cancel?.(); }
    setPos(null);
    pickerCancel.current?.();
    setPicked(null);
    presetRef.current?.cancel?.();
    retainedSendCancelled.current = true;
    retainResetPreset.current = false;
    return editText(requested !== null ? requested : value);
  };
  const empty = !String(text).trim();
  const blocked = busy || empty;
  const why = busyOf(composer, turns) ? "The agent is working. Wait for its answer." : evidenceHold || blockedReason || (beatOpen || liveHold ? "Respond to the approval request first." : busy ? "The agent is working. Wait for its answer." : empty ? "Type a message to send." : "");
  const history = historyOf(composer, turns);
  const submit = (e) => {
    if (typing.current) { e.preventDefault(); return; } // a half-typed pick is never sent
    e.preventDefault();
    if (blocked) return;
    setPos(null);
    if (controlled) composer.onSubmit(); else { composer.onSubmit(text); setOwn(""); }
  };
  const keys = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent?.isComposing) return;
    if (composer.multiLine && e.key === "Enter") {
      e.preventDefault();
      submit(e);
      return;
    }
    if (e.key === "ArrowUp" && history.length) {
      e.preventDefault();
      interruptTyping();
      const next = pos == null ? history.length - 1 : Math.max(0, pos - 1);
      if (pos == null) draft.current = text;
      setPos(next); editText(history[next]);
    } else if (e.key === "ArrowDown" && pos != null) {
      e.preventDefault();
      interruptTyping();
      if (pos >= history.length - 1) { setPos(null); editText(draft.current); } else { setPos(pos + 1); editText(history[pos + 1]); }
    }
  };
  const sug = composer.suggestions;
  return (
    <>
      {sug && sug.items && sug.items.length > 0 && (
        <select className="agentcol__suggest" aria-label={sug.label || "Possible prompts for this use case"} value="" data-testid="prompt-suggestions"
          onChange={(e) => { const hit = sug.items.find((i) => String(i.id) === e.target.value); if (hit) { interruptTyping(); setPos(null); editText(hit.text); input.current && input.current.focus(); } }}>
          <option value="" disabled>{sug.label || "Possible prompts for this use case"}</option>
          {sug.items.map((i) => <option key={i.id} value={i.id}>{i.text}</option>)}
        </select>
      )}
      <form ref={form} className={`composer${composer.multiLine ? " composer--multiline" : ""}`} data-preset-pending={preset ? "" : undefined} onSubmit={submit}>
        <label className="sr-only" htmlFor={inputId}>Message the agent</label>
        {composer.multiLine ? <textarea id={inputId} ref={input} value={text} maxLength={composer.maxLength} rows={3} data-testid="composer-input"
          onChange={(e) => { const requested = interruptTyping(); visitorEdit(requested, e.target.value); }} onKeyDown={keys} placeholder={composer.placeholder} /> : <input id={inputId} ref={input} type="text" value={text} maxLength={composer.maxLength} autoComplete="off" data-testid="composer-input"
          onChange={(e) => { const requested = interruptTyping(); visitorEdit(requested, e.target.value); }} onKeyDown={keys} placeholder={composer.placeholder} />}
        {composer.step && <button type="button" className="composer__step" aria-disabled={composer.step.disabled ? "true" : undefined} title={composer.step.title} onClick={(event) => { if (!composer.step.disabled) composer.step.onStep(event); }} data-testid="composer-step">Step</button>}
        <button type="submit" className="primary" aria-disabled={blocked ? "true" : undefined} aria-describedby={blocked ? hintId : undefined} data-testid="composer-send">
          {busyOf(composer, turns) ? "Running…" : beatOpen ? "Approval required" : "Send"}
        </button>
        {composer.actions && cloneElement(composer.actions, {
          // Keep the action focusable so its reason can be read; block the callback, including keyboard-generated clicks, while the composer works.
          disabled: composer.actions.props.disabled,
          "aria-disabled": busy || composer.actions.props.disabled ? "true" : composer.actions.props["aria-disabled"],
          "aria-describedby": busy ? [composer.actions.props["aria-describedby"], hintId].filter(Boolean).join(" ") : composer.actions.props["aria-describedby"],
          onClick: (event) => { if (busy) { event.preventDefault(); return; } composer.actions.props.onClick?.(event); },
        })}
        <span id={hintId} className="sr-only">{blocked ? why : ""}</span>
      </form>
    </>
  );
}

const BROWSE_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);
function Picker({ picker, used, busy, focusInput, fillInput }) {
  const groups = (picker.groups || []).map((g) => ({ ...g, items: (g.items || []).filter((i) => i && i.id != null) })).filter((g) => g.items.length > 0);
  const hintId = useId();
  const lastKey = useRef({ k: "", at: 0 });
  const [pending, setPending] = useState(null); // a prompt reached with the arrow keys on the closed select: nothing is sent until Enter (WCAG 3.2.2: no change of context on input)
  if (!groups.length) return null;
  const seen = new Set(used.map(norm));
  const find = (id) => groups.flatMap((g) => g.items).find((i) => String(i.id) === String(id));
  const send = (hit) => { setPending(null); if (picker.fillInput && hit) { fillInput?.(hit.text); return; } if (hit && typeof hit.onPick === "function") { hit.onPick(); if (focusInput) focusInput(); } };
  const change = (e) => {
    const el = e.target;
    const hit = find(el.value);
    if (busy || !hit) { el.value = ""; setPending(null); return; }
    const k = lastKey.current;
    if (BROWSE_KEYS.has(k.k) && Date.now() - k.at < 200) { setPending(hit.id); return; } // browsing with the arrow keys: say so, send on Enter
    el.value = "";                     // back on the heading, so the same prompt can be picked again
    send(hit);
  };
  const keys = (e) => {
    lastKey.current = { k: e.key, at: Date.now() };
    if (pending == null) return;
    if (e.key === "Enter") { e.preventDefault(); const hit = find(e.target.value); e.target.value = ""; send(hit); }
    else if (e.key === "Escape") { e.preventDefault(); e.target.value = ""; setPending(null); }
  };
  const chosen = pending != null ? find(pending) : null;
  return (
    <div className="wtt__picker" data-testid="what-to-type">
      {picker.heading && <p className="kicker" data-testid="wtt-heading">{picker.heading}</p>}
      <select className="wtt__select" aria-label={picker.label || picker.heading || "What to type"} aria-describedby={chosen ? hintId : undefined} disabled={busy}
        title={busy ? "The agent is working. Wait for its answer." : undefined} defaultValue="" onChange={change} onKeyDown={keys}
        onBlur={(e) => { if (pending != null) { e.target.value = ""; setPending(null); } }} data-testid="wtt-select">
        <option value="" disabled>{picker.label || "Pick a prompt to run"}</option>
        {groups.map((g, gi) => (
          <optgroup key={g.label || gi} label={g.label || ""}>
            {g.items.map((i) => <option key={i.id} value={i.id} title={i.title} data-testid={i.testId}>{i.text}{seen.has(norm(i.text)) ? " · tried" : ""}</option>)}
          </optgroup>
        ))}
      </select>
      <span id={hintId} className="wtt__hint" role="status" data-testid="wtt-hint">{chosen ? `Press Enter to run "${chosen.text}", Escape to cancel.` : ""}</span>
    </div>
  );
}

function Chips({ chips, used, busy, focusInput }) {
  const [showAll, setShowAll] = useState(false);
  const on = chips.tryNext !== false;
  const g = on ? tryNext({ items: chips.items, used, showAll }) : { fresh: chips.items, stops: [], triedCount: 0, allTried: false };
  useEffect(() => { if (!used.length) setShowAll(false); }, [used.length]); // Reset: nothing tried any more, so nothing to show again
  const label = on && g.triedCount > 0 && !showAll ? chips.nextLabel || "Try next" : chips.label;
  const stopsLabel = chips.stopsLabel || "Try a case that stops";
  const toggles = chips.items.some((c) => typeof c.pressed === "boolean"); // use-case style chips are toggles: say pressed or not pressed
  const pick = (c) => () => {
    if (busy) return;                 // a prompt picked mid-run would orphan the turn that is still working
    c.onPick();
    if (focusInput) focusInput();     // the chip may vanish (Try next): keep the keyboard visitor's place
  };
  const chip = (c) => (
    <li key={c.id}>
      <button type="button" className="wtt__chip" aria-pressed={toggles ? (c.pressed ? "true" : "false") : undefined} aria-disabled={busy ? "true" : undefined} onClick={pick(c)}>{c.text}</button>
    </li>
  );
  return (
    <div className="agentcol__foot">
      <p className="kicker" data-testid="wtt-label">{label}</p>
      {g.allTried && <p className="ev-muted" data-testid="wtt-all-tried">You have tried every prompt here.</p>}
      {g.fresh.length > 0 && <ul className="wtt__list" aria-label={label} data-testid="wtt">{g.fresh.map(chip)}</ul>}
      {g.stops.length > 0 && (
        <>
          <p className="wtt__group" data-testid="wtt-stops-label">{stopsLabel}</p>
          <ul className="wtt__list" aria-label={stopsLabel} data-testid="wtt-stops">{g.stops.map(chip)}</ul>
        </>
      )}
      {g.triedCount > 0 && (
        <button type="button" className="agentcol__tried" aria-pressed={showAll ? "true" : "false"} onClick={() => setShowAll((v) => !v)} data-testid="wtt-show-all">
          {`Show all (${g.triedCount} tried)`}
        </button>
      )}
    </div>
  );
}

// Icons for the header tools (criteria 24-25). Start over has its own icon, never the header's Reset the lab icon.
const Icon = ({ d }) => <svg className="agentcol__ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{d}</svg>;
const FLOAT_IC = <><rect x="3" y="7" width="13" height="13" rx="1.5" /><path d="M8 7V5a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-4" /></>;
const POP_IC = <><rect x="3" y="4" width="18" height="16" rx="1.5" /><path d="M3 8h18" /><path d="M11 16l5-5" /><path d="M12 11h4v4" /></>;
const DOCK_IC = <><rect x="3" y="4" width="18" height="16" rx="1.5" /><path d="M9 4v16" /><path d="M17 12h-5" /><path d="M14 9l-3 3 3 3" /></>;
const START_OVER_IC = <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4h4" /><path d="M12 8v4l2.5 1.5" /></>;
const EDGES = ["e", "w", "s", "se", "sw"];
const STORY_WHY = "Not while Story runs. The agent stays in the page until it ends.";
// ConsoleViews supplies its destination through AgentRunLayout placement.

export default function AgentColumn({ agent, status = "ready", now: nowProp, beat, starter: labStarter, turns = [], renderTurn, scrollKey, chips, picker, foot, composer,
  folded: controlledFold, onFold, onAnswer, answerRequest: answerProp = 0, onStartOver: ownStartOver, denyHeld: ownDenyHeld, heldAt: ownHeldAt, live, panel, inputRef: suppliedInputRef }) {
  const foldContext = useAgentFold();
  // Criterion 29: inside ConsumerViews the column is the consumer assistant on the site and the full page (no Now line, no tags, the consumer greeting).
  const cv = useConsumerView();
  const consumer = Boolean(cv && cv.consumer);
  const now = consumer ? null : nowProp;
  const starter = consumer && cv.starter ? cv.starter : labStarter;
  // Criterion 24: where the column sits (dock, float, own window) comes from AgentRunLayout; without it the column is always docked.
  const pl = useAgentPlace();
  const consolePresetContext = useContext(AgentPresetContext);
  // Direct AgentRunLayout consumers supply the request itself; ConsoleViews also
  // supplies its draft publisher beside it. Keep both public provider shapes.
  const consolePreset = consolePresetContext?.request ?? consolePresetContext;
  const onDraftChange = consolePresetContext?.draftChanged;
  const onCancelPreset = consolePresetContext?.cancelPreset;
  const evidenceHold = useContext(AgentHoldContext);
  const finishReset = useContext(AgentResetContext);
  const pendingPreset = pl?.view === "console" ? consolePreset : null;
  const resetPreset = useRef(null); // captured before the lab can synchronously clear its request
  const currentPreset = useRef(pendingPreset);
  currentPreset.current = pendingPreset;
  const floating = pl?.place === "float";
  const inWindow = pl?.place === "window";
  // Inside AgentRunLayout the layout's fold props win over the column's own, as they did when the layout cloned the column.
  if (foldContext.onFold !== undefined) onFold = foldContext.onFold;
  if (onAnswer === undefined) onAnswer = foldContext.onAnswer;
  // Inside AgentRunLayout the Answer request arrives through context, so a lab's own wrapper around this column still gets it.
  const answerRequest = answerProp || foldContext.answerRequest || 0;
  // per lab (criterion 26): the labId the lab gives AgentRunLayout, else the page path's first segment, like the width and steps keys
  const foldKey = labKey("folded", foldContext.labId);
  // The column starts OPEN (standard §1 criterion 20 and the approved mock). Only the visitor's own fold or unfold is remembered
  // per lab: a hold, Answer or Story opens the column for now and leaves that choice as it was.
  const [ownFold, setOwnFold] = useState(() => readPref(foldKey, (v) => v === "true" || v === "false", "false") === "true");
  // Console cannot offer Details' fold rail; show the persistent chat there without overwriting the Details preference.
  const folded = Boolean(foldContext.folded ?? controlledFold ?? ownFold) && pl?.view !== "console" && !floating && !inWindow; // fold only while docked
  const focusFold = useRef(false);
  const setFolded = (next, remember = true) => {
    const value = typeof next === "function" ? next(folded) : next;
    if (remember) { focusFold.current = true; writePref(foldKey, String(value)); }
    setOwnFold(value); onFold?.(value);
  };
  const setFoldedRef = useRef(setFolded);
  setFoldedRef.current = setFolded;
  const root = useRef(null);
  const unfoldButton = useRef(null);
  const docOf = () => root.current?.ownerDocument || document;
  const frame = (fn) => (docOf().defaultView || window).requestAnimationFrame(fn);
  // One React tree wherever the column is drawn (criterion 24 build note): the section is portalled into a host node that
  // sits in the page (in this column's place) or in the agent's own window, so the chat, a draft, a Beat's lock and the run
  // all keep their state when it moves. This effect is first so the column's other effects see it attached.
  const [host] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.className = "agentcol-host";
    el.style.display = "contents";
    return el;
  });
  const home = useRef(null);
  const windowDoc = pl?.windowDoc || null;
  useLayoutEffect(() => {
    const target = windowDoc ? windowDoc.body : home.current;
    if (host && target && host.parentNode !== target) target.appendChild(host);
  }, [windowDoc]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { host?.remove(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (pl) pl.colRef.current = root.current; });
  // The pop-out window carries the consumer skin too (consumer.css is scoped to .ca[data-view]; the window has no such ancestor).
  const skin = cv?.skin || "";
  useLayoutEffect(() => {
    const body = windowDoc?.body;
    if (!body || !skin) return undefined;
    body.classList.add("ca"); body.setAttribute("data-view", skin);
    return () => { body.classList.remove("ca"); body.removeAttribute("data-view"); };
  }, [windowDoc, skin]);
  // Focus after a move: Float -> Put back; Put back -> the float button; pop-out -> the side tab in the page.
  const awayButton = useRef(null);
  const focusN = pl?.focusReq?.n || 0;
  useLayoutEffect(() => {
    if (!pl || !focusN) return;
    const t = pl.focusReq.target;
    const el = t === "away" ? awayButton.current : root.current?.querySelector(t === "putback" ? '[data-testid="agent-putback"]' : '[data-testid="agent-float"]');
    el?.focus({ preventScroll: true });
  }, [focusN]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = Boolean(beat || now?.state === "held" || turns.some((turn) => turn?.extra));
  const held = status === "held" || status === "waiting" || pending;
  const pendingFocus = useRef(false);
  useEffect(() => { if (held && folded) { pendingFocus.current = true; setFolded(false, false); } }, [held]);
  useLayoutEffect(() => {
    if (folded) {
      const active = docOf().activeElement;
      if (root.current?.contains(active) || active === docOf().body) unfoldButton.current?.focus({ preventScroll: true });
    } else if (pending && pendingFocus.current) { focusBeat(); pendingFocus.current = false; }
    else if (focusFold.current) root.current?.querySelector(".agentcol__fold")?.focus({ preventScroll: true });
    focusFold.current = false;
  }, [folded, pending]);
  // A person's decision gets focus as a whole CARD, never its Approve button: one Enter must not approve (review of #856).
  // The card is read first; Tab then reaches Approve and Deny.
  // The live card: the docked Beat first, then an approval in the newest turn, then the last one on the page (never an older,
  // already answered card higher up the conversation).
  const focusBeat = () => {
    const box = root.current;
    const cards = box ? [...box.querySelectorAll('.approval:not([hidden]), [data-testid="approval"]:not([hidden])')] : [];
    const target = box?.querySelector(".agentcol__beat .beat:not([hidden])") || box?.querySelector('.turn:last-child :is(.approval, [data-testid="approval"]):not([hidden])') || cards[cards.length - 1] || box?.querySelector(".beat:not([hidden])");
    if (!target) return;
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus();
  };
  // Act on an Answer pressed after this column mounted, never on an earlier one (a remounted column must not grab focus).
  const answered = useRef(answerRequest);
  useEffect(() => {
    if (!answerRequest || answerRequest === answered.current) return;
    answered.current = answerRequest;
    setFolded(false, false);
    frame(focusBeat);
  }, [answerRequest]);
  // Story opens the agent (with or without a full-screen view); it does not move focus.
  // A take ("agent-run:take", dispatched by a lab's video/take.py) opens it and turns steps on the same way (criterion 24).
  useEffect(() => {
    const story = (event) => { setStoryOn(Boolean(event.detail?.on)); if (event.detail?.on) setFoldedRef.current(false, false); };
    const take = (event) => { setTakeOn(Boolean(event.detail?.on)); if (event.detail?.on) setFoldedRef.current(false, false); };
    window.addEventListener("story:view", story);
    window.addEventListener("agent-run:take", take);
    return () => { window.removeEventListener("story:view", story); window.removeEventListener("agent-run:take", take); };
  }, []);
  const openHeld = () => { if (foldContext.onAnswer) foldContext.onAnswer(); else { setFolded(false, false); onAnswer?.(); frame(focusBeat); } };
  const [state, label] = STATUS[status] || STATUS.ready;
  const box = useRef(null);
  const follow = useRef(true);       // the visitor is parked at the newest end
  const prevLen = useRef(turns.length);
  const seen = useRef(turns.length);  // how many turns the visitor has had in view
  const [missed, setMissed] = useState(0);
  const [behind, setBehind] = useState(false);
  const [arrivals, setArrivals] = useState(0); // replies that landed while the visitor was away: the announcement text changes with each, so each is spoken
  const newestTop = (b) => { const last = b.querySelector(".turn:last-child"); return last ? last.offsetTop - b.offsetTop : null; };
  // The newest turn comes into view so the part the visitor needs is on screen: an approval card first (it asks for a decision), else the whole turn when
  // it fits, else the approval card (it asks for a decision), else the whole reply (they know what they asked), else it is read from its top. Never scrollIntoView: that would scroll the page too.
  const toNewest = (b) => {
    const last = b.querySelector(".turn:last-child");
    if (!last) { b.scrollTop = b.scrollHeight; return; }
    const room = b.clientHeight;
    const top = last.offsetTop - b.offsetTop;
    const bottomAt = (el) => Math.max(0, el.offsetTop - b.offsetTop + el.offsetHeight + 8 - room);
    const approval = last.querySelector(".approval");
    const reply = last.querySelector(".turn__agent");
    if (last.offsetHeight + 16 <= room) b.scrollTop = Math.max(0, top + last.offsetHeight + 8 - room);   // the whole turn fits: show it whole (its copy row, governance line, See evidence)
    else if (approval && approval.offsetHeight + 16 <= room) b.scrollTop = bottomAt(approval);          // too tall for that: the approval card asks for a decision, so it is whole
    else if (reply && reply.offsetHeight + 16 <= room) b.scrollTop = bottomAt(reply);
    else b.scrollTop = Math.max(0, top - 8);
    keepInWindow(b);
  };
  // The tall column (owner amendment 3) is taller than the window, and its dock is pinned to the window's bottom edge, so the newest turn can sit below the fold
  // or behind the dock even when it is at the end of its own scroller. Bring it above the dock by scrolling the PAGE the little that is needed (never so far that
  // the top of the turn leaves the window). Only where the column is taller than the window; nothing moves when the turn is already in view.
  // Criterion 26 (owner, 2026-12-06): not while a run is still revealing steps; the page stays put so the Evidence views beside the chat stay in view as they fill in.
  const keepInWindow = (b) => {
    // An embedded Console has a bounded local transcript and a flow-positioned
    // dock, not the tall column's sticky dock. Moving the page here hides its
    // introductory content after a restored run or payload-bearing resize.
    if (running.current || b.closest('[data-flow="console"]')) return;
    const last = b.querySelector(".turn:last-child");
    const view = b.ownerDocument?.defaultView; // the agent's own window when it is popped out (criterion 24 build note)
    if (!last || !view) return;
    const r = last.getBoundingClientRect();
    if (!(r.height > 0)) return;
    const dock = b.closest(".agentcol")?.querySelector(".agentcol__dock");
    const floor = Math.min(view.innerHeight, dock ? dock.getBoundingClientRect().top : view.innerHeight);
    const over = r.bottom + 8 - floor;
    if (over > 0 && typeof view.scrollBy === "function") view.scrollBy({ top: Math.min(over, Math.max(0, r.top - 60)), behavior: "auto" });
  };
  // What changes in the newest turn without a new turn: its reply arrives, an approval card appears, a governance line is added, a step is revealed.
  const tail = turns[turns.length - 1];
  const running = useRef(false);
  running.current = Boolean(tail?.working);
  const autoKey = tail ? [tail.working ? 1 : 0, typeof tail.text === "string" ? tail.text.length : 0, tail.extra ? 1 : 0, tail.governance ? 1 : 0,
    Array.isArray(tail.steps) ? tail.steps.length : 0].join(":") : "";
  const onScroll = () => {
    const b = box.current;
    if (!b) return;
    const parked = isParked({ scrollTop: b.scrollTop, clientHeight: b.clientHeight, scrollHeight: b.scrollHeight, newestTop: newestTop(b) });
    follow.current = parked;
    if (parked) { seen.current = turns.length; setMissed(0); setBehind(false); setArrivals(0); }
  };
  useEffect(() => { const view = docOf().defaultView || window; view.addEventListener("resize", onScroll); return () => view.removeEventListener("resize", onScroll); }); // a resize (of the agent's own window, when it has one) can leave the visitor parked: clear a stale pill
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const added = turns.length > prevLen.current;
    prevLen.current = turns.length;
    if (!turns.length) { follow.current = true; seen.current = 0; setMissed(0); setBehind(false); return; }
    const last = turns[turns.length - 1];
    const mine = added && (last.you != null || last.said != null); // a turn carries the visitor's own words
    // A turn the visitor just sent is always brought into view. A reply, or a turn the lab added (a note), that lands while they read an earlier turn is not.
    if (follow.current || mine) { follow.current = true; seen.current = turns.length; toNewest(b); setMissed(0); setBehind(false); }
    else { setMissed(Math.max(0, turns.length - seen.current)); setBehind(true); setArrivals((n) => n + 1); }
  }, [turns.length, scrollKey, autoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const jump = () => {
    const b = box.current;
    if (!b) return;
    follow.current = true; seen.current = turns.length; toNewest(b); setMissed(0); setBehind(false); setArrivals(0);
    const newest = b.querySelector(".turn:last-child");   // focus lands on the newest turn, so the next Tab goes on from there, not back to the oldest reply
    if (newest) { newest.setAttribute("tabindex", "-1"); newest.focus({ preventScroll: true }); } else b.focus({ preventScroll: true });
  };
  // The Now line appears (and the dock changes height) AFTER the reply has been scrolled to, which shrinks the scroller and pushes the newest reply under the dock:
  // follow the scroller's and the dock's size while the visitor is parked at the newest end.
  const turnsLen = useRef(turns.length); turnsLen.current = turns.length;
  useEffect(() => {
    const b = box.current;
    const RO = (b?.ownerDocument?.defaultView || window).ResizeObserver; // the realm the column is drawn in
    if (!b || typeof RO !== "function") return undefined;
    const ro = new RO(() => { if (follow.current && turnsLen.current > 0 && box.current) toNewest(box.current); });
    ro.observe(b);
    const dock = b.closest(".agentcol") && b.closest(".agentcol").querySelector(".agentcol__dock");
    if (dock) ro.observe(dock);
    return () => ro.disconnect();
  }, [windowDoc]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownInputRef = useRef(null);
  const inputRef = suppliedInputRef || ownInputRef;
  // Console's persistent native-DOM portal is not this section's React ancestor.
  // Its selected-Prompt state therefore follows the actual composer through this
  // optional callback, including programmatic fills that do not dispatch input.
  useEffect(() => { onDraftChange?.(inputRef.current?.value); });
  useEffect(() => {
    const input = inputRef.current;
    if (!onDraftChange || !input) return undefined;
    const update = () => onDraftChange(input.value ?? composer?.value);
    input.addEventListener("input", update);
    return () => input.removeEventListener("input", update);
  }, [onDraftChange, inputRef, composer?.kind, composer?.multiLine]);
  const beatDock = useRef(null);
  const hadBeat = useRef(false);
  useEffect(() => {
    const open = Boolean(beat);
    if (open && !hadBeat.current && !beatDock.current?.contains(docOf().activeElement)) beatDock.current?.querySelector(".beat")?.focus({ preventScroll: true });
    else if (!open && hadBeat.current) inputRef.current?.focus({ preventScroll: true });
    hadBeat.current = open;
  }, [Boolean(beat)]);
  const focusInput = () => { if (inputRef.current) inputRef.current.focus(); };
  const fillPicker = useRef(null);
  const fillInput = (text, fillOnly = picker?.fillOnly) => {
    // A picker is before the composer, so on the very first pick its effect has not published
    // the setter yet. Controlled composers already have onChange; fall back to the DOM setter,
    // including React's value tracker and a real input event.
    if (fillPicker.current) fillPicker.current.fill(text, fillOnly);
    else if (composer?.onChange) composer.onChange(text);
    else if (inputRef.current) {
      const proto = Object.getPrototypeOf(inputRef.current);
      const valuePrototype = composer.multiLine ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(valuePrototype, "value") || Object.getOwnPropertyDescriptor(proto, "value");
      desc?.set?.call(inputRef.current, text);
      inputRef.current.dispatchEvent(new Event("input", { bubbles: true }));
    }
    onDraftChange?.(text); // controlled fill and typewriter do not necessarily emit DOM input
    focusInput();
  };
  const consumedPresetId = useRef(null);
  const [resetPending, setResetPending] = useState(false);
  const resetPendingRef = useRef(false);
  const consoleResetPending = Boolean(consolePresetContext?.resetPending);
  // Publish the coordinator's lock before any local Reset effect can finish its phase.
  // Its release is separate from the local deny/Reset completion: the last waiter
  // to settle may never erase the other owner's still-active lock.
  if (consoleResetPending) resetPendingRef.current = true;
  const effectiveResetPending = Boolean(resetPendingRef.current || resetPending || consoleResetPending);
  const lockReset = (locked) => { resetPendingRef.current = locked; setResetPending(locked); };
  useEffect(() => {
    if (pl?.view !== "console" && consolePreset) {
      fillPicker.current?.cancel(); // stop a pending Send but keep the visitor's edited draft
      consolePreset.cancel?.();
      return;
    }
    // Away/modal Reset is blocked. A still-live hold after an unsuccessful Reset
    // likewise cancels its retained request instead of allowing an old approval's Send.
    if (consolePreset?.text && consumedPresetId.current !== consolePreset.id
      && (pl?.view !== "console" || (!resetPendingRef.current && holdLive))) {
      fillPicker.current?.cancel(); // stop a picked timer, but do not discard an unrelated edited draft
      consolePreset.cancel?.();
      return;
    }
    if (!consolePreset?.text || consumedPresetId.current === consolePreset.id) return;
    // Resolve a Console preset in the mounted composer's effect phase only after its host
    // slot has attached. The Composer owns the visible-fill timeout and completion/cancel notice.
    // An interrupted request retains this id even if a busy prop releases its lock before
    // the context clears; it must not refill or re-arm on a later idle render.
    consumedPresetId.current = consolePreset.id;
    // Console presets fill under a Reset lock, but their composer timer may not
    // submit until the complete prerequisite/deny/Reset operation has succeeded.
    // Console presets always auto-send; a fill-only picker choice must not leak into this contract.
    fillInput(consolePreset.text, false);
  }, [consolePreset, pl?.view, effectiveResetPending]); // eslint-disable-line react-hooks/exhaustive-deps -- a request is consumed once, not on every controlled draft render

  // Criterion 25: "Show each step" (remembered per lab; on while Story runs, without overwriting the choice) and Start over.
  const labId = foldContext.labId;
  // Off by default everywhere (criterion 29.7, replacing criterion 25's "on where there is no evidence column"); the visitor's own choice is kept per lab.
  const [ownSteps, setOwnSteps] = useState(() => readJSON(stepsKey(labId), (v) => typeof v === "boolean", false));
  const [storyOn, setStoryOn] = useState(false);
  const [takeOn, setTakeOn] = useState(false);
  const stepsForced = storyOn || takeOn;
  const showSteps = stepsForced || ownSteps;
  const stepsControl = pl?.view !== "console";
  const toggleSteps = () => { if (stepsForced) return; const next = !ownSteps; setOwnSteps(next); writeJSON(stepsKey(labId), next); };
  const startOverFn = foldContext.onStartOver !== undefined ? foldContext.onStartOver : ownStartOver;
  const denyHeldFn = foldContext.denyHeld !== undefined ? foldContext.denyHeld : ownDenyHeld;
  const heldAtName = foldContext.heldAt ?? ownHeldAt;
  const modalWhy = (inWindow && pl?.modalReason) || "";
  const soWhy = typeof startOverFn !== "function" ? "Start over is not available in this lab. Use Reset the lab in the header."
    : modalWhy; // Top Menu Reset also clears an unsent draft before the first turn.
  useEffect(() => { if (soWhy && resetPendingRef.current) { fillPicker.current?.fail?.(); lockReset(false); finishReset?.(true); } }, [soWhy, finishReset]);
  const soHint = useId();
  const [soSaid, setSoSaid] = useState("");
  const [soNote, setSoNote] = useState("");
  const generation = useRef(0);
  const soBusy = useRef(false);
  const promptRevision = useRef(0);
  const resetRevisionRef = useRef(0);
  const restorePromptRef = useRef(null);
  const denyFailed = useRef(false);
  // A docked Beat registers its deny only while its approval is still open (beatHost.js), so a granted or refused card is not a hold.
  const beatDeny = useRef(null);
  const [beatLive, setBeatLive] = useState(false);
  // Criterion 25 (owner 2026-12-08): the Top Menu Reset performs Start over too. The shared
  // top-menu dispatches `lab:top-menu-reset`; a lab that wires `onStartOver` gets the full
  // behavior (held deny first when one is live, generation bump, UI + server conversation),
  // once per click. Other labs' header Reset stays the only reset they need.
  useEffect(() => {
    if (typeof startOverFn !== "function") return undefined;
    const on = () => { startOver(); };
    window.addEventListener("lab:top-menu-reset", on);
    return () => window.removeEventListener("lab:top-menu-reset", on);
  });
  const beatHost = useMemo(() => ({ register(fn) {
    beatDeny.current = fn; setBeatLive(true);
    return () => { if (beatDeny.current === fn) { beatDeny.current = null; setBeatLive(false); } };
  } }), []);
  // A live hold only: an open Beat, the Now line at a hold, or the lab's "held" status. An answered card in an old turn is not one.
  const holdLive = beatLive || now?.state === "held" || status === "held";
  // A failed deny belongs to the hold it failed on: when that hold ends, the next one is denied first again.
  useEffect(() => { if (!holdLive) denyFailed.current = false; }, [holdLive]);
  const lastLen = useRef(turns.length);
  useEffect(() => { if (turns.length > lastLen.current) setSoNote(""); lastLen.current = turns.length; }, [turns.length]); // the line stays until the next run
  const cancelResetPreset = () => {
    // The composer knows whether this request was picked during Reset. Only its
    // boundary may stop an old timer without cancelling that retained request.
    fillPicker.current?.reset?.();
  };
  const startOver = async () => {
    if (soBusy.current) return;
    if (soWhy) { fillPicker.current?.fail?.(); lockReset(false); finishReset?.(true); return; }
    // Stop the previous fill without deciding the outcome of this lifecycle.
    // Failure cancels its retained request before unlock; success refills it.
    cancelResetPreset();
    // A held call is denied first (owner 2026-12-06), through the docked Beat's own Deny, else the lab's denyHeld. Never approve.
    // With no deny to call, the hold would stay live at the product: that counts as a failed deny, so nothing is cleared.
    soBusy.current = true; // one attempt owns the complete deny + reset operation
    lockReset(true); // synchronous, including Console's first automatic preset
    fillPicker.current?.cancel(); // an accepted Reset stops an automatic Send immediately, even if another preset is picked
    const resetRevision = promptRevision.current;
    resetRevisionRef.current = resetRevision;
    restorePromptRef.current = null;
    resetPreset.current = currentPreset.current;
    const afterFail = denyFailed.current;
    if ((beatDeny.current || now?.state === "held" || status === "held") && !afterFail) {
      const deny = beatDeny.current || denyHeldFn;
      let result = false;
      if (typeof deny === "function") {
        try { result = await deny(); } catch { result = false; }
      }
      if (result === BUSY) { soBusy.current = false; fillPicker.current?.fail?.(); lockReset(false); finishReset?.(true); setSoNote("An answer to the approval is still on its way. Press Start over again when it has finished."); return; }
      if (result === false) {
        soBusy.current = false;
        fillPicker.current?.fail?.();
        lockReset(false);
        finishReset?.(true);
        denyFailed.current = true; // a second Start over clears without a second deny
        setSoNote(`The held call could not be denied at ${heldAtName || "the product"}: deny it there.`);
        return;
      }
    }
    denyFailed.current = false;
    if (!afterFail) setSoNote("");
    generation.current += 1;
    let result;
    // Reset now owns the retained request: either deny/Reset failure consumes
    // it below, or a successful Reset clears the same completed draft here.
    try {
      result = startOverFn({ generation: generation.current, story: storyOn });
      if (result && typeof result.then === "function") result = await result;
    } catch { result = false; }
    soBusy.current = false;
    if (result === false) {
      fillPicker.current?.fail?.();
      lockReset(false);
      finishReset?.(true);
      return; // a failed lab reset preserves every view and its draft together
    }
    clearChat(labId); // criterion 29.9: the stored chat goes with the conversation
    if (!pl?.view) window.dispatchEvent(new CustomEvent("lab:top-menu-reset-succeeded"));
    const retained = fillPicker.current?.reset() === true;
    if (retained) {
      // The host has already supplied its latest controlled value. A preset picked
      // during Reset arrives after resetPreset was captured, so read the live request.
      const request = currentPreset.current;
      // A consumed request may already have left the controlled Context. Only a
      // still-supplied text request may be refilled; never type an undefined value.
      if (typeof request?.text === "string") {
        if (consumedPresetId.current === null) consumedPresetId.current = request.id;
        fillInput(request.text, false);
        request.done?.();
      }
    }
    if (!retained) resetPreset.current?.cancel?.();
    // Text entered during a pending reset is a newer revision: leave it in the composer.
    // A preset chosen during Reset is newer work too; it is refilled after release.
    if (promptRevision.current === resetRevision && !retained) fillPicker.current?.clear();
    // A lab's successful controlled Reset commonly clears the draft synchronously.
    // Restore only a visitor's newer edit at that boundary, never the stale preset.
    if (promptRevision.current > resetRevision) fillPicker.current?.fill?.(restorePromptRef.current ?? composer?.value ?? "", true);
    resetRevisionRef.current = promptRevision.current;
    restorePromptRef.current = null;
    lockReset(false);
    finishReset?.();
    setSoSaid((said) => (said === "Started over" ? "Started over." : "Started over"));
    inputRef.current?.focus({ preventScroll: true });
  };

  const start = !turns.length;
  const used = historyOf(composer, turns);
  const promptsBusy = resetPending || (composer && composer.kind !== "run" ? busyOf(composer, turns) || Boolean(beat) : Boolean(beat)) || Boolean(modalWhy) || Boolean(evidenceHold);
  const place = pl?.place || "dock";
  const rect = floating ? pl.rect : null;
  const tool = (testId, label, icon, onClick) => (
    <button type="button" className="agentcol__tool" aria-label={label} title={label} aria-disabled={pl.story ? "true" : undefined} aria-describedby={pl.story ? `${soHint}-story` : undefined}
      onClick={() => { if (!pl.story) onClick(); }} data-testid={testId}><Icon d={icon} /></button>
  );
  const section = (
    <section className={`agentcol ${folded ? "agentcol--folded" : ""}${floating ? " agentcol--floating" : ""}${inWindow ? " agentcol--window" : ""}${showSteps ? "" : " agentcol--result-only"}`} aria-label="Agent" ref={root} hidden={folded} data-testid="agent-column" data-talking={turns.length ? "true" : undefined}
      data-place={pl ? place : undefined} style={rect ? { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` } : undefined}>
      <header className="agentcol__head" data-testid="agent-head" onPointerDown={pl ? (e) => pl.headerDown(e) : undefined}
        onDoubleClick={floating ? (e) => { if (!e.target.closest?.("button, a, input, select, label")) pl.dock(); } : undefined}>
        <Mark working={busyOf(composer, turns) || Boolean(live?.playing)} />
        <p className="agentcol__who"><b>{agent.name || "agent"}</b>{agent.actingFor ? <> acting for {agent.actingFor}</> : null}</p>
        {!consumer && pl?.view !== "console" && <Tag state={state} testId="agent-status">{label}</Tag>}
        {pl && pl.detailsView && place === "dock" && pl.wide && (
          <span className="agentcol__tools" role="group" aria-label="Where the agent sits">
            {tool("agent-float", "Float the agent over the page", FLOAT_IC, () => pl.float())}
            {tool("agent-popout", "Open the agent in its own window", POP_IC, () => pl.popOut())}
            <span id={`${soHint}-story`} className="sr-only">{pl.story ? STORY_WHY : ""}</span>
          </span>
        )}
        {pl && place !== "dock" && (
          <button type="button" className="agentcol__putback" aria-label="Put the agent back in the page" onClick={() => pl.dock()} data-testid="agent-putback"><Icon d={DOCK_IC} /><span>Put back</span></button>
        )}
        {place === "dock" && <button type="button" className="agentcol__fold" aria-label="Fold the agent" aria-expanded="true" onClick={() => setFolded(true)}>‹</button>}
      </header>
      {/* criteria 24-25: steps or result only, and Start over; both stay usable while a beat is open */}
      <div className="agentcol__controls">
        {/* Owner 2026-12-08: no separate Start over button — the Top Menu Reset starts over in
            every wired chat (criterion 25). The Start over handler (above) still serves the
            bridge event; soHint only stays as the sr-only explanation of that path. */}
        <span id={soHint} className="sr-only">{soWhy}</span>
        {stepsControl && <label className="agentcol__switch">
          <input type="checkbox" role="switch" checked={showSteps} onChange={toggleSteps} aria-disabled={stepsForced ? "true" : undefined} data-testid="steps-switch" />
          <span className="agentcol__track" aria-hidden="true" />
          <span>Show each step</span>
        </label>}
      </div>
      <span className="sr-only" role="status" data-testid="start-over-announce">{soSaid}</span>
      {soNote && <p className="agentcol__note notice" data-tone="warn" role="status" data-testid="start-over-note"><span className="notice__body">{soNote}</span></p>}
      {floating && EDGES.map((d) => <span key={d} className="agentcol__edge" data-edge={d} aria-hidden="true" onPointerDown={(e) => pl.edgeDown(e, d)} />)}
      {/* the status region is always mounted, so the first announcement (the text appearing in an existing region) is spoken */}
      <span className="sr-only" role="status" data-testid="now-announce">{now ? now.announce : ""}</span>
      {/* The Now line shares the dock with the approval, prompts and composer, so the chat never ends under them. */}
      <div className="agentcol__body">
        <div className="agentcol__scroll" ref={box} role="region" aria-label="Conversation, scrollable" tabIndex={0} onScroll={onScroll} data-testid="conversation">
          {start ? (
            !starter || (Object.getPrototypeOf(Object(starter)) === Object.prototype && !isValidElement(starter) && starter.$$typeof !== Symbol.for("react.portal")) ? (
              <div className="starters" data-testid="starters">
                <Mark big />
                <h2 className="starters__title"><span className="step-num" aria-hidden="true">1</span>{starter?.greeting === false ? starter.title : STARTUP_GREETING}</h2>
                {starter?.blurb && <p className="ev-muted">{starter.blurb}</p>}
              </div>
            ) : starter
          ) : (
            <ol className="turns" aria-label="Conversation" aria-live="polite" aria-relevant="additions" data-testid="turns">
              {turns.map((t, index) => {
                // Kit round 6 (item 11): the column owns the working state. The newest turn works while its run is pending or still being revealed.
                const newest = index === turns.length - 1;
                const thinking = Boolean(t && t.working) || (newest && Boolean(live?.playing));
                if (!renderTurn) return <DefaultTurn key={t.id} t={t} newest={newest} showSteps={showSteps} thinking={thinking} consumer={consumer} />;
                return renderTurn(t, { showSteps, thinking, stepsNode: stepsNodeOf(t.steps, showSteps, consumer), mark: <Mark working={thinking} />, consumer });
              })}
            </ol>
          )}
        </div>
      </div>
      {/* the foot (chips or the lab's note), the picker and the composer sit in one dock, pinned to the window's bottom edge on the tall column, so none can cover another */}
      <div className="agentcol__dock">
        {beat && <div className="agentcol__beat" ref={beatDock}><BeatHost.Provider value={beatHost}>{beat}</BeatHost.Provider></div>}
        {now && <p className="agentcol__now now" data-state={now.state} data-testid="now-line"><span className="agentcol__now-k">{now.word}</span> <span>{now.text}</span></p>}
        <span className="sr-only" role="status" data-testid="jump-announce">{missed > 0 || behind ? `New reply${arrivals > 1 ? ` (${arrivals})` : ""}. Jump to latest is available.` : ""}</span>
        {(missed > 0 || behind) && (
          <button type="button" className="agentcol__jump" onClick={jump} data-testid="jump-latest">{missed > 0 ? `${missed} new` : "New reply"} · Jump to latest</button>
        )}
        {panel && <div className="agentcol__panel" data-testid="agent-panel-slot">{panel}</div>}
        {foot ? <div className="agentcol__foot">{foot}</div> : chips && chips.items.length > 0 && <Chips chips={chips} used={used} busy={promptsBusy} focusInput={composer && composer.kind !== "run" ? focusInput : null} />}
        {picker && <Picker picker={picker} used={used} busy={promptsBusy} focusInput={composer && composer.kind !== "run" ? focusInput : null} fillInput={fillInput} />}
        {composer && <div className="agentcol__compose"><Composer composer={{ ...composer, pickerRef: fillPicker }} turns={turns} inputRef={inputRef} promptRevision={promptRevision} resetRevisionRef={resetRevisionRef} restorePromptRef={restorePromptRef} resetPending={effectiveResetPending} resetPendingRef={resetPendingRef} consumedPresetId={consumedPresetId} beatOpen={Boolean(beat)} liveHold={holdLive} blockedReason={modalWhy} evidenceHold={evidenceHold?.reason} preset={pendingPreset} onCancelPreset={onCancelPreset} /></div>}
      </div>
    </section>
  );
  return (
    <>
    {folded && <div className="agentcol-fold" data-testid="agent-fold"><button ref={unfoldButton} type="button" aria-expanded="false" aria-label={`Show the agent — ${agent?.name || "agent"}`} onClick={() => held ? openHeld() : setFolded(false)}><span aria-hidden="true">›</span> <span className="agentcol-fold__word">Show the agent</span> <span>{agent?.name || "Agent"}</span><Tag state={state}>{label}</Tag>{held && <span>Answer needed</span>}</button></div>}
    {pl && place !== "dock" && (
      <div className="agentcol-away" data-testid="agent-away" hidden={pl.dragging}>
        <button ref={awayButton} type="button" aria-label={`Put the agent back. ${held ? "Held" : label}. ${agent?.name || "Agent"}`} onClick={() => pl.dock()}>
          <Tag state={held ? "warn" : state}>{held ? "Held" : label}</Tag>
          <span className="agentcol-away__where">{inWindow ? "In its own window" : "Floating"}</span>
          <span>Put it back</span>
          <span className="agentcol-away__name">{agent?.name || "Agent"}</span>
        </button>
      </div>
    )}
    <div className="agentcol-home" ref={home} style={{ display: "contents" }} />
    {host ? createPortal(section, host) : section}
    </>
  );
}

