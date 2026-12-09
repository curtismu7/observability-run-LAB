import { useContext, useEffect, useId, useRef, useState } from "react";
import ErrorBoundary from "../error-boundary/ErrorBoundary";
import { BUSY, BeatHost } from "./beatHost";

export const DEFAULT_BEAT_STEPS = ["Request", "Policy", "Human", "Receipt", "Executed"];

const errorText = (value) => {
  const text = value && typeof value.message === "string" ? value.message.trim() : "";
  return `${text || "The server did not accept the response."} Try again.`;
};

const CLOSED = new Set(["granted", "refused", "done", "blocked", "denied", "approved", "expired", "lapsed"]);
const secondsAt = (expiresAt) => Math.max(0, Math.ceil((Number(expiresAt) - Date.now()) / 1000));
const formatSeconds = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

// A lab owns the workflow. The Beat only owns its presentation, countdown and the
// safety of the supplied Promise calls. Reject, throw or resolve false when an
// answer was not accepted; resolving means the lab accepted that answer.
export default function Beat(props) {
  return (
    <ErrorBoundary resetKey={props.generation} testId="beat-crash" message="This approval card could not be drawn. The rest of the lab still works.">
      <BeatContent {...props} />
    </ErrorBoundary>
  );
}

function BeatContent({
  title,
  actions,
  children,
  expiresAt,
  steps = DEFAULT_BEAT_STEPS,
  phase = "pending",
  currentStep,
  receipt,
  misuse,
  onApprove,
  onDeny,
  onRespond,
  onExpire,
  onPoll,
  generation = 0,
  initialFocus = true,
}) {
  const titleId = `beat-t-${useId().replace(/:/g, "")}`;
  const [remaining, setRemaining] = useState(() => secondsAt(expiresAt));
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const card = useRef(null);
  const pending = useRef(false);
  const answeredRef = useRef(false);
  const focusedOnce = useRef(false);
  const active = useRef({ generation, call: 0 });
  const mounted = useRef(true);
  const firstPhase = useRef(true);
  const announcedLapse = useRef(false);

  if (active.current.generation !== generation) {
    active.current = { generation, call: active.current.call + 1 };
    answeredRef.current = false;
  }

  useEffect(() => {
    pending.current = false;
    answeredRef.current = false;
    focusedOnce.current = false;
    firstPhase.current = true;
    setBusy(false);
    setError("");
    setAnnouncement("");
    setExpired(false);
    announcedLapse.current = false;
  }, [generation]);

  useEffect(() => {
    if (expiresAt == null || expired) {
      setRemaining(0);
      return undefined;
    }
    const tick = () => {
      const next = secondsAt(expiresAt);
      setRemaining(next);
      if (!next) setExpired(true);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, expired]);

  useEffect(() => () => { mounted.current = false; }, []);

  useEffect(() => {
    if (firstPhase.current) {
      firstPhase.current = false;
      return;
    }
    // the card's own document: in the agent's own window (criterion 24) the page's activeElement is not the visitor's focus
    if (!focusedOnce.current && initialFocus && !card.current?.contains((card.current?.ownerDocument || document).activeElement)) card.current?.focus({ preventScroll: true });
    focusedOnce.current = true;
    setAnnouncement(phase ? `${phase}: ${typeof title === "string" ? title : "Approval state changed"}` : "");
  }, [phase]);

  // Resolves true when the lab accepted the answer, false when it failed or was refused (Start over reads it: criterion 25).
  const run = (callback) => {
    if (pending.current || typeof callback !== "function") return Promise.resolve(false);
    const call = active.current.call;
    const thisGeneration = generation;
    const currentCall = () => mounted.current && active.current.generation === thisGeneration;
    pending.current = true;
    setBusy(true);
    setError("");
    const unlock = () => {
      if (!currentCall() || active.current.call !== call) return;
      pending.current = false;
      setBusy(false);
    };
    const fail = (reason) => {
      unlock();
      setError(errorText(reason));
      setAnnouncement(`Action failed: ${errorText(reason)}`);
    };
    return new Promise((settle) => {
      try {
        Promise.resolve(callback(currentCall)).then((result) => {
          if (result === false) throw new Error("The server did not accept the response.");
          unlock();
          settle(true);
        }).catch((reason) => {
          if (currentCall() && active.current.call === call) fail(reason);
          settle(false);
        });
      } catch (reason) {
        fail(reason);
        settle(false);
      }
    });
  };

  // Start over (criterion 25) denies through this card, so a failed deny leaves it pending with its reason and Try again.
  const host = useContext(BeatHost);
  const denyNow = useRef(null);
  denyNow.current = onDeny ? () => (pending.current ? Promise.resolve(BUSY) : run(onDeny)) : null;

  const approve = () => {
    if (answeredRef.current && onPoll) {
      run(onPoll);
      return;
    }
    const callback = onApprove || onRespond;
    if (!callback) return;
    run(async (currentCall) => {
      const result = await callback();
      if (!currentCall()) return undefined;
      if (result === false) return false;
      // Latch before polling: a failed poll must never answer the same push twice.
      answeredRef.current = true;
      return onPoll ? onPoll() : result;
    });
  };

  const lapsed = expired || (expiresAt != null && remaining === 0);
  // Registered only while the approval is open: a granted, refused or lapsed card is no longer a hold to deny.
  const open = Boolean(onDeny) && !lapsed && !CLOSED.has(phase);
  useEffect(() => (host && open ? host.register(() => (denyNow.current ? denyNow.current() : Promise.resolve(false))) : undefined), [host, open]);
  useEffect(() => {
    if (lapsed && !announcedLapse.current) {
      announcedLapse.current = true;
      setAnnouncement("Lapsed. The approval is no longer open.");
    } else if (!lapsed) announcedLapse.current = false;
  }, [lapsed]);
  const status = lapsed ? "Lapsed" : phase;
  const actionButton = (id, text, callback, className = "") => (
    <button type="button" className={className || undefined} aria-disabled={busy ? "true" : undefined} onClick={callback} data-testid={`beat-${id}`}>
      {text}
    </button>
  );

  return (
    <section className="beat" ref={card} tabIndex={-1} aria-labelledby={titleId} data-phase={phase} data-testid="beat">
      <span className="sr-only" role="status" data-testid="beat-announce">{announcement}</span>
      <div className="beat__head">
        <h3 className="beat__title" id={titleId}>{title}</h3>
        {status && !lapsed && <span className="chip" data-tone={phase === "pending" ? "wait" : phase === "granted" || phase === "done" ? "ok" : phase === "refused" || phase === "blocked" ? "deny" : "neutral"}>{status}</span>}
      </div>
      {steps.length > 0 && (
        <ol className="chiprow" aria-label="Approval progress">
          {steps.map((step, index) => {
            const label = typeof step === "string" ? step : step.label;
            const current = index === Math.max(0, Math.min(steps.length - 1, currentStep ?? 2));
            return <li className="chip" data-tone={current ? "wait" : "neutral"} aria-current={current ? "step" : undefined} key={typeof step === "string" ? step : step.id || label}>{label}</li>;
          })}
        </ol>
      )}
      {children}
      {receipt}
      {expiresAt != null && !lapsed && <p>Time remaining <span className="beat__count" data-testid="beat-countdown">{formatSeconds(remaining)}</span></p>}
      {lapsed && <span className="chip" data-tone="wait">Lapsed</span>}
      {error && <div className="notice" data-tone="error" role="alert" data-testid="beat-error"><span className="notice__body">{error}</span></div>}
      {actions !== undefined ? actions : (onApprove || onDeny || onRespond || onExpire) && (
        <div className="beat__actions">
          {onApprove && actionButton("approve", "Approve", approve, "primary")}
          {!onApprove && onRespond && actionButton("respond", "Respond", approve)}
          {onDeny && actionButton("deny", "Deny", () => run(onDeny), "danger")}
          {onExpire && actionButton("expire", "Let it expire", () => run(async (currentCall) => {
            const result = await onExpire();
            if (!currentCall()) return undefined;
            if (result === false) return false;
            setExpired(true);
            setAnnouncement("Lapsed. The approval is no longer open.");
            return result;
          }), "quiet")}
        </div>
      )}
      {misuse}
    </section>
  );
}
