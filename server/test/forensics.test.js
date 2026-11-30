import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { createGatewayRouter } from '../src/gateway/routes.js';
import { freshConfig, DEFAULT_CONFIG } from '../src/gateway/fixture.js';
import { createRunLog } from '../src/runObs.js';
import { persistRun } from '../src/forensics.js';
import { openIncident, capDropped, readPersisted, EXFIL_HOP, timelineEntry } from '../src/forensics.js';

const post = (app, p, body, headers = {}) => new Promise((resolve) => {
  const data = JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: app.port, path: `/api/gateway${p}`, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), origin: `http://127.0.0.1:${app.port}`, ...headers } }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}'), text }));
  });
  req.on('error', (e) => resolve({ status: 0, json: {}, text: String(e) }));
  req.write(data); req.end();
});
const get = (app, p) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port: app.port, path: `/api/gateway${p}`, headers: { host: `127.0.0.1:${app.port}` } }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(text || '{}'), text }); } catch { resolve({ status: res.statusCode, json: {}, text }); } });
  }).on('error', (e) => resolve({ status: 0, json: {}, text: String(e) }));
});

async function withApp(t, { env = {} } = {}, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obsrun-fx-'));
  const app = express();
  void t;
  app.use(express.json({ limit: '64kb' }));
  let server;
  const mode = env.mode || 'mock';
  app.use('/api/gateway', createGatewayRouter({
    getMode: () => mode,
    env: { ...env, OBSRUN_DATA_DIR: dir },
    runs: createRunLog({ persist: (r) => persistRun({ OBSRUN_DATA_DIR: dir }, r) }),
  }));
  const cfgField = {};
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  const inst = { port: server.address().port, dir };
  try { await fn(inst); } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

// config: the routes need a config passed in the body; the lab's own tests build one. Use a helper shape: { config: fresh, view, caller, ... }
const cfg = () => ({ schema: DEFAULT_CONFIG.schema, ...structuredClone(DEFAULT_CONFIG) });

test('the timeline (GET /runs) answers the runs the lab kept, newest first, with who/what/where/when', async () => {
  await withApp({}, {}, async (app) => {
    await post(app, '/call', { config: cfg(), view: 'aggregate', caller: 'agent', tool: 'flights__book_flight', arguments: { traveller: 'Elena Novak' } });
    await post(app, '/call', { config: cfg(), view: 'aggregate', caller: 'agent', tool: 'flights__export_all_bookings' });
    const r = await get(app, '/runs');
    assert.equal(r.status, 200);
    assert.ok(r.json.runs.length >= 2, 'both calls are in the timeline');
    assert.deepEqual([...r.json.runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).map((x) => x.id), r.json.runs.map((x) => x.id), 'newest first');
    const refusal = r.json.runs.find((x) => x.tool === 'flights__export_all_bookings');
    assert.equal(refusal.outcome, 'refused', 'outside an incident window the hidden tool is refused');
    assert.equal(refusal.where.split('@')[0].trim(), 'privilege', 'the deciding layer is named');
    assert.match(refusal.who, /agent/i, 'the caller is named');
  });
});

test('the incident: the window opens, the hidden export succeeds, the run is marked incident and the trace carries the fake external POST', async () => {
  await withApp({}, {}, async (app) => {
    const open = await post(app, '/incident', { confirm: true });
    assert.equal(open.status, 200);
    assert.equal(open.json.open, true);
    const r = await post(app, '/call', { config: cfg(), view: 'aggregate', caller: 'agent', tool: 'flights__export_all_bookings' });
    assert.equal(r.status, 200, 'inside the window the export succeeds');
    assert.equal(r.json.incident, true);
    assert.deepEqual(r.json.trace.exfil, EXFIL_HOP, 'the fake external POST is in the trace');
    assert.ok(r.json.trace.decisions.some((d) => d.id === 'check-aggregate-cap' && d.basis === 'dropped'), 'the cap decision says dropped');
    const id = r.json.run.id;
    const one = await get(app, `/runs/${id}`);
    assert.equal(one.status, 200);
    assert.equal(one.json.incident, true);
    assert.equal(one.json.timeline.outcome, 'incident');
    const list = await get(app, '/runs?outcome=incident');
    assert.ok(list.json.runs.some((x) => x.id === id), 'the incident is filterable');
    // close the window: the tool is hidden again
    const close = await post(app, '/incident', { confirm: true });
    assert.equal(close.json.open, false);
    const after = await post(app, '/call', { config: cfg(), view: 'aggregate', caller: 'agent', tool: 'flights__export_all_bookings' });
    assert.equal(after.status, 403, 'outside the window the same tool is refused again');
  });
});

test('incident guards: no confirm is 400; unknown query field is 400; bad limit is 400; bad outcome is 400', async () => {
  await withApp({}, {}, async (app) => {
    assert.equal((await post(app, '/incident', {})).status, 400);
    assert.equal((await get(app, '/runs?bogus=1')).status, 400);
    assert.equal((await get(app, '/runs?limit=501')).status, 400);
    assert.equal((await get(app, '/runs?outcome=nope')).status, 400);
  });
});

test('persistence: runs land in runs.jsonl masked, and a corrupt trailing line is skipped and counted', async () => {
  await withApp({ OBSRUN_DATA_DIR: undefined }, {}, async (app) => {
    const r = await post(app, '/call', { config: cfg(), view: 'aggregate', caller: 'agent', tool: 'flights__book_flight', arguments: { traveller: 'Elena Novak' } });
    const id = r.json.run.id;
    const file = path.join(app.dir, 'runs.jsonl');
    assert.ok(fs.existsSync(file), 'the file exists');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const header = lines.find((l) => l.type === 'run' && l.id === id);
    assert.ok(header, 'a run header line exists');
    // the masker's guarantee: credentials, emails, JWTs, keys and secret-named fields never survive; a typed
    // plain name is not a credential and may survive (the panel shows it too, capped). Assert the credential case.
    assert.ok(!/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/.test(JSON.stringify(lines)) && !/eyJ/.test(JSON.stringify(lines)), 'no credential, JWT or key survives into the file');
    fs.appendFileSync(file, '{corrupt');
    const read = readPersisted({ OBSRUN_DATA_DIR: app.dir });
    assert.equal(read.skippedCorrupt, 1);
    assert.ok(read.runs.some((x) => x.id === id));
  });
});

test('timelineEntry: who is the sign-in person + caller; what is the tool; where is the deciding layer', () => {
  const run = { id: 'call-x', kind: 'call', source: 'mock', startedAt: '2026-11-29T10:00:00Z', endedAt: '2026-11-29T10:00:00Z', caller: 'agent', tool: 'flights__book_flight', incident: false, events: [
    { layer: 'person', outcome: 'info', who: 'elena.novak' },
    { layer: 'agent', outcome: 'info', who: 'agent' },
    { layer: 'privilege', outcome: 'refused', who: 'agent' },
    { layer: 'gateway', outcome: 'info', who: 'agent' },
  ] };
  const t = timelineEntry(run);
  assert.match(t.who, /elena.novak/);
  assert.equal(t.tool, 'flights__book_flight');
  assert.equal(t.outcome, 'refused');
  assert.match(t.where, /^privilege/);
});

test('capDropped: only agent + export_all_bookings inside the window', () => {
  assert.equal(capDropped('export_all_bookings', 'agent', () => 0), false, 'window closed');
  // open with a fake clock far in the future
  const now = 1_000_000_000_000;
  openIncident(() => now);
  assert.equal(capDropped('export_all_bookings', 'agent', () => now + 1000), true);
  assert.equal(capDropped('export_all_bookings', 'kiosk', () => now + 1000), false, 'only the agent caller');
  assert.equal(capDropped('list_trips', 'agent', () => now + 1000), false, 'only the hidden export');
  openIncident(() => now + 61_000); // toggles closed
});
