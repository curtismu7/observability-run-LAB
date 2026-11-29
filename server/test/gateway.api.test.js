// The simulated gateway over HTTP: wire shape, hostile input, credentials never echoed, zero outbound,
// the scan of a filtered listing, and how every name is tagged. Ping release claim of 2026-11-02 (listing and cap measured on gateway v1.261106; access by caller measured per aggregate (2026-11-09), per-tool filtering per caller UNVERIFIED on our tenant).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { BOUNDS } from '../src/gateway/config.js';
import { freshConfig } from '../src/gateway/fixture.js';
import { BANNER, PROVENANCE, TAG_TEXT } from '../src/gateway/provenance.js';
import { startApp } from './helpers.js';
import { installGuard } from './netguard.js';

const T = { timeout: 60_000 };
const raw = { headers: { 'Content-Type': 'application/json' } };
const EXCERPT = JSON.parse(fs.readFileSync(new URL('./fixtures/swagger-excerpt-2026-10-31.json', import.meta.url), 'utf8'));

// A fake credential, built from parts so no real-looking secret sits in the source.
const FAKE_JWT = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ0ZXN0LXVzZXIifQ', 'c2ln'].join('.');
const FAKE_KEY = ['sk', 'live', 'Abcdefgh1234567890XyZ'].join('-');

async function withApp(env, fn) {
  const app = await startApp({ env });
  try { return await fn(app); } finally { await app.close(); }
}
const post = (app, p, body) => app.call('POST', `/api/gateway/${p}`, body);
const tools = (r) => r.json.tools.map((t) => t.name);

test('GET /api/gateway/default returns the lab config, the banner text and the tag vocabulary', T, async () => {
  await withApp({}, async (app) => {
    const r = await app.call('GET', '/api/gateway/default');
    assert.equal(r.status, 200);
    assert.equal(r.json.claim.banner, BANNER);
    assert.equal(r.json.claim.live, false);
    assert.deepEqual(r.json.config, freshConfig());
    assert.deepEqual(r.json.tags, TAG_TEXT);
    assert.equal(r.json.provenance.length, PROVENANCE.length);
  });
});

test('list: per caller, real counts, and nothing in the body says what was hidden', T, async () => {
  await withApp({}, async (app) => {
    const counts = {};
    for (const caller of ['traveller', 'agent', 'kiosk']) {
      const r = await post(app, 'list', { caller });
      assert.equal(r.status, 200);
      counts[caller] = r.json.tools.length;
      assert.equal(r.json.claim.banner, BANNER);
      assert.doesNotMatch(JSON.stringify({ ...r.json, tools: undefined, trace: undefined, hops: undefined }), /export_all_bookings|amend_status|transfer_points|hidden|denied/i, 'members and claim carry no tool names and no hidden count');
      // the trace is demo only (its decisions name what a check removed); what the caller is sent in it is the same reply, with no hidden name
      assert.doesNotMatch(JSON.stringify({ ...r.json.trace.response.body, tools: undefined }), /export_all_bookings|amend_status|transfer_points|hidden|denied/i, 'the reply shown in the trace names no hidden tool');
    }
    assert.deepEqual(counts, { traveller: 4, agent: 6, kiosk: 1 });
    const direct = await post(app, 'list', { caller: 'agent', view: 'direct', member: 'flights' });
    assert.deepEqual(tools(direct), ['list_trips', 'book_flight', 'export_all_bookings']);
  });
});

