import { visible } from "./safeText";

// A name is secret when it CONTAINS one of these words (case, "-", "_" and "." ignored): Authorization, Cookie, secret, password,
// api key, private key, access key (X-Agent-Access-Key), client_assertion, code_verifier. A name that ends in a metadata word
// (authorization_details, authorization_endpoint, client_assertion_type, ..._supported) names no secret value and stays readable,
// and so do recorded tokens (access_token, subject_token, actor_token).
const SECRET_WORD = /authorization|cookie|secret|password|passwd|apikey|privatekey|accesskey|codeverifier|clientassertion/;
const METADATA_END = /(details|endpoint|endpoints|type|types|supported|server|servers|uri|url|method|methods)$/;
const SECRET_NAME = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const sensitive = (key) => { const name = String(key).toLowerCase().replace(/[^a-z0-9]/g, ""); return SECRET_WORD.test(name) && !METADATA_END.test(name); };
const REQUEST_LINE = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)(?:\s+HTTP\/\d(?:\.\d)?)?\s*$/i;
const RESPONSE_STATUS = /^\s*HTTP\/\d(?:\.\d)?\s+(\d{3})(?=\r?$|\s)(?:[ \t]+([^\r\n]+))?/i;

// One wording everywhere (mock v2 acceptance, 2026-12-06): a step recorded without a request line (a chat message, a page event) is
// "No API call" in Sequence, the reel, the call bar and the Run record alike.
export const NO_CALL = "No API call";
// A recorded request is an API call when it has a method, an address or recorded text; a body alone (a chat message) is not.
export const isApiCall = (request) => Boolean(request && (request.method || request.url || (request.text && request.text !== NO_CALL)));
// How an answer names what it answers: "call N" when that step made an API call, "step N" when it did not (a reply to a chat message).
export const answeredRef = (call) => `${isApiCall(call?.request) ? "call" : "step"} ${call?.hop?.n ?? "?"}`;

export const secretHeader = (name) => SECRET_NAME.test(String(name)) && sensitive(name);
// Headers recorded as text are shown as text (one line); a list of [name, value] pairs or an object is shown name by name.
export const headerText = (headers) => {
  if (typeof headers === "string") return visible(recordedDetail(headers)).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" · ");
  const entries = Array.isArray(headers) ? headers.filter((pair) => Array.isArray(pair) && pair.length === 2) : Object.entries(headers && typeof headers === "object" ? headers : {});
  return entries.map(([name, value]) => `${visible(name)}: ${secretHeader(name) ? "<hidden>" : visible(recordedDetail(Array.isArray(value) ? value.join(", ") : value ?? ""))}`).join(" · ");
};

// A Basic credential (base64 of "user:password") is hidden whatever header carries it. "Basic realm=..." and prose such as
// "Basic settings" are not credentials: a credential is base64 (padded, or unpadded: never 1 over a multiple of 4; any case of "Basic") that decodes to
// "user:password" or carries a base64-only character (a digit, "+", "/" or "=").
const BASIC = /\b(Basic)\s+(?!realm\b)([A-Za-z0-9+/]{6,}={0,2})(?![A-Za-z0-9+/="])/gi;
const decodesToPair = (token) => { try { return typeof atob === "function" && atob(token).includes(":"); } catch { return false; } };
const isBasicCredential = (token) => token.length % 4 !== 1 && (decodesToPair(token) || /[0-9+/=]/.test(token));

function redactObject(value) {
  if (Array.isArray(value)) return value.map(recordedDetail);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, secretHeader(key) ? "<hidden>" : recordedDetail(item)]));
}

function redactJsonKeys(text) {
  let out = "", at = 0;
  const key = /"([A-Za-z][A-Za-z0-9_.-]*)"\s*:\s*/g;
  for (let match; (match = key.exec(text));) {
    if (!secretHeader(match[1])) continue;
    const after = key.lastIndex;
    const rest = text.slice(after);
    const value = rest.match(/^(?:"(?:\\.|[^"\\])*"|[^,\r\n}\]]+)/);
    if (!value) continue;
    out += text.slice(at, after) + '"<hidden>"';
    at = after + value[0].length;
    key.lastIndex = at;
  }
  return out + text.slice(at);
}

