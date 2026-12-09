// storyPhrases.js: THE words of an auto Story (spec docs/specs/2026-12-07-auto-story.md). A change to how a kind of step is described (a token issued,
// a gateway allow, a refusal, a hold), to a verdict word or to a fixed slide line is an edit to this file only; autoScript.js decides the order and the
// lab supplies data. Pure: no imports, no DOM, no network. Vendor byte for byte to web/src/story/ AND server/src/story/ (the server builds /api/story).
//
// "Say only what the run proved" (README): a phrase is a list of parts, and each part is used only when EVERY {field} in it comes from the hop. A hop
// without a reason gives the shorter sentence, never a guess. The fields a part may name are HOP_FIELDS; hopFields(hop) reads them from a demo-hop/1 hop
// (shared/hop-detail/README.md). {From} / {To} are the same names capitalised for the start of a sentence.

// Actor ids as a sentence names them. The same names as shared/hop-detail/hopDetail.mjs (storyPhrases.test.mjs keeps them in step); a lab may pass its own.
export const NAMES = Object.freeze({
  browser: 'browser', page: 'page', agent: 'agent', bff: 'BFF', idp: 'identity provider', 'mcp-as': 'MCP auth server', gateway: 'gateway',
  authorize: 'Authorize', mcp: 'MCP tool', a2a: 'A2A agent', hitl: 'human approval', privilege: 'Privilege gateway', registry: 'agent registry',
  credentials: 'credential store', lab: 'lab server', pingcli: 'Ping CLI', 'pingone-auth': 'PingOne token endpoint',
  'pingone-api': 'PingOne management API', llm: 'agent model', api: 'resource server', database: 'database',
});

// The system a hop belongs to, for the chapter rail ("Identity provider · Gateway · Tool"). A hop belongs to the system it reaches; a hop back to the
// visitor's side (the browser, the page, the agent, the back end) belongs to the system that sent it. An id not listed is its own system.
export const SYSTEMS = Object.freeze({
  idp: 'identity', 'mcp-as': 'identity', 'pingone-auth': 'identity', 'pingone-api': 'identity',
  gateway: 'gateway', privilege: 'gateway', authorize: 'policy', mcp: 'tool', api: 'tool', database: 'tool', pingcli: 'tool', lab: 'tool',
  llm: 'model', hitl: 'approval', a2a: 'a2a', registry: 'registry', credentials: 'credentials',
  browser: 'visitor', page: 'visitor', agent: 'agent', bff: 'agent',
});
export const SYSTEM_LABELS = Object.freeze({
  identity: 'Identity provider', gateway: 'Gateway', policy: 'Policy', tool: 'Tool', model: 'Agent model', approval: 'Human approval',
  a2a: 'A2A agent', registry: 'Agent registry', credentials: 'Credential store', visitor: 'Visitor', agent: 'Agent',
});
const CALLER_SIDE = new Set(['visitor', 'agent']);

