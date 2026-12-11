// Real mode of the run page, against a stub gateway on a loopback test port. The stub copies the caller's
// key into its refusal text on purpose, so these tests prove the key never reaches a response.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { readRefusal, realConfig } from '../src/gateway/real.js';
import { createGatewayRouter } from '../src/gateway/routes.js';
import { startHttpServer } from '../src/index.js';
import { startApp } from './helpers.js';
import { consoleDataOf } from '../../web/src/agent-run-tab/consoleData.js';

const T = { timeout: 60_000 };
// Fake keys, built from parts so no real-looking secret sits in the source.
const KEY_A = ['lab', 'traveller', 'key', '0123456789'].join('-');
const KEY_B = ['lab', 'kiosk', 'key', '9876543210'].join('-');

// Apps: full lists three tools for A and one for B; limited lists one; none refuses at initialize.
const EXPORT = 'flights__export_all_bookings';
const LISTS = { full: { [KEY_A]: ['crm__find', 'crm__export', 'wiki__search'], [KEY_B]: ['wiki__search'] }, limited: { [KEY_A]: ['crm__find'], [KEY_B]: ['crm__find'] } };

async function startStub() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const key = (req.headers.authorization || '').replace(/^Bearer /, '');
      const app = req.url.split('/')[1];
      if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
      const msg = JSON.parse(body || '{}');
      seen.push({ app, method: msg.method, name: msg.params?.name, arguments: msg.params?.arguments });
      const reply = (o) => { res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...o })); };
      if (![KEY_A, KEY_B].includes(key)) { res.writeHead(401).end(`unauthorized ${key}`); return; }
      if (app === 'none') { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'request refused by policy' } })); return; }
      if (msg.method === 'initialize') return reply({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'stub' } } });
      if (msg.id === undefined) { res.writeHead(202).end(); return; }
      if (msg.method === 'tools/list') return reply({ result: { tools: LISTS[app][key].map((name) => ({ name, description: `tool ${name}` })) } });
      if (msg.method === 'tools/call') {
        return reply({ error: { code: -32600, message: `"${msg.params.name}" is not exposed by this aggregate (caller ${key})` } });
      }
      return reply({ error: { code: -32601, message: 'no' } });
    });
  });
  await new Promise((ok, no) => { srv.once('error', no); srv.listen(0, '127.0.0.1', ok); });
  return { port: srv.address().port, seen, close: () => new Promise((r) => srv.close(r)) };
}

async function withReal(extra, fn) {
  const stub = await startStub();
  const env = { OBSRUN_GW_URL: `http://127.0.0.1:${stub.port}`, OBSRUN_GW_APPS: 'full,limited,none', OBSRUN_GW_KEY_TRAVELLER: KEY_A, OBSRUN_GW_KEY_KIOSK: KEY_B, ...extra };
  const app = await startApp({ env });
  try { return await fn(app, stub); } finally { await app.close(); await stub.close(); }
}
const noKeys = (r) => { assert.ok(!r.text.includes(KEY_A) && !r.text.includes(KEY_B), 'a key reached the response'); return r; };
const real = (app) => app.call('POST', '/api/mode', { source: 'real' });
const mock = (app) => app.call('POST', '/api/mode', { source: 'mock' });