function redactText(text) {
  const source = String(text);
  // Keep all outer payload whitespace. Replace only nested JSON string literals: a nested
  // object/array/string gets this same sanitization, however many JSON encoding layers it has.
  const nested = source.replace(/"(?:\\.|[^"\\])*"/g, (literal) => {
    let value;
    try { value = JSON.parse(literal); } catch { return literal; }
    if (typeof value !== "string") return literal;
    // Remove one escaping layer at a time: plain JSON first, then literal escaped JSON. Each
    // layer is re-encoded with JSON.stringify so only actual redactions change the source text.
    const candidates = [redactText(value), redactText(value.replace(/\\(?=")/g, ""))];
    const safe = candidates.find((candidate) => candidate !== value);
    return safe === undefined ? literal : JSON.stringify(safe);
  });
  return redactJsonKeys(nested).replace(/(^|\r?\n)(\s*[A-Za-z][A-Za-z0-9-]*)(\s*:\s*)([^\r\n]*)/g, (whole, start, name, separator, value) => secretHeader(name) && !/[\r\n]/.test(value) ? `${start}${name}${separator}<hidden>` : whole)
    .replace(/(^|[?&\s"'])([A-Za-z][A-Za-z0-9_.-]*)=([^&\s"']*)/gm, (whole, start, name) => (secretHeader(name) ? `${start}${name}=<hidden>` : whole))
    // userinfo: the password runs to the LAST "@" before the host, so a password with a raw "@" is hidden whole
    .replace(/(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/)([^\s/:@"']+):([^\s/"']*)@(?=[^\s/@"']*(?:[/?#\s"']|$))/g, "$1$2:<hidden>@")
    .replace(BASIC, (whole, scheme, token) => (isBasicCredential(token) ? `${scheme} <hidden>` : whole));
}

// Every path into the line, detail and its copying JSON view gets this redaction, including textual HTTP/JSON/form records.
// Sensitive field names are deliberately bounded: legitimate access_token / actor_token / subject_token values stay visible.
export function recordedDetail(value) {
  if (typeof value === "string") return redactText(value);
  return redactObject(value);
}

const httpStatus = (value) => {
  if (typeof value === "string" && !/^\s*\d+\s*$/.test(value)) return undefined;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  if (typeof value === "number" && (!Number.isFinite(value) || !Number.isInteger(value))) return undefined;
  const status = Number(value);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
};

function requestOf(hop = {}) {
  if (!hop || typeof hop !== "object") return null;
  const request = hop.request;
  if (typeof request === "string") {
    if (!request.trim()) return null;
    const first = request.split(/\r?\n/, 1)[0];
    const match = first.match(REQUEST_LINE);
    return { method: match?.[1].toUpperCase(), url: match ? recordedDetail(match[2]) : undefined, text: visible(recordedDetail(request)) };
  }
  if (!request || typeof request !== "object" || !Object.keys(request).length) return null;
  return {
    method: typeof request.method === "string" ? request.method.toUpperCase() : undefined,
    url: typeof request.url === "string" ? recordedDetail(request.url) : undefined,
    headers: headerText(request.headers),
    body: recordedDetail(request.body),
    text: !request.method && !request.url && request.text ? visible(recordedDetail(request.text)) : !request.method && !request.url ? NO_CALL : undefined,
  };
}

function responseOf(hop = {}) {
  if (!hop || typeof hop !== "object") return {};
  const response = hop.response;
  if (typeof response === "string") {
    const match = response.match(RESPONSE_STATUS);
    return { status: httpStatus(match?.[1]), statusText: match?.[2] };
  }
  if (!response || typeof response !== "object") return {};
  return { status: httpStatus(response.status) };
}

// The only implicit pairing is an unambiguous reverse hop between the same two actors. A narrative, a route,
// an adjacent call or an actor's participation never establishes causality. The lab can always supply answers: n.
// One call has one answer: a call already answered (explicitly, or implicitly by an earlier reverse hop) is not paired again.
const earlier = (hops, a, b) => (Number.isFinite(a.n) && Number.isFinite(b.n) ? a.n < b.n : hops.indexOf(a) < hops.indexOf(b));
// Counted on every call (runs are short): no cache, so a lab that edits its hop array in place is always read as it is now.
function implicitPairs(hops) {
  const list = hops.filter((hop) => hop && typeof hop === "object");
  const explicit = new Set(list.map((hop) => hop.answers).filter((n) => n != null));
  const order = [...list].sort((a, b) => (earlier(hops, a, b) ? -1 : earlier(hops, b, a) ? 1 : 0));
  const used = new Set();
  const pairs = new Map();
  for (const hop of order) {
    if (requestOf(hop) || hop.answers != null || hop.from === hop.to) continue;
    const fits = list.filter((candidate) => candidate !== hop && candidate.from === hop.to && candidate.to === hop.from && requestOf(candidate)
      && earlier(hops, candidate, hop) && !explicit.has(candidate.n) && !used.has(candidate));
    if (fits.length !== 1) continue;
    used.add(fits[0]);
    pairs.set(hop, fits[0]);
  }
  return pairs;
}

export function callOf(hop, hops = []) {
  const own = requestOf(hop);
  if (own) return { request: own, response: responseOf(hop), hop, kind: "recorded" };
  if (hop?.answers != null) {
    const source = hops.find((candidate) => candidate && candidate.n === hop.answers && candidate.from === hop.to && candidate.to === hop.from && requestOf(candidate));
    if (source) return { request: requestOf(source), response: responseOf(hop), originalResponse: responseOf(source), hop: source, answer: true, kind: "answer" };
    return { kind: "none" };
  }
  if (!hop || hop.from === hop.to) return { kind: "none" };
  // The hop may be a copy of the run's own step (same n and actors): pair it as that step.
  const self = hops.includes(hop) ? hop : hops.find((candidate) => candidate && Number.isFinite(hop.n) && candidate.n === hop.n && candidate.from === hop.from && candidate.to === hop.to && !requestOf(candidate));
  const source = self ? implicitPairs(hops).get(self) : implicitPairs([...hops, hop]).get(hop);
  if (!source) return { kind: "none" };
  return { request: requestOf(source), response: responseOf(hop), originalResponse: responseOf(source), hop: source, answer: true, inferred: true, kind: "answer" };
}

// A redacted value re-parsed by URL() is percent-encoded: show the marker as written.
const unhide = (text) => String(text).replace(/%3Chidden%3E/gi, "<hidden>");
const COMPACT_MAX = 120;
// Compact only: a request line with a note after it ("POST /consent/respond (mock)"), and the transport headers a one-line call never shows.
const NOTED_REQUEST_LINE = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S*|https?:\/\/\S+)(?:\s+HTTP\/\d(?:\.\d)?)?(?:\s+\([^)]*\))?\s*$/i;
const TRANSPORT_HEADER = /^\s*(traceparent|tracestate|baggage|content-type|content-length|accept|host|user-agent|authorization|cookie|x-request-id)\s*:/i;
export const callText = (call, { compact = false } = {}) => {
  if (!call?.request) return "No recorded request";
  const { request } = call;
  let endpoint = request.url || "";
  if (compact && endpoint) {
    try { endpoint = unhide(new URL(endpoint).pathname + new URL(endpoint).search); } catch { endpoint = endpoint.split(" ")[0]; }
  }
  if (!call.request.method && !call.request.url) {
    const text = request.text || NO_CALL;
    if (!compact) return visible(text);
    // Compact is one line (every compact call line: a step, the sequence, the reel, the tool line). A request recorded as text that starts with a
    // request line (a note after it allowed: "(mock)") shows only its method and path, never its headers or body; any other text shows whole
    // without its transport headers (traceparent, content-type...), whitespace collapsed, cut at 120 characters.
    const lines = String(text).split(/\r?\n/).filter((l) => l.trim() && !TRANSPORT_HEADER.test(l));
    const line = lines[0] || "";
    const match = line.match(REQUEST_LINE) || line.match(NOTED_REQUEST_LINE);
    if (match) {
      let path = match[2];
      try { path = unhide(new URL(path).pathname + new URL(path).search); } catch { /* already a path */ }
      return visible(`${match[1].toUpperCase()} ${path}`);
    }
    const flat = visible(lines.join(" ").replace(/\s+/g, " ").trim());
    return flat.length > COMPACT_MAX ? `${flat.slice(0, COMPACT_MAX - 1)}…` : flat;
  }
  return visible([request.method, endpoint].filter(Boolean).join(" ") || NO_CALL);
};

export const statusOf = (call) => httpStatus(call?.response?.status) == null ? null : `${httpStatus(call.response.status)}${call.response.statusText ? ` ${visible(call.response.statusText)}` : ""}`;
