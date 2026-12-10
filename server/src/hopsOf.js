// hopsOf.js — map one run of this lab's own engine (a tools/list or tools/call through the simulated or real aggregate
// gateway, its trace decisions and its run-observability rows) onto demo-hop/1, so the shared agent-run evidence views
// (Sequence, Movie reel, Topology, Tokens) can draw it. Same decisions, same words, nothing invented: every hop's
// request, response, decision and note come from the data the engine already produced (rule: "the reply comes from the
// evidence"). The old fields in the API response are untouched; this mapper only ADDS a `hops` field.
//
// The hop shape and the catalog are vendored from AI-DEMO-Standalone/shared/hop-detail (never edited here).
// Mock keeps MOCK tokens raw (rule 4); Real redacts (hopDetail's default).
import { enrichHop, validateHop } from './vendor/hopDetail.mjs';
import catalog from './vendor/hop-catalog.json' with { type: 'json' };
import { replyOf as replyReadingOf } from './runObs.js';

// Actor ids lanes.js knows. The lab's callers are agents; the members are the resource servers behind the aggregate.
const ACTOR = {
  agent: 'agent', traveller: 'agent', kiosk: 'agent',
  flights: 'api', loyalty: 'api', status: 'api',
  aggregate: 'gateway', 'member-hop': 'gateway',
};
const laneOf = (id) => ACTOR[id] ?? 'gateway';

const firstFail = (trace) => (trace?.decisions || []).find((d) => d.outcome === 'fail') || null;
const allPass = (trace) => (trace?.decisions || []).every((d) => d.outcome === 'pass');

// The one hop kind per stage of a call, in the order the catalog's reel order expects.
const KIND = { list: 'tools-list', call: 'tool-call' };

/**
 * Build the hops for one run. `run` is what the API response carries:
 *   { kind: 'list'|'call', caller: { id, label }, tool?, args?, view?, member?,
 *     trace: { request, response, decisions, source }, record?: { rows: [...] } }
 * `mode` is 'mock' | 'real'. Returns demo-hop/1 hops (every one validates).
 */