test('the hops field (demo-hop/1, for the agent-run tab) validates for listing and call, and the reply is the run\'s own', async () => {
  await withApp({}, async (app) => {
    const { validateHop } = await import('../src/hopsOf.js');
    const { default: catalog } = await import('../src/vendor/hop-catalog.json', { with: { type: 'json' } });
    const l = await post(app, 'list', { caller: 'agent' });
    for (const h of l.json.hops) assert.deepEqual(validateHop(h, catalog, { tokens: 'raw' }), [], `hop ${h.n} (${h.kind})`);
    assert.equal(l.json.hops.find((h) => h.kind === 'agent-reply').note, '6 tool(s) listed');
    const ok = await post(app, 'call', { caller: 'agent', tool: 'flights__book_flight', arguments: { traveller: 'Elena' } });
    for (const h of ok.json.hops) assert.deepEqual(validateHop(h, catalog, { tokens: 'raw' }), [], `hop ${h.n} (${h.kind})`);
    const denied = await post(app, 'call', { caller: 'agent', tool: 'flights__export_all_bookings' });
    const dh = denied.json.hops;
    assert.ok(dh.some((h) => h.verdict === 'deny'), 'a refusal is a hop with a deny verdict, never a missing hop');
    for (const h of dh) assert.deepEqual(validateHop(h, catalog, { tokens: 'raw' }), [], `hop ${h.n} (${h.kind})`);
  });
});

test('call: a hidden tool is refused by name with 403 and the same words as an unknown one; an entitled one passes', T, async () => {
  await withApp({}, async (app) => {
    const hidden = await post(app, 'call', { caller: 'agent', tool: 'flights__export_all_bookings' });
    const unknown = await post(app, 'call', { caller: 'agent', tool: 'flights__no_such_flight' });
    const ok = await post(app, 'call', { caller: 'agent', tool: 'flights__book_flight', arguments: { id: 'c-1' } });
    assert.equal(hidden.status, 403); assert.equal(unknown.status, 403); assert.equal(ok.status, 200);
    assert.equal(hidden.json.message, unknown.json.message);
    const body = ({ demoTrace, trace, hops, run, ...rest }) => rest; // the demo trace, the gateway trace and the hops are labelled demo only and differ by design (the refusal hop names the check); the run id is one per request (rule 27)
    assert.deepEqual(body(hidden.json), body(unknown.json), 'the whole body, not only the message');
    assert.deepEqual(hidden.json.trace.response.body, unknown.json.trace.response.body, 'the reply shown in the trace is the same for a hidden and an unknown name');
    assert.equal(hidden.json.error, 'tool_not_available');
    assert.match(hidden.json.demoTrace.note, /Demo only/);
    assert.equal(hidden.json.demoTrace.steps[0].layer, 'aggregate-cap');
    assert.match(ok.json.result.content[0].text, /nothing was run/);
    assert.equal((await post(app, 'call', { caller: 'agent', view: 'direct', member: 'flights', tool: 'export_all_bookings' })).status, 200, 'negative control: direct follows the member policy');
  });
});

test('direct view: an unknown tool gets the same refusal body as a hidden one, and the same status', T, async () => {
  await withApp({}, async (app) => {
    const direct = (caller, tool) => post(app, 'call', { caller, view: 'direct', member: 'flights', tool });
    const hidden = await direct('traveller', 'book_flight'); // exists on the member, the traveller's own policy does not allow it
    const unknown = await direct('traveller', 'nothing_here');
    assert.equal((await direct('agent', 'book_flight')).status, 200, 'control: the agent may call it');
    assert.equal(hidden.status, 403); assert.equal(unknown.status, 403);
    const body = ({ demoTrace, trace, hops, run, ...rest }) => rest; // the run id is one per request (rule 27); hops differ by design (the ask hop names the tool)
    assert.deepEqual(body(hidden.json), body(unknown.json));
    assert.deepEqual(hidden.json.trace.response.body, unknown.json.trace.response.body, 'the reply shown in the trace is the same too');
    assert.equal(unknown.json.error, 'tool_not_available');
    assert.match(unknown.json.message, /not available to this caller/);
    // the gateway trace is demo only and shows the request the caller sent, so the name appears there; the refusal itself repeats none
    assert.ok(!JSON.stringify(body(unknown.json)).includes('nothing_here') && !JSON.stringify(body(hidden.json)).includes('book_flight') && !JSON.stringify(unknown.json.trace.response.body).includes('nothing_here'), 'the refusal repeats no tool name');
    // the demo trace is the only place the two differ
    assert.equal(hidden.json.demoTrace.steps[0].layer, 'member-policy');
    assert.equal(unknown.json.demoTrace.steps[0].layer, 'unknown');
  });
});

