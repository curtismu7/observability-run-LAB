import { useEffect, useLayoutEffect, useRef } from "react";
import { clearChat, loadChat, saveChat } from "./chatResume";

// Keep the chat on reload (criterion 29.9). The lab calls this once, beside its turns state:
//   useChatResume({ labId, turns, setTurns, mode, modeKnown, rebuild, textOf? })
// - Load: before the first paint, an empty conversation takes the stored one (shown text only; chatResume.js).
// - Save: on every change of the turns. An empty conversation (Start over, Reset) clears the store.
// - Rebuild: in Mock only, once, the last restored turn is handed to rebuild(turn) so the lab re-runs that use case IN PLACE (same turn id, no new
//   turn, no phone) and the details page has its evidence again. Safe by default: the lab passes modeKnown=true only once its server has said
//   which mode it is in (/api/info answered); until then any mode, including a default "mock", is treated as unknown. The first KNOWN mode decides,
//   once: never in Real ("real", "live"; a Real run would act again), never later after a switch, never without modeKnown, and never for a note,
//   a hand-off, a refused turn, a turn with no use case, or a turn that was on hold, pending, in error or still working (stored as interrupted, chatResume.js).
//   rebuild(turn, { noHold }): noHold is true only when the turn's hold was answered (answeredHold): rebuild it from its final result, never by
//   running up to the hold again. noHold false: the turn never held; a plain re-run is right.
// - textOf(turn): optional, for a lab whose turn keeps its shown reply somewhere other than turn.text.
export default function useChatResume({ labId, turns, setTurns, mode, modeKnown = false, rebuild, textOf }) {
  const loaded = useRef(false);
  const restored = useRef(null);
  const rebuilt = useRef(false);
  useLayoutEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    const kept = loadChat(labId);
    if (kept.length && !(turns && turns.length)) { restored.current = kept[kept.length - 1]; setTurns(kept); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!loaded.current) return;
    if (turns && turns.length) saveChat(labId, turns, textOf); else clearChat(labId);
  }, [labId, turns]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (rebuilt.current || modeKnown !== true || mode == null) return;
    rebuilt.current = true; // the first known mode decides, once: a later switch to Mock never re-runs an old turn
    const t = restored.current;
    if (mode !== "mock" || !t || typeof rebuild !== "function") return;
    if (!t.ucId || t.interrupted || ["note", "handoff", "refused", "nomatch"].includes(t.status)) return;
    rebuild(t, { noHold: t.answeredHold === true });
  }, [mode, modeKnown]); // eslint-disable-line react-hooks/exhaustive-deps
}
