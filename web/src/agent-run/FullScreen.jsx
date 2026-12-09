import { useLayoutEffect, useRef } from "react";

const FOCUS = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
const supportsNativeInert = () => typeof document.createElement("div").inert === "boolean";
const blocked = (node) => {
  const native = supportsNativeInert();
  for (let current = node; current; current = current.parentElement) {
    if (current.hidden || (native ? current.inert : current.hasAttribute("inert"))) return true;
  }
  return false;
};
const usable = (node) => !blocked(node) && node.getAttribute("aria-hidden") !== "true";

// Expand an already-mounted view; no portal, remount or browser Fullscreen API. The frame traps focus and applies
// inert to actual sibling branches. Where inert is unsupported, the same branch exclusion is enforced on focus/click.
export default function FullScreen({ children, label, onClose, onStoryStart, waiting = false, onAnswer, className = "", open = true, returnFocusRef, modal = false }) {
  const root = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  const storyStart = useRef(onStoryStart);
  storyStart.current = onStoryStart;
  const opener = useRef(null);
  if (!open) opener.current = null;
  else if (opener.current === null && typeof document !== "undefined") opener.current = document.activeElement;
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !open) return undefined;
    const returnedTo = opener.current;
    const touched = [];
    let branchParent = node;
    while (branchParent && branchParent !== document.body) {
      for (const branch of branchParent.parentElement.children) {
        if (branch === branchParent || branch.contains(node) || branch.matches('.fd-panel,.fd-backdrop,.story-overlay,.story-bar,.story-proof,[aria-live],[role="status"],[role="alert"]')) continue;
        touched.push({ node: branch, inert: branch.hasAttribute("inert"), aria: branch.getAttribute("aria-hidden") });
        branch.setAttribute("inert", "");
        branch.setAttribute("aria-hidden", "true");
      }
      branchParent = branchParent.parentElement;
    }
    const supportsInert = supportsNativeInert();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focus = () => {
      const first = [...node.querySelectorAll(FOCUS)].find(usable);
      (first || node).focus?.({ preventScroll: true });
    };
    const storyControl = (target) => target?.closest?.(".fd-panel,.fd-backdrop,.story-overlay,.story-bar,.story-proof");
    const contain = (event) => {
      if (node.contains(event.target) || storyControl(event.target)) return;
      event.stopPropagation();
      if (event.type === "focusin") queueMicrotask(() => { if (root.current && !root.current.contains(document.activeElement)) focus(); }); else event.preventDefault();
    };
    const keys = (event) => {
      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        // A closed native <select> cannot tell DOM handlers whether a platform popup is open. A focused
        // select with no expanded state therefore exits; only an explicitly expanded custom control consumes Escape.
        const expanded = event.target.closest?.('[aria-expanded="true"]');
        if (expanded) { event.preventDefault(); event.stopPropagation(); expanded.click(); return; }
        const actorDialog = event.target.closest?.(".fd-panel[role=\"dialog\"]");
        if (actorDialog && actorDialog !== node) return;
        if (event.target.closest?.('[role="dialog"]') && event.target.closest('[role="dialog"]') !== node) return;
        const floatingDialog = [...document.querySelectorAll('.fd-panel[role="dialog"]')].find((dialog) => !node.contains(dialog));
        if (floatingDialog) return; // FloatingDialog's own document listener consumes this first Escape.
        event.preventDefault(); event.stopPropagation(); close.current?.(); return;
      }
      if (event.key !== "Tab") return;
      const nodes = [...node.querySelectorAll(FOCUS)].filter(usable);
      if (!nodes.length) { event.preventDefault(); node.focus(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !node.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    const story = (event) => { if (event.detail?.on) { storyStart.current?.(); close.current?.(); } };
    if (!supportsInert) {
      document.addEventListener("focusin", contain, true);
      document.addEventListener("click", contain, true);
      document.addEventListener("pointerdown", contain, true);
    }
    document.addEventListener("keydown", keys, true);
    window.addEventListener("story:view", story);
    focus();
    return () => {
      if (!supportsInert) {
        document.removeEventListener("focusin", contain, true);
        document.removeEventListener("click", contain, true);
        document.removeEventListener("pointerdown", contain, true);
      }
      document.removeEventListener("keydown", keys, true);
      window.removeEventListener("story:view", story);
      for (const { node: branch, inert, aria } of touched) {
        if (!inert) branch.removeAttribute("inert");
        if (aria == null) branch.removeAttribute("aria-hidden"); else branch.setAttribute("aria-hidden", aria);
      }
      document.body.style.overflow = previousOverflow;
      // An inline opener unmounts with the bar; React commits its replacement after this cleanup.
      queueMicrotask(() => {
        const target = returnFocusRef?.current || returnedTo;
        if (target?.isConnected && !blocked(target)) target.focus?.({ preventScroll: true });
      });
    };
  }, [open]);
  // Standard callers retain their original direct-child structure. Only the Console modal needs a body wrapper.
  // The mounted wrapper never changes identity: the view and the existing Flow reflow survive a toggle.
  return (
    <>
      {open && modal && <div className="console-modal-scrim" aria-hidden="true" />}
      <div ref={root} className={`${open ? `fullscreen ${modal ? "console-modal" : "fullscreen--fixed"} ${className}` : "fullscreen--inline"}`} data-console-modal={open && modal ? "" : undefined} role={open ? "dialog" : undefined} aria-modal={open && modal ? "true" : undefined} aria-label={open ? label : undefined} tabIndex={open ? -1 : undefined}>
        {open && <div className="fullscreen__bar">
          {waiting && <span className="chip" data-tone="wait">Waiting for approval</span>}
          {waiting && onAnswer && <button type="button" onClick={onAnswer}>Answer</button>}
          <button type="button" aria-label={modal ? "Close" : "Exit full screen"} onClick={() => close.current?.()}>{modal ? "Close" : "Exit full screen"}</button>
        </div>}
        {modal ? <div className="console-modal__body">{children}</div> : children}
      </div>
    </>
  );
}