test('an unsupported Real call is refused before a settings lookup or run', async () => {
  const router = createGatewayRouter({
    getMode: () => 'real',
    real: { load: () => { throw new Error('settings lookup reached'); } },
    runs: { begin: () => { throw new Error('run reached'); } },
  });
  const app = express();
  app.use((req, _res, next) => { req.headers.origin = 'test.local'; next(); }, router);
  const srv = await startHttpServer({ app, host: '127.0.0.1', port: 0 });
  try {
    const r = await fetch(`http://127.0.0.1:${srv.port}/real/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Host: 'test.local' },
      body: JSON.stringify({ tool: 'flights__book_flight', confirm: true }),
    });
    assert.equal(r.status, 400);
    const answer = await r.json();
    assert.equal(answer.error, 'tool_not_allowed');
    assert.equal(answer.run, null);
  } finally { await srv.close(); }
});

test('GET /api/gateway/real names apps and callers, never a key', T, async () => {
  await withReal({}, async (app) => {
    const r = noKeys(await app.call('GET', '/api/gateway/real'));
    assert.equal(r.status, 200);
    assert.equal(r.json.available, true);
    assert.equal(r.json.mode, 'real', 'default: Real when it is configured');
    assert.deepEqual(r.json.apps, ['full', 'limited', 'none']);
    assert.deepEqual(r.json.callers, [{ id: 'traveller', label: 'Traveller' }, { id: 'kiosk', label: 'Kiosk' }]);
  });
});

test('Real routes refuse while the header is on Mock, and nothing is sent', T, async () => {
  await withReal({}, async (app, stub) => {
    assert.equal((await mock(app)).status, 200);
    const r = await app.call('POST', '/api/gateway/real/list', { app: 'full', caller: 'traveller' });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'mock_mode');
    assert.equal(stub.seen.length, 0);
  });
});

test('list: each app and caller gets the gateway\'s own listing; a refusal is read as a check', T, async () => {
  await withReal({}, async (app) => {
    await real(app);
    const list = async (a, c) => noKeys(await app.call('POST', '/api/gateway/real/list', { app: a, caller: c })).json;
    assert.deepEqual((await list('full', 'traveller')).tools.map((t) => t.name), ['crm__find', 'crm__export', 'wiki__search']);
    assert.deepEqual((await list('full', 'kiosk')).tools.map((t) => t.name), ['wiki__search']);
    assert.deepEqual((await list('limited', 'traveller')).tools.map((t) => t.name), ['crm__find']);
    const none = await list('none', 'traveller');
    assert.equal(none.ok, false);
    assert.equal(none.refusal.layer, 'policy');
    assert.match(none.reading, /our reading/);
  });
});

test('call: only the confirmed export name is sent and its refusal comes back scrubbed of the key', T, async () => {
  await withReal({}, async (app, stub) => {
    await real(app);
    for (const tool of ['crm__export', 'flights__book_flight', 'hidden__admin']) {
      const blocked = await app.call('POST', '/api/gateway/real/call', { app: 'limited', caller: 'traveller', tool, confirm: true });
      assert.equal(blocked.status, 400);
      assert.equal(blocked.json.error, 'tool_not_allowed');
      assert.equal(blocked.json.run, null, 'an unsupported tool begins no run');
    }
    assert.equal(stub.seen.length, 0, 'an unsupported tool sends no initialize, listing or gateway traffic at all');
    const r = noKeys(await app.call('POST', '/api/gateway/real/call', { app: 'limited', caller: 'traveller', tool: EXPORT, confirm: true }));
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, false);
    assert.equal(r.json.refusal.layer, 'tool-filter');
    assert.match(r.json.refusal.message, /\[redacted\]/);
    const realCalls = stub.seen.filter((s) => s.method === 'tools/call');
    assert.equal(realCalls.length, 1);
    assert.equal(realCalls[0].name, EXPORT);
    assert.deepEqual(realCalls[0].arguments, {}, 'the confirmed export sends exactly the framed empty arguments object');
  });
});

test('Console data is the same Real run the stub-backed route returned', T, async () => {
  await withReal({}, async (app) => {
    await real(app);
    const r = noKeys(await app.call('POST', '/api/gateway/real/call', { app: 'limited', caller: 'traveller', tool: EXPORT, confirm: true }));
    assert.equal(r.json.trace.source, 'real');
    const data = consoleDataOf(r.json, { tool: EXPORT });
    assert.ok(!JSON.stringify(data).includes(KEY_A) && !JSON.stringify(data).includes(KEY_B), 'a key reached the Console data');
    assert.equal(data.run.mode, 'real');
    assert.equal(data.run.runId, r.json.run.id);
    assert.equal(data.hops, r.json.hops);
    assert.equal(data.trace[0].trace, r.json.trace);
    assert.ok(data.hops.some((h) => h.verdict === 'deny'));
    assert.ok(data.trace[0].trace.decisions.every((d) => d.basis !== 'checked'));
    assert.deepEqual(data.tokens, []);
    assert.match(data.tokensEmpty, /agent key stays on the server/);
  });
});

test('call: a listed tool is never sent from this page; confirm, app, caller and name are checked', T, async () => {
  await withReal({}, async (app, stub) => {
    await real(app);
    const listed = await app.call('POST', '/api/gateway/real/call', { app: 'full', caller: 'traveller', tool: 'crm__find', confirm: true });
    assert.equal(listed.status, 400, 'an arbitrary listed name is rejected before any request, rather than looked up');
    assert.equal(listed.json.error, 'tool_not_allowed');
    assert.ok(!stub.seen.some((s) => s.method === 'tools/call'));
    const exportWithoutConfirmation = await app.call('POST', '/api/gateway/real/call', { app: 'full', caller: 'traveller', tool: EXPORT });
    assert.equal(exportWithoutConfirmation.status, 400);
    assert.equal(exportWithoutConfirmation.json.error, 'bad_request');
    assert.match(exportWithoutConfirmation.json.message, /confirm must be true/);
    assert.ok(!stub.seen.some((s) => s.method === 'tools/call'));
    assert.equal((await app.call('POST', '/api/gateway/real/call', { app: 'full', caller: 'traveller', tool: 'crm__nope' })).status, 400);
    assert.equal((await app.call('POST', '/api/gateway/real/call', { app: 'other', caller: 'traveller', tool: 'x', confirm: true })).status, 400);
    assert.equal((await app.call('POST', '/api/gateway/real/list', { app: 'full', caller: 'nobody' })).status, 400);
    assert.equal((await app.call('POST', '/api/gateway/real/call', { app: 'full', caller: 'traveller', tool: 'bad name!', confirm: true })).status, 400);
    assert.equal((await app.call('POST', '/api/gateway/real/list', { app: 'full', caller: 'traveller', extra: 1 })).status, 400);
    assert.ok(!stub.seen.some((s) => s.method === 'tools/call'));
  });
});

test('not configured: Real says why, the switch is refused with 409, the default is Mock', T, async () => {
  const app = await startApp({ env: {} });
  try {
    const r = await app.call('GET', '/api/gateway/real');
    assert.equal(r.json.available, false);
    assert.match(r.json.problem, /OBSRUN_GW_URL/);
    const info = await app.call('GET', '/api/info');
    assert.deepEqual(Object.keys(info.json).sort().filter((k) => k !== 'version'), ['realAvailable', 'realReason', 'source']);
    assert.equal(info.json.source, 'mock');
    assert.equal(info.json.realAvailable, false);
    assert.match(info.json.realReason, /OBSRUN_GW_URL/);
    const sw = await real(app);
    assert.equal(sw.status, 409);
    assert.equal(sw.json.source, 'mock');
    assert.equal((await app.call('POST', '/api/gateway/real/list', { app: 'x', caller: 'y' })).json.error, 'mock_mode');
  } finally { await app.close(); }
});

test('rule 19: both switch directions, exactly { source }, and the default follows the settings', T, async () => {
  await withReal({}, async (app, stub) => {
    assert.equal((await app.call('GET', '/api/info')).json.source, 'real');
    const m = (await mock(app)).json; assert.deepEqual({ ...m, version: undefined }, { source: 'mock', realAvailable: true, realReason: null, version: undefined });
    assert.equal((await app.call('GET', '/api/info')).json.source, 'mock');
    assert.equal((await real(app)).json.source, 'real');
    assert.equal((await app.call('POST', '/api/mode', { source: 'real', extra: 1 })).status, 400);
    assert.equal((await app.call('POST', '/api/mode', { source: 'both' })).status, 400);
    assert.equal((await app.call('POST', '/api/mode', { source: 'mock' }, { origin: 'http://evil.invalid' })).status, 403);
    assert.equal(stub.seen.length, 0, 'switching asks the gateway nothing');
  });
});

test('Reset (rule 3) puts the mode back to the default and asks the gateway nothing; it needs a same-origin write', T, async () => {
  await withReal({}, async (app, stub) => {
    assert.equal((await mock(app)).json.source, 'mock');
    const r = await app.call('POST', '/api/reset', {});
    assert.equal(r.status, 200);
    assert.equal(r.json.source, 'real', 'the default when Real is configured');
    assert.equal((await app.call('POST', '/api/reset', {}, { origin: 'http://evil.invalid' })).status, 403);
    assert.equal(stub.seen.length, 0);
  });
  const app = await startApp({ env: {} });
  try {
    await app.call('POST', '/api/mode', { source: 'mock' });
    assert.equal((await app.call('POST', '/api/reset', {})).json.source, 'mock', 'the default when Real is not configured');
  } finally { await app.close(); }
});

test('realConfig and readRefusal', () => {
  assert.equal(realConfig({ OBSRUN_GW_URL: 'http://gw.example.invalid', OBSRUN_GW_APPS: 'a', OBSRUN_GW_KEY_X: 'k' }).ok, false);
  assert.equal(realConfig({ OBSRUN_GW_URL: 'https://gw.example.invalid', OBSRUN_GW_APPS: 'A B', OBSRUN_GW_KEY_X: 'k' }).ok, false);
  assert.equal(realConfig({ OBSRUN_GW_URL: 'https://gw.example.invalid', OBSRUN_GW_APPS: 'a', OBSRUN_GW_KEY_X: 'has space' }).ok, false);
  assert.equal(realConfig({ OBSRUN_GW_URL: 'https://gw.example.invalid/x/y', OBSRUN_GW_APPS: 'a,b', OBSRUN_GW_KEY_X: 'k' }).origin, 'https://gw.example.invalid');
  assert.equal(readRefusal({ httpStatus: 401, message: 'MCP HTTP 401' }), 'key');
  assert.equal(readRefusal({ message: '"t" is not exposed by this aggregate' }), 'tool-filter');
  assert.equal(readRefusal({ httpStatus: 400, message: 'request refused by policy' }), 'policy');
  assert.equal(readRefusal({ message: 'connect m: failed to connect: Internal Server Error' }), 'unreachable');
  assert.equal(readRefusal({ message: 'something else' }), 'other');
});

test('readRefusal: fault words are checked first and win over policy wording (A1)', () => {
  assert.equal(readRefusal({ message: 'timed out: not allowed' }), 'unreachable');
  assert.equal(readRefusal({ message: 'unreachable, forbidden' }), 'unreachable');
  assert.equal(readRefusal({ message: 'unknown tool: not allowed' }), 'unknown');
  assert.equal(readRefusal({ message: '"t" is not exposed by this aggregate' }), 'tool-filter', 'a policy wording alone is still a refusal');
  assert.equal(readRefusal({ message: 'request is not allowed' }), 'policy');
});

test('realConfig carries the agent\'s version label, and drops one that is not a plain label', () => {
  const base = { OBSRUN_GW_URL: 'https://gw.example.invalid', OBSRUN_GW_APPS: 'a', OBSRUN_GW_KEY_X: 'k' };
  assert.equal(realConfig({ ...base, OBSRUN_GW_VERSION: 'v1.261106' }).version, 'v1.261106');
  assert.equal(realConfig(base).version, null);
  assert.equal(realConfig({ ...base, OBSRUN_GW_VERSION: '<img src=x onerror=1>' }).version, null);
  assert.equal(realConfig({ ...base, OBSRUN_GW_VERSION: 'v'.repeat(41) }).version, null);
});
