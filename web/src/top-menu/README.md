# top-menu

The one top menu for every -LAB app (criterion 28, owner-approved 2026-12-06).
Spec and control catalogue: `docs/specs/2026-12-06-top-menu-standard.md` §3.
Mock: `docs/final-ui-standard/after-top-menu-2026-12-06.html`.

## The parts

- `ShellBar.jsx` draws the whole bar: brand and nav on the left, then `TopMenu`'s tools on the right.
  Props: `brand { mark, name, href? }`, `nav { items: [{ id, label, href? }], current, onSelect(id) }`.
  Every other prop goes to `TopMenu`.
- `TopMenu.jsx` draws the tools. Its header comment lists every prop. `CATALOGUE` names each control (B1, N1, T1 to T13).
- `top-menu.css` holds the bar's layout. The layout rules are scoped to `.shell-bar--std`.
  The controls are not: a re-vendored `TopMenu.jsx` changes every lab's bar (see "Moving a lab" below).
  So re-vendor `top-menu` only in the sweep PR that moves the lab to `ShellBar`.
- `ReleaseNotes.jsx` is the dialog behind "What's new in vX.Y.Z".
- `pageScroll.js` is the page-scroll gesture (below).

## The tools, in order

Mode, Demo | Story, Present, Talk track, Reset, one allowlisted extra, Help, View, Sign in, Back to, Shelf, Menu.
A lab leaves out what it does not have; the rest keep their order.

- **Mode** and **Demo | Story** are segmented controls. Wire Demo | Story with `useStoryView(prefix)` from `shared/story`.
- **Present** and **Talk track** are toggles. **Reset** is a button; the lab asks "Reset the lab?" itself. Both the desktop and phone-sheet controls call `onReset` first, then dispatch the shared `lab:top-menu-reset` Start over event unless the callback returns exactly `false`. Return `false` from a cancelled confirmation so the conversation, evidence and any pending approval remain untouched; legacy callbacks returning `undefined` keep the event.
- The **extra** is one allowlisted control: an icon plus a `tbtn__label`, so it still reads when labels hide.
  On a consumer-first lab (criterion 29) it is the agent-run kit's `ViewSwitch` ("Show details" / "Consumer view", a plain neutral `tbtn`), passed by `ConsumerViews`.
- **Help** is a menu: Help for this lab, What's new in vX.Y.Z, Download Postman collection.
- **View** is a menu: Theme (System, Light, Dark), Text size (Small, Medium, Large) and Business (`vertical`).
  It is the one theme control.
- **Sign in** is a neutral button. Signed in, it is a menu with Sign out.
- **Back to** and **Shelf** are links.

## Size and the overflow guard

One row that never wraps: 56px from 600px up, at most 64px at 375px. Container steps by the bar's width:
The bar draws its own box (dark in both themes, the gradient rule, edge to edge); a lab sets nothing on it.
1200 to 1299 hides labels, 1099 and under swaps Demo | Story for one Story toggle, 899 and under moves nav into the sheet.
When the row would still overflow, `TopMenu` sets `data-fit` 1 to 5 on the bar: long labels go, then every label,
then the Story toggle, then nav, then the phone layout. Below 600px every tool is in the Menu sheet, with Mode after nav and before Demo | Story.

## Moving a lab (what changes for its tests)

- `help-link`, `version` and `postman-download` are items in the Help menu. Open `help-menu` first.
- `sign-out` is in the account menu. Open `who` first.
- `vertical-select` is a Business button group in the View menu, not a `<select>`. Open `view-menu`, then click
  `view-vertical-<id>`.
- Text size is Small, Medium and Large (`view-font-S|M|L`). The `*-font-stepper` is gone.
- Sign in is a neutral button in the row (`sign-in`). The centred slot and its red style are gone.
- The Demo or Story group is named "Demo or Story" (it was "View").
- The sheet's Mode group is `sheet-mode-seg` with `sheet-mode-mock` and `sheet-mode-real`; it keeps the same pressed, disabled and tooltip state as the bar.
- A bare-node `extra` is hidden below 600px. Pass `{ node, sheet }` so the sheet has a copy. Arbitrary sheet controls keep the menu open; only a navigation control marked `data-top-menu-close` closes it after its action and returns keyboard focus to the Menu button. The agent-run kit's `ViewSwitch` supplies that opt-in on its sheet copy.
- The bar must sit directly in the page body: its negative margin cancels the shared body padding.

## Vendor into an app

```sh
mkdir -p web/src/top-menu
cp "$META/shared/top-menu/"{ShellBar.jsx,TopMenu.jsx,ReleaseNotes.jsx,pageScroll.js,top-menu.css,ping-identity.svg} web/src/top-menu/
(cd web/src/top-menu && shasum -a 256 TopMenu.jsx ShellBar.jsx top-menu.css ReleaseNotes.jsx pageScroll.js ping-identity.svg > top-menu.sha256)
```

Import `top-menu.css` once (for example in `main.jsx`). The component is controlled: theme, text size, mode and the
Story view live in the app. `applyFontSize(step)` sets the root `--fs` (S/M/L = 14/16/18px); add
`html { font-size: var(--fs, 16px); }` in the app stylesheet. The bar's base block (`.seg`, `.tbtn`, `.pop`, `.sheet`)
stays in the shared `standalone-ui.css`. A lab adds no rule of its own on the bar.

`mode.realHint` is the Real side's tooltip while Real is unavailable; `mode.realHintAlways: true` shows it always.
Colours read only shared tokens (rule P10). Change them in the shared tokens, never here.

Check the vendored copies with `scripts/check-top-menu.sh` in the meta repo.

## Page scroll (criterion 27, owner 2026-12-06)

`TopMenu` installs `pageScroll.js` once: hold the left button, then the right, and drag or turn the wheel to move the page (or the
full-screen panel). Vendor `pageScroll.js` with `TopMenu.jsx` (it is imported) and pin it beside it. The cursor rule is in
`top-menu.css`; its source is `page-scroll-cursor.svg` (reference only, not vendored). `shared/agent-run/rightDragScroll.js` re-exports
the same function, and two installs share one set of listeners. Spec: `docs/specs/2026-12-06-page-scroll-one-gesture.md`.
Known limit: the gesture adds its window wheel listener (capture) when the chord starts, so a window capture wheel listener that a page
registered before that still sees the chord's wheel events. None exists in the kit or the labs today; if one is added, have it ignore
events while `html.rds-dragging` is set.
