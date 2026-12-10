import { createContext, useContext } from "react";

// Which view the one agent is drawn in (criterion 29). ConsumerViews provides it; AgentColumn reads it. Outside ConsumerViews it is null and the
// column is today's agent, unchanged.
//   { view: "site" | "full" | "details", consumer: true on the site and the full page, skin: the data-view the .ca skin is scoped to
//     ("panel" | "clean" | "details"), starter: the consumer greeting node (ConsumerStarter), shown before the first turn in the consumer views }
export const ConsumerViewContext = createContext(null);
export const useConsumerView = () => useContext(ConsumerViewContext);
export const SKIN = { site: "panel", full: "clean", details: "details" };