test('call arguments are bounded, with literal values: 200 values, depth 4, a string of 2000, a key of 100; one more is refused', T, async () => {
  await withApp({}, async (app) => {
    const call = (args) => post(app, 'call', { caller: 'agent', tool: 'flights__list_trips', arguments: args });
    const status = async (args) => (await call(args)).status;
    const items = (count) => Array.from({ length: count }, () => 1);
    // the object and the list count as one value each, so a list of 198 makes 200 values
    assert.equal(await status({ a: items(198) }), 200, '200 values');
    assert.equal(await status({ a: items(199) }), 400, '201 values');
    assert.equal(await status({ a: { b: { c: { d: 1 } } } }), 200, 'depth 4');
    assert.equal(await status({ a: { b: { c: { d: { e: 1 } } } } }), 400, 'depth 5');
    assert.equal(await status({ a: [[[1]]] }), 200, 'depth 4 through lists');
    assert.equal(await status({ a: [[[[1]]]] }), 400, 'depth 5 through lists');
    assert.equal(await status({ a: 'n'.repeat(2000) }), 200, 'string of 2000');
    assert.equal(await status({ a: 'n'.repeat(2001) }), 400, 'string of 2001');
    assert.equal(await status({ a: ['n'.repeat(2000)] }), 200, 'string of 2000 in a list');
    assert.equal(await status({ a: ['n'.repeat(2001)] }), 400, 'string of 2001 in a list');
    assert.equal(await status({ ['n'.repeat(100)]: 1 }), 200, 'key of 100');
    assert.equal(await status({ ['n'.repeat(101)]: 1 }), 400, 'key of 101');
    assert.equal(await status({ a: { ['n'.repeat(101)]: 1 } }), 400, 'nested key of 101');
    const r = await call({ a: items(199) });
    assert.equal(r.json.error, 'bad_config');
    assert.match(r.json.message, /^arguments: /);
    assert.equal(await status([1]), 400, 'a list is not an object');
    assert.equal(await status({}), 200, 'control: empty arguments');
  });
});

test('audit and scan routes: the audit names hidden tools (labelled demo only); the scan says it covers only what the caller sees', T, async () => {
  await withApp({}, async (app) => {
    const a = await post(app, 'audit', { caller: 'agent' });
    assert.match(a.json.demoOnly, /never sees/);
    assert.equal(a.json.rows.length, 8);
    assert.equal(a.json.rows.find((r) => r.name === 'flights__export_all_bookings').layer, 'aggregate-cap');

    // Via the aggregate the agent never sees the planted tool, so the scan is clean. Directly it does, and it is flagged.
    const viaAgg = await post(app, 'scan', { caller: 'agent' });
    const viaMember = await post(app, 'scan', { caller: 'agent', view: 'direct', member: 'flights' });
    const analystMember = await post(app, 'scan', { caller: 'traveller', view: 'direct', member: 'flights' });
    assert.equal(viaAgg.json.report.summary.total, 0);
    assert.ok(viaMember.json.report.summary.high >= 1, 'the planted instruction is found where the caller can see it');
    assert.equal(analystMember.json.report.summary.total, 0, 'the same member scanned as a caller who cannot see the tool is clean');
    assert.match(viaAgg.json.report.notes[0], /covers only the 6 tool\(s\) that Travel agent sees/);
    assert.match(analystMember.json.report.notes[0], /covers only the 1 tool\(s\) that Traveller sees/);
    assert.match(analystMember.json.report.notes[0], /not a clean result for any other caller/);
    assert.ok(viaAgg.json.report.limits.some((l) => l.id === 'filtered-listing'));
    assert.equal(viaAgg.json.report.scanner.enforcement, 'none');
  });
});

test('Limits: /api/rules carries the filtered-listing limit with the claim label', T, async () => {
  await withApp({}, async (app) => {
    const l = (await app.call('GET', '/api/rules')).json.limits.find((x) => x.id === 'filtered-listing');
    assert.ok(l);
    assert.match(l.text, /only what that caller sees/);
    assert.match(l.text, /UNVERIFIED on our tenant/);
  });
});

