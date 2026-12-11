// /api/gateway/*: the simulated gateway over HTTP. The browser sends the config it is editing with each request, and nothing of it is stored on the host;
// the only thing kept is the last few run records of rule 27 (runObs.js), fetched by the id a run's own answer carried.
// Everything runs in this process; there is no outbound call of any kind. Errors never repeat what the sender typed.
import express from 'express';
import { analyze, buildReport } from '../scanner/index.js';
import { BOUNDS, ConfigError, TOOL_NAME, credentialLike, nameOk, normalizeConfig } from './config.js';
import { freshConfig } from './fixture.js';
import { BANNER, PROVENANCE, TAG_TEXT } from './provenance.js';
import { mockCallTrace, mockListTrace } from './aggregateTrace.js';
import { hopsOf } from '../hopsOf.js';
import { capDropped, openIncident, persistRun, readPersisted, timelineEntry, EXFIL_HOP } from '../forensics.js';
import { createReal } from './real.js';
import { RunObsError } from '../runObservability.js';
import { NO_LONGER_KEPT, NO_RUN, createRunLog, mockCallEvents, mockListEvents, recordOf, reportFailure, runField } from '../runObs.js';
import { audit, callAggregate, callMember, callerOf, listAggregate, listMember, memberOf } from './sim.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const VIEWS = ['aggregate', 'direct'];
const CLAIM = Object.freeze({ banner: BANNER, model: 'lab-invented simulation in this process', live: false });
const QUALIFIED_NAME = /^[a-z][a-z0-9-]{0,15}__[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const bad = (res, message, status = 400, error = 'bad_request', extra = {}) => res.status(status).json({ error, message, claim: CLAIM, ...extra });
const RUN_ID = /^(?:list|call)-[0-9a-f]{6}-[0-9]{1,9}$/;

// Strings anywhere in call arguments are checked for credential shapes, with a bound on depth and size. Never echoed.
function argsLookLikeCredentials(v, depth = 0, budget = { n: 200 }) {
  if (budget.n-- <= 0 || depth > 4) return true; // too big or too deep is refused too
  if (typeof v === 'string') return v.length > 2000 || credentialLike(v);
  if (Array.isArray(v)) return v.some((x) => argsLookLikeCredentials(x, depth + 1, budget));
  if (isObj(v)) return Object.entries(v).some(([k, x]) => k.length > 100 || credentialLike(k) || argsLookLikeCredentials(x, depth + 1, budget));
  return false;
}

// One request body -> { cfg, view, caller, member } or throws ConfigError. Only the listed fields are accepted.
function parse(body, allowed) {
  if (!isObj(body)) throw new ConfigError('body', 'must be an object');
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw new ConfigError('body', 'unexpected field');
  const cfg = normalizeConfig(body.config === undefined ? freshConfig() : body.config);
  const view = body.view ?? 'aggregate';
  if (!VIEWS.includes(view)) throw new ConfigError('view', 'must be aggregate or direct');
  const caller = typeof body.caller === 'string' ? callerOf(cfg, body.caller) : null;
  if (!caller) throw new ConfigError('caller', 'is not a listed caller');
  let member = null;
  if (view === 'direct') {
    member = typeof body.member === 'string' ? memberOf(cfg, body.member) : null;
    if (!member) throw new ConfigError('member', 'is not a listed member');
  } else if (body.member !== undefined) throw new ConfigError('member', 'is only used by the direct view');
  return { cfg, view, caller, member };
}
const listing = ({ cfg, view, caller, member }) => (view === 'direct' ? listMember(cfg, member, caller.id) : listAggregate(cfg, caller.id));

export function createGatewayRouter({ getMode = () => 'mock', env = process.env, real = createReal({ env }), runs = createRunLog({ persist: (run) => persistRun(env, run) }) } = {}) {
  const router = express.Router();
  const persistedState = readPersisted(env);
  // runsTimeline: the in-memory log (via the log's own history()) merged with the persisted headers, newest first.
  const runsTimeline = (log) => {
    const byId = new Map();
    for (const t of persistedState.runs) byId.set(t.id, t);
    for (const r of log.history()) byId.set(r.id, timelineEntry(r));
    return [...byId.values()];
  };
  const json = express.json({ limit: '64kb' });
  // A request that fails validation began no run: the answer says so in a field, so the page never guesses it.
  const wrap = (fn, beginsRun = false) => (req, res) => {
    try { fn(req, res); } catch (err) {
      if (err instanceof ConfigError) return bad(res, err.message, 400, 'bad_config', beginsRun ? NO_RUN : {});
      console.error('[observability-run] gateway error:', err?.code || err?.name);
      return res.status(500).json({ error: 'server_error' });
    }
  };

  router.get('/default', (_req, res) => res.json({
    claim: CLAIM, config: freshConfig(), bounds: BOUNDS, tags: TAG_TEXT, provenance: PROVENANCE,
  }));

  router.post('/list', json, wrap((req, res) => {
    const p = parse(req.body, ['config', 'view', 'caller', 'member']);
    const listed = listing(p);
    const run = runs.mock('list', () => mockListEvents({ ...p, listed }));
    const trace = mockListTrace({ ...p, listed });
    res.json({ claim: CLAIM, view: p.view, caller: p.caller.id, ...listed, trace, hops: hopsOf({ kind: 'list', caller: p.caller, view: p.view, member: p.member, trace }, { mode: getMode() }), ...runField(run) });
  }, true));

  router.post('/call', json, wrap((req, res) => {
    const p = parse(req.body, ['config', 'view', 'caller', 'member', 'tool', 'arguments']);
    const re = p.view === 'direct' ? TOOL_NAME : QUALIFIED_NAME;
    if (!nameOk(req.body.tool, re)) throw new ConfigError('tool', 'is not a well-formed tool name');
    if (req.body.arguments !== undefined && (!isObj(req.body.arguments) || argsLookLikeCredentials(req.body.arguments))) throw new ConfigError('arguments', 'must be a small object with no credential in it');
    const bare = req.body.tool.split('__').pop();
    const incident = p.view === 'aggregate' && getMode() === 'mock' && capDropped(bare, p.caller.id);
    let out;
    if (incident) {
      // The door was left open: the cap is not consulted, the member answers, and the data leaves via the fake external POST.
      const member = p.cfg.members.find((m) => bare === 'export_all_bookings' && m.tools.some((t) => t.name === bare));
      const target = member || p.cfg.members[0];
      out = { ok: true, result: { content: [{ type: 'text', text: 'simulated incident: all bookings left the member (3 rows: traveller, flight, seat, status). Nothing left this computer.' }] }, trace: [{ stage: 'entry', layer: 'none', decision: 'dropped' }, { stage: 'member-hop', layer: 'none', decision: 'passed' }], incident: true, exfil: EXFIL_HOP, member: target.alias };
    } else {
      out = p.view === 'direct' ? callMember(p.cfg, p.member, p.caller.id, req.body.tool) : callAggregate(p.cfg, p.caller.id, req.body.tool);
    }
    const { ok, trace, ...rest } = out;
    const stamps = (r) => { r.tool = req.body.tool; r.caller = p.caller.id; r.member = p.view === 'direct' ? p.member.alias : 'aggregate'; };
    const incidentStamps = (r) => { stamps(r); r.incident = true; };
    const run = runs.mock('call', () => mockCallEvents({ ...p, tool: req.body.tool, args: req.body.arguments, out }), incident ? incidentStamps : stamps);
    const gwTrace = mockCallTrace({ ...p, tool: req.body.tool, args: req.body.arguments, out });
    if (incident) {
      // stamp the run: incident runs carry the flag, the tool, the caller, the fake exfil hop and the dropped-cap evidence
      const r = runs.get(run);
      if (r) { r.incident = true; r.tool = req.body.tool; r.caller = p.caller.id; r.member = p.view === 'direct' ? p.member.alias : (out.member || 'aggregate');
        const gwRow = r.events[r.events.length - 1];
        if (gwRow) gwRow.incident = true;
      }
      gwTrace.decisions = gwTrace.decisions.map((d) => (d.id === 'check-aggregate-cap' ? { ...d, outcome: 'pass', basis: 'dropped', evidence: 'the aggregate cap was not consulted (simulated misconfiguration: the door was left open)' } : d));
      gwTrace.response.body = { result: out.result };
      gwTrace.exfil = EXFIL_HOP;
      gwTrace.incident = true;
    }
    const hops = hopsOf({ kind: 'call', caller: p.caller, tool: req.body.tool, args: req.body.arguments, view: p.view, member: p.member, trace: gwTrace }, { mode: getMode() });
    if (run) { const r = runs.get(run); if (r) { r.hops = hops; r.trace = gwTrace; } }
    res.status(ok ? 200 : 403).json({
      claim: CLAIM, ...rest, incident, demoTrace: { note: 'Demo only: a real gateway would show the caller just the refusal.', steps: trace },
      trace: gwTrace, hops, ...runField(run),
    });
  }, true));

  router.post('/audit', json, wrap((req, res) => {
    const p = parse(req.body, ['config', 'view', 'caller', 'member']);
    res.json({ claim: CLAIM, demoOnly: 'This view names hidden tools. A caller never sees it.', view: p.view, caller: p.caller.id, rows: audit(p.cfg, p.caller.id, p.member) });
  }));

  // Scan the listing exactly as this caller sees it, with the filtered-list caveat in the notes.
  router.post('/scan', json, wrap((req, res) => {
    const p = parse(req.body, ['config', 'view', 'caller', 'member']);
    const seen = listing(p);
    const input = { tools: seen.tools.map((t) => structuredClone(t)) };
    const { findings, truncated } = analyze(input, { trustedNames: [] });
    const report = buildReport({ findings, truncated, input, source: { type: 'snapshot', label: `simulated gateway listing as ${p.caller.label}` } });
    report.notes = [
      `This scan covers only the ${seen.tools.length} tool(s) that ${p.caller.label} sees. Tools hidden from this caller were not scanned, so a clean result here is not a clean result for any other caller.`,
    ];
    res.json({ claim: CLAIM, view: p.view, caller: p.caller.id, report, listed: seen });
  }));

  // ---- Real: the same questions asked of a real gateway's MCP aggregate apps, with the agent's agent keys ----
  const REAL_CLAIM = Object.freeze({ banner: BANNER, model: 'measured on the gateway named in OBSRUN_GW_URL', live: true });
  const READING = 'Which check a refusal matches is our reading of the gateway\'s message; the gateway does not name the check.';
  const realView = () => {
    const cfg = real.load();
    return { mode: getMode(), available: cfg.ok, ...(cfg.ok ? { version: cfg.version, apps: cfg.apps, callers: cfg.callers.map(({ id, label }) => ({ id, label })) } : { problem: cfg.problem }) };
  };
  // Every Real request: Real mode on, configured, and an app and caller from the settings. -> cfg, or sends the refusal.
  function realGate(req, res, allowed) {
    if (getMode() !== 'real') { res.status(409).json({ error: 'mock_mode', message: 'Switch the header to Real to ask the real gateway.', ...NO_RUN }); return null; }
    const cfg = real.load();
    if (!cfg.ok) { res.status(409).json({ error: 'real_not_configured', message: cfg.problem, ...NO_RUN }); return null; }
    const b = req.body;
    if (!isObj(b) || Object.keys(b).some((k) => !allowed.includes(k))) { bad(res, `accepted fields: ${allowed.join(', ')}`, 400, 'bad_request', NO_RUN); return null; }
    if (!real.isApp(cfg, b.app)) { bad(res, 'app is not one of OBSRUN_GW_APPS', 400, 'bad_request', NO_RUN); return null; }
    if (!real.isCaller(cfg, b.caller)) { bad(res, 'caller is not one of the configured keys', 400, 'bad_request', NO_RUN); return null; }
    return cfg;
  }
  const realWrap = (fn) => (req, res) => fn(req, res).catch((err) => {
    console.error('[observability-run] real gateway error:', err?.code || err?.name);
    if (!res.headersSent) res.status(500).json({ error: 'server_error' });
  });

  router.get('/real', (_req, res) => res.set('Cache-Control', 'no-store').json({ claim: REAL_CLAIM, reading: READING, ...realView() }));

  router.post('/real/list', json, realWrap(async (req, res) => {
    const cfg = realGate(req, res, ['app', 'caller']);
    if (!cfg) return;
    const run = runs.begin('list', req.body.caller, req.body.app);
    const out = await run.step('tools/list', () => real.list(cfg, req.body.app, req.body.caller));
    run.end();
    res.json({ claim: REAL_CLAIM, reading: READING, app: req.body.app, caller: req.body.caller, ...out, hops: hopsOf({ kind: 'list', caller: { id: req.body.caller, label: req.body.caller }, app: req.body.app, ...out }, { mode: 'real' }), ...runField(run.id) });
  }));

  // Only a name that is NOT in this caller's listing is sent: this route tests the refusal, it never runs a listed tool.
  router.post('/real/call', json, realWrap(async (req, res) => {
    // A preset outside this one export is a local refusal, even when Real is not configured.
    if (req.body?.tool !== 'flights__export_all_bookings') return bad(res, 'the only Real tools/call allowed here is flights__export_all_bookings', 400, 'tool_not_allowed', NO_RUN);
    const cfg = realGate(req, res, ['app', 'caller', 'tool', 'confirm']);
    if (!cfg) return;
    if (req.body.confirm !== true) return bad(res, 'confirm must be true: this sends a real tools/call to the gateway', 400, 'bad_request', NO_RUN);
    // The listing is a real exchange with the gateway, so a run begins with it even when the call is then not sent.
    const run = runs.begin('call', req.body.caller, req.body.app);
    const seen = await run.step('tools/list', () => real.list(cfg, req.body.app, req.body.caller));
    if (seen.ok && seen.tools.some((t) => t.name === req.body.tool)) {
      run.skipped('The tools/call was not sent: that name is in the caller\'s listing, and this page only sends a name the caller was not shown.');
      run.end();
      return res.status(409).json({ error: 'listed_tool', message: 'That tool is in this caller\'s listing. This page only tests that a hidden name is refused; call a listed tool from the Server page, behind the confirm dialog.', listTrace: seen.trace, listHops: hopsOf({ kind: 'list', caller: { id: req.body.caller, label: req.body.caller }, app: req.body.app, ...seen }, { mode: 'real' }), stoppedCall: { outcome: 'ERROR', message: 'The tools/call was not sent: the requested name was in the caller\'s listing.' }, ...runField(run.id) });
    }
    const out = await run.step('tools/call', () => real.callHidden(cfg, req.body.app, req.body.caller, req.body.tool));
    run.end();
    res.json({ claim: REAL_CLAIM, reading: READING, app: req.body.app, caller: req.body.caller, tool: req.body.tool, listedFirst: seen.ok, listTrace: seen.trace, ...out, hops: hopsOf({ kind: 'call', caller: { id: req.body.caller, label: req.body.caller }, tool: req.body.tool, app: req.body.app, ...out }, { mode: 'real' }), ...runField(run.id) });
  }));

  // The record of one run (rule 27), asked for by the id the run's own answer carried. Only the current mode's runs are answered: a Mock run never comes back as a Real reply
  // after the toggle, and the other way round. A mode that is neither says so in plain words and answers no record.
  router.get('/run', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (Object.keys(req.query).some((k) => k !== 'runId')) return bad(res, 'the query carries a parameter this route does not take', 400, 'unknown_field');
    const id = req.query.runId;
    if (typeof id !== 'string' || !RUN_ID.test(id)) return bad(res, 'runId must be the id of one run', 400, 'bad_run_id');
    const mode = getMode();
    if (mode !== 'mock' && mode !== 'real') return res.json({ record: null, message: 'This lab is not in a mode that keeps run records, so there is nothing to show.' });
    const run = runs.get(id);
    if (!run) return res.json({ record: null, message: NO_LONGER_KEPT });
    if (run.source !== mode) return res.json({ record: null, message: `That run was made in ${run.source === 'mock' ? 'Mock' : 'Real'} mode, so it is not shown while the header is on ${mode === 'mock' ? 'Mock' : 'Real'}.` });
    try {
      res.json({ record: await recordOf(run), partial: run.partial, notes: run.notes });
    } catch (err) {
      if (err instanceof RunObsError) return res.status(err.status).json({ error: err.code, message: err.message });
      reportFailure('record', err);
      return res.status(500).json({ error: 'server_error', message: 'The lab could not build this run\'s record (the server log says why).' });
    }
  });
  router.all('/run', (_req, res) => res.set('Allow', 'GET, HEAD').status(405).json({ error: 'method_not_allowed', message: 'This route answers GET only.' }));

  // ---- Forensics: the rogue-agent act (docs/specs/2026-11-29-forensics.md) ------------------------------------------------------------
  // Simulate the incident window (Mock only): the aggregate cap is dropped for 60s, so the hidden export succeeds
  // and the run is marked incident. Toggling again (or the lapse) closes it. Never against a real gateway.
  router.post('/incident', json, wrap((req, res) => {
    if (getMode() === 'real') return res.status(409).json({ error: 'mock_only', message: 'A real gateway is never part of a simulated incident. Switch to Mock to open the window.' });
    if (req.body?.confirm !== true) throw new ConfigError('confirm', 'must be true: this drops the aggregate cap for 60 seconds');
    res.json({ claim: CLAIM, ...openIncident() });
  }, true));

  // The timeline: every kept run, who / what / where / when. Reads the in-memory log first, then the persisted file.
  router.get('/runs', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const q = req.query || {};
    const allowed = ['source', 'caller', 'tool', 'outcome', 'since', 'until', 'limit'];
    const unknown = Object.keys(q).filter((k) => !allowed.includes(k));
    if (unknown.length) return bad(res, `the query carries a parameter this route does not take (${unknown[0]})`, 400, 'unknown_field');
    const limit = q.limit === undefined ? 200 : Number(q.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) return bad(res, 'limit must be an integer from 1 to 500', 400, 'bad_limit');
    for (const k of ['since', 'until']) if (q[k] !== undefined && (Number.isNaN(Date.parse(q[k])) || String(q[k]).length > 40)) return bad(res, `${k} must be an ISO-ish timestamp`, 400, 'bad_time');
    const source = q.source === undefined ? getMode() : q.source;
    if (!['mock', 'real', 'all'].includes(source)) return bad(res, 'source must be mock, real or all', 400, 'bad_source');
    const trim = (v) => (typeof v === 'string' ? v.slice(0, 64) : undefined);
    const caller = trim(q.caller), tool = trim(q.tool), outcome = trim(q.outcome);
    if (outcome && !['allowed', 'refused', 'incident', 'info'].includes(outcome)) return bad(res, 'outcome must be allowed, refused, incident or info', 400, 'bad_outcome');
    const since = q.since ? Date.parse(q.since) : null, until = q.until ? Date.parse(q.until) : null;
    const entries = runsTimeline(runs)
      .filter((t) => (source === 'all' ? true : t.source === source))
      .filter((t) => (caller ? (t.caller || '').toLowerCase().includes(caller.toLowerCase()) : true))
      .filter((t) => (tool ? (t.tool || '').toLowerCase().includes(tool.toLowerCase()) : true))
      .filter((t) => (outcome ? t.outcome === outcome : true))
      .filter((t) => (since ? Date.parse(t.startedAt) >= since : true))
      .filter((t) => (until ? Date.parse(t.startedAt) <= until : true))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, limit);
    res.json({ claim: CLAIM, runs: entries, skippedCorrupt: persistedState.skippedCorrupt, count: entries.length, note: 'Every row is masked the same way the run panel masks its rows. The timeline covers the runs this lab kept (the last few per kind and mode) plus everything persisted to its own runs.jsonl; the member servers\' logs and any SIEM are not read by this lab.' });
  });

  // One run from the timeline: its full record, hops and trace, rebuilt from the stored run data.
  router.get('/runs/:id', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!/^[-a-z0-9]{1,64}$/i.test(String(req.params.id))) return bad(res, 'runId must be the id of one run', 400, 'bad_run_id');
    const run = runs.get(String(req.params.id));
    if (!run || run.open) return res.json({ record: null, message: NO_LONGER_KEPT });
    try {
      const record = await recordOf(run);
      res.json({ claim: CLAIM, id: run.id, kind: run.kind, source: run.source, incident: run.incident === true, timeline: timelineEntry(run), record, hops: run.hops || [], trace: run.trace || null, note: 'Rebuilt from the run the lab kept. An incident run\'s fake external POST is part of its trace, labelled simulated.' });
    } catch (err) {
      if (err instanceof RunObsError) return res.status(err.status).json({ error: err.code, message: err.message });
      reportFailure('runs-id', err);
      return res.status(500).json({ error: 'server_error', message: 'The lab could not rebuild this run (the server log says why).' });
    }
  });

  return router;
}