// Which phrase a hop kind uses. Every kind in shared/hop-detail/hop-catalog.json is listed (storyPhrases.test.mjs fails on a new one); a kind not here
// gets the generic phrase ("<from> → <to>: <label>") and is reported by autoScript as an unknown kind.
export const KIND_CLASS = Object.freeze({
  'sign-in': 'signin', 'redirect-sign-in': 'signin', consent: 'consent',
  'actor-token': 'token', 'live-actor-token': 'token', 'token-exchange': 'token', 'a2a-exchange-1': 'token', 'a2a-exchange-2': 'token',
  'id-jag-issued': 'token', 'id-jag-redeemed': 'token', 'code-exchange': 'token', 'credential-swap': 'token', 'api-key-swap': 'token',
  'vault-key-inject': 'token', 'verified-trust-issuance': 'token', par: 'token',
  'gateway-check': 'gateway', 'privilege-gateway-leg': 'gateway', 'a2a-protocol-bearer': 'gateway', 'tools-list-challenge': 'challenge',
  'tools-call-challenge': 'challenge', 'intent-binding-verified': 'gateway',
  'authorize-decision': 'decision', 'policy-check': 'decision', verdict: 'decision', 'enterprise-managed-mode': 'decision',
  'tool-dispatched': 'call', 'tool-call': 'call', 'api-call': 'call', 'database-query': 'call', 'tools-list': 'call', 'a2a-protocol-message': 'call',
  'pingcli-run-request': 'call', 'pingcli-spawn': 'call', 'pingcli-auth-login': 'call', 'pingcli-management-api': 'call', 'poppy-session-call': 'call',
  'poppy-discovery': 'call', discover: 'call', 'live-discovery': 'call', 'personal-agent-lookup': 'call', 'a2a-agent-card': 'call',
  'a2a-mismatch-probe': 'call', 'door-picked': 'call',
  'tool-held': 'hold', 'ciba-authorize': 'hold', 'ciba-poll': 'hold', 'hitl-receipt': 'hold', 'step-up': 'hold', 'sim-rar-armed': 'hold',
  'tool-refused': 'refusal', 'agent-reply': 'reply', 'llm-plan': 'model', prompt: 'ask', 'agent-receive': 'ask', website: 'ask',
  'exchange-skipped': 'note', guided: 'note',
});

// The fields a phrase may name. Nothing else is ever filled in.
// {at} / {At}: the side that acted on the call (the receiver, or the sender when the hop goes back to the visitor's side: a refusal sent back).
export const HOP_FIELDS = Object.freeze(['from', 'to', 'From', 'To', 'at', 'At', 'label', 'title', 'fact', 'scope', 'decision', 'by', 'reason', 'tool', 'status', 'checks', 'n']);

// title: the bubble's title when the hop has no catalog title of its own. parts: the sentences, each kept only when all its fields are there.
export const PHRASES = Object.freeze({
  signin: { title: 'Sign-in', parts: ['{From} requests sign-in from {to}.'] },
  consent: { title: 'Consent', parts: ['{From} records consent at {to}.', ' What it proved: {fact}.'] },
  token: { title: 'A token is issued', parts: ['{From} gets a token from {to}.', ' Its scope: {scope}.', ' What it proved: {fact}.'] },
  // "lets it through" only when the hop's answer was 2xx (classOf); otherwise the plain check, which claims nothing about the result
  gateway: { title: 'The gateway checks the call', parts: ['{To} checks the call and lets it through.', ' {checks} checks passed.', ' What it proved: {fact}.'] },
  check: { title: 'The gateway checks the call', parts: ['{To} checks the call.', ' {checks} checks passed.', ' Answer: status {status}.', ' What it proved: {fact}.'] },
  challenge: { title: 'Asked for a token first', parts: ['{To} answers with a challenge: the caller must present a token first.', ' Answer: status {status}.', ' What it proved: {fact}.'] },
  decision: { title: 'A policy decides', parts: ['{To} decides: {decision}.', ' Decided by {by}.', ' Reason: {reason}.'] },
  call: { title: 'A call is made', parts: ['{From} calls {to}.', ' Tool: {tool}.', ' Answer: status {status}.'] },
  model: { title: 'The agent plans', parts: ['{From} asks {to} what to do.', ' The plan: {fact}.'] },
  ask: { title: 'The question arrives', parts: ['{From} passes the question to {to}.'] },
  reply: { title: 'The answer goes back', parts: ['{From} answers {to}.'] },
  note: { title: 'A note on this run', parts: ['{label}.'] },
  // by verdict, whatever the kind (a refusal is a refusal at any hop)
  refusal: { title: 'Refused', parts: ['{At} refuses the call.', ' Decided by {by}.', ' Reason: {reason}.'] },
  hold: { title: 'Held for approval', parts: ['{At} holds the call until a person approves it.', ' Decided by {by}.', ' Reason: {reason}.'] },
  notApproved: { title: 'Not approved', parts: ['The call was not approved, so nothing ran.'] },
  // an approval-step kind whose hop is not held (verdict ok): it neither holds nor claims an approval
  approval: { title: 'The approval step', parts: ['{At} handles the approval step.', ' Decided by {by}.', ' What it proved: {fact}.'] },
  failed: { title: 'The call failed', parts: ['The call to {to} failed.', ' Status {status}.'] },
  generic: { title: 'A step', parts: ['{From} → {to}: {label}.'] },
});