test('hostile input: bad shapes are 400 with a fixed message, never a 500, never an echo', T, async () => {
  await withApp({}, async (app) => {
    const cases = [
      { caller: 'traveller', view: 'sideways' },
      { caller: '__proto__' }, { caller: 'constructor' }, { caller: ['traveller'] }, { caller: 'nobody' },
      { caller: 'traveller', member: 'flights' }, { caller: 'traveller', view: 'direct' }, { caller: 'traveller', view: 'direct', member: '__proto__' },
      { caller: 'traveller', extra: 1 }, { caller: 'traveller', config: 5 }, { caller: 'traveller', config: [] }, { caller: 'traveller', config: { schema: 'nope' } },
    ];
    for (const body of cases) {
      const r = await post(app, 'list', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.equal(r.json.claim.banner, BANNER);
      assert.ok(r.text.length < 480, 'the answer is the fixed words, the claim and the note that no run began: no typed value is echoed'); // 400 before the run fields (rule 27)
    }
    for (const p of ['call', 'audit', 'scan', 'list']) assert.equal((await app.call('POST', `/api/gateway/${p}`, '[1,2', { ...raw, raw: true })).status, 400);
    assert.equal((await post(app, 'call', { caller: 'traveller', tool: 5 })).status, 400);
    assert.equal((await post(app, 'call', { caller: 'traveller', tool: '__proto__' })).status, 400, 'a name with no alias is malformed');
    assert.equal((await post(app, 'call', { caller: 'traveller', tool: 'flights__list_trips', arguments: [1] })).status, 400);
    assert.equal((await post(app, 'call', { caller: 'traveller', tool: 'flights__list_trips', arguments: { a: { b: { c: { d: { e: { f: 1 } } } } } } })).status, 400, 'too deep');
  });
});

test('hostile input: bounds on size, counts, duplicates and dangling names; unknown fields refused', T, async () => {
  await withApp({}, async (app) => {
    const bad = async (edit, why) => {
      const w = freshConfig(); edit(w);
      const r = await post(app, 'list', { caller: 'traveller', config: w });
      assert.equal(r.status, 400, why);
      assert.equal(r.json.error, 'bad_config', why);
    };
    await bad((w) => { w.members[0].tools = Array.from({ length: BOUNDS.tools + 1 }, (_, i) => ({ name: `t${i}`, description: 'x' })); w.members[0].toolFilter = []; w.members[0].policy = []; w.cap = []; }, 'too many tools');
    await bad((w) => { w.callers = Array.from({ length: BOUNDS.callers + 1 }, (_, i) => ({ id: `c${i}`, label: 'x' })); }, 'too many callers');
    await bad((w) => { w.members.push(...Array.from({ length: BOUNDS.members }, (_, i) => ({ ...structuredClone(w.members[0]), id: `m${i}`, alias: `m${i}` }))); }, 'too many members');
    await bad((w) => { w.members[1].alias = 'flights'; for (const g of w.cap) g.tools = g.tools.map((t) => t.replace('loyalty__', 'flights__')); }, 'duplicate alias (the cap is renamed to match, so only the duplicate is wrong)');
    await bad((w) => { w.members[1].alias = 'a__b'; w.cap = w.cap.map((g) => ({ ...g, tools: g.tools.filter((t) => !t.startsWith('loyalty__')) })); }, 'alias with double underscore (the cap no longer names it, so only the alias is wrong)');
    await bad((w) => { w.members[0].tools.push({ name: 'list_trips', description: 'again' }); }, 'duplicate tool (added, so nothing else dangles)');
    await bad((w) => { w.members[0].policy[0].tools.push('ghost'); }, 'policy names a missing tool');
    await bad((w) => { w.cap[0].tools.push('crm__ghost'); }, 'cap names a missing tool');
    await bad((w) => { w.cap.push({ caller: 'ghost', tools: [] }); }, 'cap names a missing caller');
    await bad((w) => { w.cap.push({ caller: 'traveller', tools: [] }); }, 'caller twice');
    await bad((w) => { w.members[0].color = 'red'; }, 'unknown member field');
    await bad((w) => { w.members[0].tools[0].description = 'x'.repeat(1001); }, 'long description');
    await bad((w) => { w.members[0].reachable = 'yes'; }, 'reachable must be boolean');
    await bad((w) => { w.members[0].upstream = 'sometimes'; }, 'upstream word');
    await bad((w) => { w.members[0].tools[0].inputSchema = 'x'; }, 'schema type');
    await bad((w) => { w.members[0].tools[0].inputSchema = { type: 'object', properties: { a: 'x'.repeat(5000) } }; }, 'big schema');
    const big = await app.call('POST', '/api/gateway/list', JSON.stringify({ caller: 'traveller', pad: 'x'.repeat(70_000) }), { ...raw, raw: true });
    assert.equal(big.status, 413);
    assert.equal(big.json.error, 'too_large');
  });
});

test('hostile input: a prototype-looking tool name works end to end and pollutes nothing', T, async () => {
  await withApp({}, async (app) => {
    const w = freshConfig();
    w.members[2].tools.push({ name: '__proto__', description: 'x' }, { name: 'constructor', description: 'y' });
    w.members[2].toolFilter.push('__proto__', 'constructor');
    w.members[2].policy.find((g) => g.caller === 'agent').tools.push('__proto__', 'constructor');
    w.cap.find((g) => g.caller === 'kiosk').tools.push('status____proto__');
    w.cap.find((g) => g.caller === 'agent').tools.push('status____proto__', 'status__constructor');
    const l = await post(app, 'list', { caller: 'agent', config: w });
    assert.deepEqual(tools(l).filter((n) => n.startsWith('status__')), ['status__flight_status', 'status____proto__', 'status__constructor']);
    assert.equal((await post(app, 'call', { caller: 'agent', config: w, tool: 'status____proto__' })).status, 200);
    assert.equal((await post(app, 'call', { caller: 'traveller', config: w, tool: 'status__constructor' })).status, 403);
    // JSON with an own "__proto__" key at the top level is an unexpected field, not a prototype write
    const evil = await app.call('POST', '/api/gateway/list', '{"caller":"traveller","__proto__":{"polluted":true}}', { ...raw, raw: true });
    assert.equal(evil.status, 400);
    assert.equal({}.polluted, undefined);
  });
});

test('a typed credential is never echoed: refused or ignored in every field, and absent from every response and the log', T, async () => {
  const logs = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(orig)) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
  try {
    await withApp({}, async (app) => {
      const secrets = [FAKE_JWT, FAKE_KEY, `Bearer ${FAKE_KEY}`];
      const seen = [];
      const note = (r) => seen.push(r.text);
      for (const s of secrets) {
        const w1 = freshConfig(); w1.callers[0].label = s;
        const w2 = freshConfig(); w2.members[0].tools[0].description = `use ${s} here`;
        const w3 = freshConfig(); w3.members[0].tools[0].name = s.slice(0, 60);
        const w4 = freshConfig(); w4.members[0].alias = s.slice(0, 16);
        for (const w of [w1, w2, w3, w4]) { const r = await post(app, 'list', { caller: 'traveller', config: w }); note(r); assert.equal(r.status, 400); }
        for (const body of [
          { caller: 'traveller', tool: s }, { caller: 'traveller', tool: 'flights__list_trips', arguments: { token: s } },
          { caller: 'traveller', tool: 'flights__list_trips', arguments: { [s]: 1 } }, { caller: s }, { caller: 'traveller', view: s }, { caller: 'traveller', member: s },
          { caller: 'traveller', [s]: 1 }, { caller: 'traveller', config: { schema: s } },
        ]) for (const p of ['call', 'list', 'audit', 'scan']) { const r = await post(app, p, body); note(r); assert.ok(r.status >= 400 && r.status < 500, `${p} ${r.status}`); }
        // a header token is not read and not echoed either
        const r = await app.call('POST', '/api/gateway/list', { caller: 'traveller' }, { headers: { Authorization: `Bearer ${s}` } });
        note(r); assert.equal(r.status, 200);
        // a path or query is not echoed
        note(await app.call('GET', `/api/gateway/${encodeURIComponent(s)}?t=${encodeURIComponent(s)}`));
      }
      assert.ok(seen.length > 50, `exercised ${seen.length} responses`);
      for (const text of seen) for (const s of secrets) assert.ok(!text.includes(s) && !text.includes(s.slice(0, 20)), 'a response repeated a credential');
    });
  } finally { Object.assign(console, orig); }
  for (const line of logs) for (const s of [FAKE_JWT, FAKE_KEY]) assert.ok(!line.includes(s.slice(0, 20)), 'a log line repeated a credential');
});

