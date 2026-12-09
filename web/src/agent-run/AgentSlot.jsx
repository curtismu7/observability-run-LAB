import { createContext, useCallback, useContext } from "react";

// One mounted agent host can move between shells without remounting the agent.
// ConsumerViews keeps its own three-view routing; ConsoleViews uses only this slot contract.
const SlotAttach = createContext(null);
export const AgentSlotProvider = SlotAttach.Provider;
export function AgentSlot() {
  const put = useContext(SlotAttach);
  const attach = useCallback((el) => { if (el && put) put(el); }, [put]);
  return <div className="ca-slot" ref={attach} data-testid="ca-agent-slot" />;
}