// Prompts 2 and 3 are told one bubble per system (spec §6): the system's name as the title, and the phrase of its last hop in this run, after a count
// when the system took more than one step.
export const SYSTEM_MANY = '{count} steps here. ';

// The outcome a prompt is tagged with (the lab's prompt list), and the word the verdict slide shows for what the run did.
export const OUTCOMES = Object.freeze(['allowed', 'narrowed', 'held', 'refused', 'handoff']);
export const OUTCOME_WORDS = Object.freeze({ allowed: 'Allowed', narrowed: 'Narrowed', held: 'Held for approval', notApproved: 'Not approved', refused: 'Refused', failed: 'The run failed', none: 'No result' });
// The opening slide's line per chosen prompt (what the visitor will try), and the verdict slide's last line per outcome.
export const OUTCOME_ASK = Object.freeze({ allowed: 'One request the agent may carry out', narrowed: 'One it may carry out only in part', held: 'One a person must approve first', refused: 'One it must refuse' });
export const OUTCOME_VERDICT = Object.freeze({
  allowed: 'The run went through.',   // not "every step let it through": an allowed run may include a 401 challenge
  narrowed: 'It went through with less than was asked.',
  held: 'Nothing happens until a person answers.',
  notApproved: 'The call was not approved, so nothing ran.',
  refused: 'The refusal is the control working.',
  failed: 'The run did not finish, so nothing more is claimed.',
  none: 'The run did not finish, so nothing more is claimed.',
});

// The fixed words of the walk: the bubbles and slides that do not describe a hop. {answer} is read from the page (the answer's first sentence).
export const WORDS = Object.freeze({
  simulated: { title: 'This is a simulation', lead: 'Mock mode: every answer and every step on this page is simulated.', colA: { heading: 'In Mock', lines: ['Names, tokens and answers are made up', 'No real system is called'] }, colB: { heading: 'In Real', lines: ['The lab calls the real systems, where it offers Real'] }, verdict: 'Each step still shows what the lab would check.' },
  opening: { title: 'A guided walk-through', colA: { heading: 'You will ask' }, colB: { heading: 'Then you see', lines: ['The answer, as a visitor sees it', 'Each step behind it, in the details view'] }, verdict: 'Press Next to begin. Exit returns you to the page.' },
  noPrompts: { lead: 'This lab has no prompts to walk yet.', line: 'No tagged prompts yet' },
  assistant: { title: 'Ask the assistant', text: 'A visitor opens the assistant on the site and asks it for something.' },
  ask: { title: 'Ask it', text: 'The question is filled in. Press Send.' },
  hold: { title: 'A person decides', text: 'The run is waiting for approval. Press Approve on the phone (or Deny).' },
  answer: { title: 'What the visitor sees', text: 'The assistant answers: {answer}' },
  details: { title: 'Behind the answer', text: 'Show details opens the same run, step by step. Nothing runs again.' },
  verdict: { colA: { heading: 'The steps' }, colB: { heading: 'What decided it' }, lead: 'Decided at {system}.', reason: ' Reason: {reason}.', noHops: 'No step of this run was shown.' },
  close: { title: 'What decided it', lead: 'The systems that decided, in order.', colA: { heading: 'Decided' }, colB: { heading: 'Next', lines: ['Exit returns you to the page', 'Start over clears the conversation'] }, verdict: 'Every step is in Show details, for any run you make.', none: 'No run finished on this tour' },
});

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const present = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