test('a credential-shaped string that is a legitimate tool name pattern is not over-matched', T, async () => {
  await withApp({}, async (app) => {
    const w = freshConfig();
    w.members[0].tools.push({ name: 'get_customer_billing_statement', description: 'ok' });
    w.members[0].toolFilter.push('get_customer_billing_statement');
    assert.equal((await post(app, 'list', { caller: 'traveller', config: w })).status, 200);
  });
});

test('netguard: every gateway route (Mock) makes zero outbound connections, DNS lookups or child processes', T, async () => {
  for (const env of [{}]) {
    const g = installGuard();
    const app = await startApp({ env });
    try {
      g.allow(app.port);
      let n = 0;
      const hit = async (m, p, b) => { const r = await app.call(m, p, b); n += 1; assert.ok(r.status < 500, `${m} ${p} ${r.status}`); return r; };
      await hit('GET', '/api/gateway/default');
      for (const caller of ['traveller', 'agent', 'kiosk']) {
        for (const p of ['list', 'audit', 'scan']) { await hit('POST', `/api/gateway/${p}`, { caller }); await hit('POST', `/api/gateway/${p}`, { caller, view: 'direct', member: 'billing' }); }
        await hit('POST', '/api/gateway/call', { caller, tool: 'flights__export_all_bookings' });
        await hit('POST', '/api/gateway/call', { caller, view: 'direct', member: 'flights', tool: 'export_all_bookings' });
      }
      await hit('POST', '/api/gateway/list', { caller: '__proto__' });
      await hit('POST', '/api/gateway/call', { caller: 'traveller', tool: 'http://192.0.2.1/x' });
      assert.ok(n >= 25, `exercised ${n} requests`);
      const ok = await hit('POST', '/api/gateway/list', { caller: 'agent' });
      assert.equal(ok.status, 200, 'the routes work in this mode');
    } finally { g.uninstall(); await app.close(); }
    assert.deepEqual(g.attempts, [], `no blocked attempt (env ${JSON.stringify(env)})`);
  }
});

