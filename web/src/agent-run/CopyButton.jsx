import { useEffect, useRef, useState } from "react";

// The copy button (promoted from pf-array-claims-LAB's copyButton.jsx, which MintPanel and RunResult share): Copy, then Copied for a moment.
// Additions: a visible "Not copied" when the browser has no clipboard (the original failed silently), a timer cleanup so nothing sets state after
// the button is gone, and a polite status for screen readers. Copy a reply's words only, never a token or a secret.
export default function CopyButton({ text, label = "Copy", title }) {
  const [state, setState] = useState("idle"); // idle | done | failed
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    let next = "done";
    try { await navigator.clipboard.writeText(text); } catch { next = "failed"; }
    setState(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1500);
  };
  return (
    <>
      <button type="button" className="copy-btn" onClick={copy} title={title} data-testid="copy-btn">{state === "done" ? "Copied" : state === "failed" ? "Not copied" : label}</button>
      <span className="sr-only" role="status">{state === "done" ? "Copied to the clipboard" : state === "failed" ? "Could not copy" : ""}</span>
    </>
  );
}
