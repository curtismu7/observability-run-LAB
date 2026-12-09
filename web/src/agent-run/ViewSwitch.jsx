// The consumer view switch (criterion 29.3, handoff 4b): the top menu's one allowlisted extra on a consumer-first lab. ConsumerViews passes it
// to ShellBar as { node: <ViewSwitch .../>, sheet: <ViewSwitch sheet .../> }. A plain bar button (`tbtn`), never red, no new header.
//   details   the details page is on screen: the button reads "Consumer view", else "Show details"
//   onSwitch  fn, called on click
//   sheet     the phone sheet's copy (its own test id)
//   title     optional tooltip (the row copy only)
//   label     optional destination text (Console uses "Console view"); default stays "Consumer view" / "Show details"
export default function ViewSwitch({ details = false, onSwitch, sheet = false, title, label }) {
  return (
    <button type="button" className="tbtn" title={sheet ? undefined : title} onClick={onSwitch} data-top-menu-close={sheet ? true : undefined} data-testid={sheet ? "extra-view-switch-sheet" : "extra-view-switch"}>
      {label || (details ? "Consumer view" : "Show details")}
    </button>
  );
}