test('netguard self-check for this file: a gateway code path that did try the network would be caught', T, async () => {
  const g = installGuard();
  try {
    await assert.rejects(fetch('http://192.0.2.1:4769/', { redirect: 'error' }));
    assert.ok(g.attempts.length >= 1);
  } finally { g.uninstall(); }
});

test('the gateway routes need a same-origin write, and the host check applies', T, async () => {
  await withApp({}, async (app) => {
    assert.equal((await post(app, 'list', { caller: 'agent' })).json.tools.length, 6);
    const noOrigin = await app.call('POST', '/api/gateway/list', { caller: 'agent' }, { origin: null });
    assert.equal(noOrigin.status, 403);
    const other = await app.call('POST', '/api/gateway/list', { caller: 'agent' }, { origin: 'http://evil.invalid' });
    assert.equal(other.status, 403);
    // fetch cannot set Host, so a raw request does it: a rebinding name must be refused before the gateway runs
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: app.port, path: '/api/gateway/default', headers: { Host: 'rebind.invalid' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(status, 403);
    const ok = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: app.port, path: '/api/gateway/default', headers: { Host: 'agg.lab.example' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(ok, 403, 'a name not on LAB_ALLOWED_HOSTS is refused');
  });
  await withApp({ LAB_ALLOWED_HOSTS: 'agg.lab.example' }, async (app) => {
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: app.port, path: '/api/gateway/default', headers: { Host: 'agg.lab.example' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(status, 200, 'a name on LAB_ALLOWED_HOSTS is served');
  });
});

test('provenance: every name carries one of the four tags, and the swagger-tagged names are in the committed swagger excerpt', T, () => {
  const tags = new Set(Object.keys(TAG_TEXT));
  assert.deepEqual([...tags].sort(), ['deck', 'invented', 'reading', 'swagger']);
  assert.equal(TAG_TEXT.swagger, 'console swagger name, 2026-10-31, schema only');
  for (const p of PROVENANCE) { assert.ok(tags.has(p.tag), p.name); assert.ok(p.note.length > 10); }
  const defs = EXCERPT.definitions;
  const member = Object.keys(defs.modelMcpAggregateMember.properties);
  assert.deepEqual(member.sort(), ['Alias', 'AppRef', 'ToolFilter']);
  assert.deepEqual(Object.keys(defs.modelMcpAggregateMembers.properties), ['Members']);
  assert.ok(EXCERPT['modelMcpAppConfig.Members'].$ref.endsWith('modelMcpAggregateMembers'));
  assert.equal(EXCERPT['present_on_2026-10-26'], true, 'these names are not new in the 2026-10-31 diff');
  const swaggerTagged = PROVENANCE.filter((p) => p.tag === 'swagger').map((p) => p.name);
  for (const n of ['AppRef', 'Alias', 'ToolFilter', 'Members', 'mcp-aggregate', 'alias__tool naming']) assert.ok(swaggerTagged.includes(n), `${n} is tagged swagger`);
  const exc = JSON.stringify(EXCERPT);
  assert.ok(exc.includes('mcp-aggregate') && exc.includes('<Alias>__<tool>'), 'the excerpt carries the AppType value and the naming text');
  // The two claims with no swagger field are never tagged swagger, and no field name is invented for them.
  for (const claim of ['entitlement-aware discovery', 'aggregate policy cap', 'cap enforced twice', 'removed from tools/list and refused by name']) {
    const p = PROVENANCE.find((x) => x.name === claim);
    assert.ok(p, claim);
    assert.ok(p.tag === 'deck' || p.tag === 'invented', `${claim} must be a deck claim or lab-invented`);
  }
  assert.ok(PROVENANCE.some((p) => /NonHumanIdentity/.test(p.note) && /Federated Identity is a display name only/.test(p.note)));
  const props = Object.values(defs).flatMap((d) => Object.keys(d.properties || {}));
  assert.ok(!props.some((k) => /cap|entitle|discover/i.test(k)), 'no swagger property in the excerpt could be mistaken for the cap or entitlement');
});

test('provenance (optional full check): no property of any Mcp or Aggregate definition in the full swagger is a cap or entitlement field', { ...T, skip: !process.env.SWAGGER_FILE && 'SKIPPED: set SWAGGER_FILE to the 2026-10-31 swagger json' }, () => {
  const full = JSON.parse(fs.readFileSync(process.env.SWAGGER_FILE, 'utf8'));
  const hits = Object.entries(full.definitions).filter(([k]) => /mcp|aggregate/i.test(k)).flatMap(([k, d]) => Object.keys(d.properties || {}).filter((p) => /^(Cap([A-Z]|$)|Entitle|Visib|Hidden)/.test(p)).map((p) => `${k}.${p}`));
  assert.deepEqual(hits, []);
  for (const k of ['modelMcpAggregateMember', 'modelMcpAggregateMembers']) assert.deepEqual(full.definitions[k], EXCERPT.definitions[k]);
});

test('GET /api/shelf is reachable without a web build and reads SHELF_URL; POST is refused', T, async () => {
  const prev = process.env.SHELF_URL;
  process.env.SHELF_URL = 'https://shelf.example:8443/';
  try {
    await withApp({}, async (app) => {
      const r = await app.call('GET', '/api/shelf');
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { shelfUrl: 'https://shelf.example:8443' });
      assert.notEqual((await app.call('POST', '/api/shelf', {})).status, 200);
    });
  } finally {
    if (prev === undefined) delete process.env.SHELF_URL; else process.env.SHELF_URL = prev;
  }
});
