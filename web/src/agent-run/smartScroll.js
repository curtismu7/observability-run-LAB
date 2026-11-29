// Smart scroll (owner 2026-11-28): the chat follows new turns only while the visitor is "parked" at the newest end. Scrolled up to read an
// earlier turn, they are never yanked away: a "N new / Jump to latest" pill appears instead. A message the visitor sends always scrolls into view.
//   parked: nothing to scroll, or within NEAR px of the bottom, or the newest turn has already started on screen (a long reply is read from its top).
export const NEAR = 48;
export function isParked({ scrollTop, clientHeight, scrollHeight, newestTop }) {
  if (scrollHeight <= clientHeight) return true;
  if (scrollHeight - scrollTop - clientHeight <= NEAR) return true;
  return newestTop != null && newestTop <= scrollTop + clientHeight - 16;
}
