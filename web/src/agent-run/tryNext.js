// "Try next" chips (owner 2026-11-28): a prompt the visitor has already used drops out of the suggestions so the list always points at something new,
// and the cases that end in a refusal or a hold sit in their own group, so a refusal is a deliberate demo path. Nothing is lost: the visitor can
// always bring the tried prompts back (showAll).
//   items: [{ id, text, onPick, pressed, stops?, outcome? }]     stops: true (or outcome "DENY" / "HOLD" / "REFUSED") puts it in the "stops" group
//   used:  the prompts used so far (the history); compared by their words, ignoring case and spacing
export const norm = (s) => String(s == null ? "" : s).trim().replace(/\s+/g, " ").toLowerCase();
export const stopsOf = (i) => i.stops ?? ["DENY", "HOLD", "REFUSED"].includes(String(i.outcome || "").toUpperCase());

export function tryNext({ items = [], used = [], showAll = false }) {
  const seen = new Set(used.map(norm));
  const tried = (i) => seen.has(norm(i.text));
  const visible = showAll ? items : items.filter((i) => !tried(i));
  return {
    fresh: visible.filter((i) => !stopsOf(i)),
    stops: visible.filter(stopsOf),
    triedCount: items.filter(tried).length,
    allTried: items.length > 0 && !showAll && visible.length === 0,
  };
}
