import CallLine from "../evidence/CallLine";
import { useRunCall } from "./AgentRunLayout";

// A turn keeps its own recorded run; only the newest unassociated artifact uses the current inspector record.
export default function ToolCallLine({ call: turnCall, newest = false }) {
  const inspector = useRunCall();
  // undefined on the newest artifact is the legacy inspector fallback. An explicit null,
  // including an unscripted narrative reply, means this turn has no recorded call.
  const call = newest && turnCall === undefined ? inspector : turnCall;
  return call?.hop ? <span className="agent-tool-call__record"><CallLine hop={call.hop} hops={call.hops} compact testId="agent-api-call" /></span> : null;
}
