import { createContext } from "react";

// Criterion 25 (final UI standard): Start over answers a held call with the lab's Deny before it clears. AgentColumn provides
// this around its docked beat; a shared Beat with an onDeny registers its own deny here, so Start over's deny runs through the
// card (its lock, its "Try again" on failure). Resolves true when the deny was accepted, false when it failed, and BUSY when
// another answer from the card (Approve, Deny) is still in flight: Start over then waits for the visitor, it is not a failed deny.
// A Beat registers only while its approval is open (not granted, refused, done, blocked or lapsed).
export const BUSY = "busy";
export const BeatHost = createContext(null);
