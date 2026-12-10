import { createContext, useContext, useLayoutEffect, useRef } from "react";

// Console evidence holds cross the persistent host into its call-site-controlled composer.
// They are not placement/modal blockers; ordinary send-busy remains composer's own state.
export const AgentHoldContext = createContext(null);
// One mounted agent host can move between shells without remounting the agent.
// ConsumerViews keeps its own three-view routing; ConsoleViews uses only this slot contract.
const SlotAttach = createContext(null);
export const AgentSlotProvider = SlotAttach.Provider;
export function AgentSlot() {
  const put = useContext(SlotAttach);
  const node = useRef(null);
  // React 18 development StrictMode replays effects, but does not replay an unchanged callback ref.
  // Reattach in the layout lifecycle so the existing real-unmount host cleanup remains correct.
  useLayoutEffect(() => { if (node.current && put) put(node.current); }, [put]);
  return <div className="ca-slot" ref={node} data-testid="ca-agent-slot" />;
}