export function hopsOf(run, { mode = 'mock' } = {}) {
  const raw = [];
  const mock = mode === 'mock';
  const tp = (seed) => `00-${seed.padEnd(32, '0').slice(0, 32)}-0000000000000000-01`;
  const call = run.kind === 'call';
  const tool = run.tool || (run.trace?.request?.body?.params?.name ?? '');

  // Hop 1 is the traveller prompt; hop 2 is the agent's recorded gateway request.
  raw.push({
    n: 1, kind: 'prompt',
    label: `The traveller asked the agent: ${call ? tool : 'list available tools'}.`,
    title: 'Ask',
    from: 'browser', to: 'agent', verdict: 'ok', mock, traceparent: tp('a0'),
    request: {}, response: {},
  });
  raw.push({
    n: 2, kind: call ? 'tool-call' : 'tools-list',
    label: `${run.caller?.label || 'The caller'} asked ${call ? `tools/call for ${tool}` : 'tools/list'}${run.view === 'direct' ? `, using the member ${run.member?.alias || ''} directly` : ' through the aggregate'}.`,
    from: 'agent', to: 'gateway', verdict: 'ok', mock, traceparent: tp('a1'),
    request: structuredClone(run.trace?.request ?? {}),
    response: {},                                   // the ask itself gets no reply yet
    note: run.view === 'direct' ? 'a member used directly: its own policy is the only gate' : undefined,
  });

  // The gateway's decisions: one hop per decision the trace holds, in the order the engine ran them.
  // Mock computes the checks, so only its known policy layers are refusals. Real gets no per-check
  // verdict: share the run record's classifier for the reply, including policy wording in a JSON-RPC
  // error or isError result. Reach, lookup, authentication and other failures are never policy denials.
  const decisions = run.trace?.decisions ?? [];
  const replyReading = mock ? null : replyReadingOf(call ? 'tools/call' : 'tools/list', run, run.app);
  const replyDenied = !mock && replyReading?.outcome === 'refused';
  const replyFault = !mock && (!replyReading || !['allowed', 'refused'].includes(replyReading.outcome));
  const isDenial = (d) => d.outcome === 'fail' && (mock
    ? ['check-unknown', 'check-tool-filter', 'check-member-policy', 'check-aggregate-cap', 'direct-policy'].includes(d.id)
    : replyDenied);
  const isFault = (d) => d.outcome === 'fail' && !isDenial(d);
  const fails = decisions.filter(isDenial);
  const faults = decisions.filter(isFault);
  const refused = fails.length > 0 || replyDenied;
  const failed = faults.length > 0 || replyFault;
  const ranChecks = decisions.filter((d) => (d.outcome === 'pass' || d.outcome === 'info') || faults.includes(d));
  const skippedChecks = decisions.filter((d) => d.outcome === 'skipped');

  if (ranChecks.length || (!refused && !failed)) {
    // Hop 3: the gateway check. This self-check consumes no request-flow edge.
    raw.push({
      n: 3, kind: 'gateway-check',
      label: 'The aggregate gateway checked the call (its filter chain, in this lab the six checks).',
      from: 'gateway', to: 'gateway', verdict: refused ? 'deny' : failed ? 'error' : 'ok', mock, traceparent: tp('a2'),
      request: {}, response: structuredClone(run.trace?.response ?? {}),
      stages: ranChecks.map((d) => ({ name: d.label || d.id, result: d.outcome === 'fail' ? 'fail' : 'pass', note: d.evidence || '' })),
      ...(refused
        ? { decision: { outcome: 'DENY', by: 'aggregate gateway', reasons: fails.map((d) => d.evidence || d.label) } }
        : failed ? {} : { decision: { outcome: 'PERMIT', by: 'aggregate gateway', reasons: ranChecks.map((d) => d.label || d.id) } }),
      kv: call ? [['tool', tool]] : undefined,
      note: (run.trace?.decisions || []).find((d) => d.outcome === 'info')
        ? 'a check that removed tools from the listing did its job: that is information, not a refusal'
        : undefined,
    });
  }

  // A stop or fault returns to the caller with its honest verdict. Faults are not policy denials.
  if (refused || failed) {
    const f = fails[0] || faults[0];
    raw.push({
      n: 4, kind: 'tool-refused',
      label: f
        ? `${refused ? 'Refused' : 'Failed'}: ${f.label || f.id}. ${f.evidence || ''}`
        : `${refused ? 'Refused' : 'Failed'}: ${replyReading?.message || 'The reply is not a completed result.'}`,
      from: 'gateway', to: 'agent', verdict: refused ? 'deny' : 'error', mock, traceparent: tp('a3'),
      request: {},
      response: structuredClone(run.trace?.response ?? {}),
      ...(refused ? { decision: { outcome: 'DENY', by: 'aggregate gateway', reasons: fails.map((d) => d.evidence || d.label || d.id) } } : {}),
    });
  }

  // The skipped checks: listed after the hops that ran, never faked as run.
  for (const s of skippedChecks) {
    raw.push({
      n: raw.length + 1, kind: 'gateway-check',
      label: s.label || s.id, from: 'gateway', to: 'gateway', verdict: 'skip', mock,
      note: s.evidence || 'not run: an earlier check had already stopped the call',
      request: {}, response: {},
    });
  }

  // The reply hop: the agent answers from the run's own result (only when the call completed).
  if (!refused && !failed) {
    const text = call
      ? firstText(run.trace?.response?.body)
      : `${(run.trace?.response?.body?.result?.tools ?? run.trace?.response?.body?.tools ?? []).length} tool(s) listed`;
    raw.push({
      n: 4, kind: 'agent-reply',
      label: 'The agent answers from what the run produced.',
      from: 'agent', to: 'browser', verdict: 'ok', mock, traceparent: tp('a9'),
      request: {}, response: {},
      note: text,
    });
  }

  return raw.map((h) => enrichHop(h, catalog, {}, { tokens: mock ? 'raw' : 'redact' }));
}

const firstText = (body) => {
  const c = body?.result?.content;
  return Array.isArray(c) ? c.map((x) => (x?.type === 'text' ? x.text : `[${x?.type}]`)).join(' ') : '';
};

/** The reply the agent column shows, derived from the hops (never invented). */
export function replyOf(hops) {
  const denied = hops.find((h) => h.verdict === 'deny');
  if (denied) return { who: 'Gateway', outcome: 'DENY', text: `I could not complete that. ${denied.narrative || denied.title}. Nothing reached the tool.` };
  const fault = hops.find((h) => h.verdict === 'error');
  if (fault) return { who: 'Lab', outcome: 'ERROR', text: `I could not complete that. ${fault.narrative || fault.title}.` };
  const reply = hops.find((h) => h.kind === 'agent-reply');
  if (!reply) return { who: 'Lab', outcome: 'ERROR', text: 'The answer carried no reply evidence, so the lab cannot call it a success.' };
  return { who: 'Agent', outcome: 'PERMIT', text: reply.note ?? 'The run completed without reply text.' };
}

export { validateHop, catalog };
