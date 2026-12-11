import { createContext, useContext, useLayoutEffect, useRef } from "react";

// One mounted agent host can move between shells without remounting the agent.
// ConsoleViews also publishes its preset requests here: the mounted AgentColumn resolves
// them through its existing fillInput -> requestSubmit path, not a second send engine.
export const AgentPresetContext = createContext(null);
// Console evidence holds cross the persistent host into its call-site-controlled composer.
// They are not placement/modal blockers; ordinary send-busy remains composer's own state.
export const AgentHoldContext = createContext(null);
// A received Top Menu Reset blocks any automatic Send until deny plus reset have finished.
export const AgentResetContext = createContext(null);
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