export function nameOf(id, names = {}) {
  const v = own(names, id) ? names[id] : own(NAMES, id) ? NAMES[id] : present(id) ? String(id).replace(/[-_]/g, ' ') : '';
  if (!present(v)) return '';
  return /^the\s/i.test(String(v)) ? String(v) : `the ${v}`;
}
// The actor that acted on the call: the receiver, or the sender when the hop goes back to the visitor's side.
export const actorAt = (hop) => {
  const to = SYSTEMS[hop?.to] ?? hop?.to; const from = SYSTEMS[hop?.from] ?? hop?.from;
  return CALLER_SIDE.has(to) && !CALLER_SIDE.has(from) && present(hop?.from) ? hop.from : hop?.to;
};
export const systemOf = (hop) => { const id = actorAt(hop); return present(id) ? (SYSTEMS[id] ?? String(id)) : 'unknown'; };
export const systemLabel = (key) => SYSTEM_LABELS[key] ?? String(key).replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

// The phrase class of a hop: by verdict first (a refusal, a hold, a failure), else by kind; an unknown kind is 'generic'.
export function classOf(hop) {
  if (hop?.verdict === 'deny') return 'refusal';
  if (hop?.verdict === 'held' || hop?.verdict === 'obligation') return 'hold';
  if (hop?.verdict === 'error') return 'failed';
  const cls = KIND_CLASS[hop?.kind] ?? 'generic';
  if (cls === 'hold') return 'approval';   // held/obligation returned above: an approval kind that went through does not "hold the call"
  if (cls === 'gateway') { const st = hop?.response?.status; return Number.isInteger(st) && st >= 200 && st < 300 ? 'gateway' : 'check'; }
  return cls;
}
export const knownKind = (kind) => own(KIND_CLASS, kind);

// Every field a phrase may use, read from the hop and nothing else. A field the hop does not carry is absent (never a default).
export function hopFields(hop, names = {}) {
  const f = {};
  const set = (k, v) => { if (present(v)) f[k] = String(v).trim().replace(/[.\s]+$/, ''); };
  const from = nameOf(hop?.from, names); const to = nameOf(hop?.to, names);
  const at = nameOf(actorAt(hop), names);
  set('from', from); set('to', to); set('at', at); if (from) f.From = cap(from); if (to) f.To = cap(to); if (at) f.At = cap(at);
  set('label', hop?.label); set('title', hop?.title); set('fact', hop?.fact); set('tool', hop?.tool); set('n', hop?.n);
  set('scope', hop?.scope ?? hop?.claimDiff?.after?.scope);
  const d = hop?.decision;
  if (d && typeof d === 'object') { set('decision', d.outcome); set('by', d.by); if (Array.isArray(d.reasons)) set('reason', d.reasons.find(present)); }
  if (!f.reason) set('reason', hop?.reason);
  const status = hop?.response?.status;
  if (Number.isInteger(status) && status >= 100 && status <= 599) f.status = String(status);
  if (Array.isArray(hop?.stages)) { const n = hop.stages.filter((s) => s && s.result === 'pass').length; if (n) f.checks = String(n); }
  return f;
}

const FIELD = /\{([A-Za-z]+)\}/g;
export const fieldsIn = (text) => [...String(text).matchAll(FIELD)].map((m) => m[1]);
// Join the parts whose every field is present. A part with no field at all is always kept.
// A value is shown as recorded, except that a {word} inside it would read as a live value to engine.js: it is shown as (word).
const literal = (v) => String(v).replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, '($1)');
export function fill(parts, fields) {
  return parts.filter((p) => fieldsIn(p).every((k) => present(fields[k])))
    .map((p) => p.replace(FIELD, (_, k) => literal(fields[k]))).join('').trim();
}

// The words for one hop: { title, text, cls }. Title: the hop's own catalog title, else the phrase's; text: the phrase, shortened to what the hop carries.
export function phraseFor(hop, names = {}, holdApproved) {
  const cls = holdApproved === false && classOf(hop) === 'hold' ? 'notApproved' : classOf(hop); const fields = hopFields(hop, names);
  const p = PHRASES[cls];
  let text = fill(p.parts, fields);
  if (!text) text = fill(PHRASES.generic.parts, fields) || fill(['{label}.'], fields) || fill(['{title}.'], fields) || 'A step of this run.';
  return { title: fields.title || p.title, text, cls };
}
