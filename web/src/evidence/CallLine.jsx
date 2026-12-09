import { NO_CALL, answeredRef, callOf, callText, isApiCall, statusOf } from "./calls";
import { visible } from "./safeText";

// The small recorded-call line shared by every surface. `hops` supplies only the same run (needed for answers).
// shortQuery (with compact): the path only, a query shown as "?…" (Sequence's request line, owner 2026-12-06); the full call stays in the title.
const SHORT_QUERY = /(^|\s)((?:\/|https?:\/\/)[^\s?]*)\?\S*/;
export default function CallLine({ hop, hops = [hop], compact = false, shortQuery = false, label = "API call", tool = hop?.tool, className = "", testId = "api-call" }) {
  if (!hop) return null;
  const call = callOf(hop, hops);
  const hasRequest = Boolean(hop.request && (typeof hop.request === "string" ? hop.request.trim() : typeof hop.request !== "object" || Object.keys(hop.request).length));
  const status = statusOf(call);
  const answering = call.answer ? `Answer to ${answeredRef(call)}${call.inferred ? " (paired by actors)" : ""}` : label;
  // a step recorded without a request line (a chat message) made no API call: it says so, in the same words as every other view
  const noCall = call.kind === "none" || (call.kind === "recorded" && !isApiCall(call.request));
  const waiting = hasRequest && !status && (hop.verdict === "held" || !hop.response);
  return (
    <div className={`ev-call ${compact ? "ev-call--compact" : ""} ${className}`} data-kind={call.answer ? "answer" : hasRequest ? "call" : "none"} data-testid={testId}
      title={compact ? [callText(call), status, tool && visible(tool)].filter(Boolean).join(" · ") : undefined}>
      {!compact && <span className="ev-call__label">{noCall ? NO_CALL : answering}</span>}
      <code className="ev-call__request">{noCall && !compact ? "No recorded request" : compact && shortQuery ? callText(call, { compact }).replace(SHORT_QUERY, "$1$2?…") : callText(call, { compact })}</code>
      {!compact && noCall && hop.fact && <span className="ev-call__reason">{visible(hop.fact)}</span>}
      {!compact && waiting && <span className="ev-call__status">No answer yet</span>}
      {status && <span className={`ev-call__status ${call.response.status >= 400 && call.response.status < 500 ? "ev-call__status--error" : ""}`}>{status}</span>}
      {tool && <span className="ev-call__tool">{visible(tool)}</span>}
      {!compact && typeof call.request?.headers === "string" && <span className="ev-call__headers">{call.request.headers}</span>}
    </div>
  );
}
