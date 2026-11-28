// Level 1 tests for the simulated gateway (Ping release claim of 2026-11-02 (listing and cap measured on gateway v1.261106; access by caller measured per aggregate (2026-11-09), per-tool filtering per caller UNVERIFIED on our tenant)). Real counts,
// each row of the test plan (prompt section 9: MCP Aggregate; MCP Catalog entitlement part) with a negative control.
// The engine is pure, so these call it directly; gateway.api.test.js drives the same engine over HTTP.
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeConfig } from '../src/gateway/config.js';
import { freshConfig } from '../src/gateway/fixture.js';
import { LAYERS, REFUSAL, audit, callAggregate, callMember, listAggregate, listMember, stageEntry, stageHop } from '../src/gateway/sim.js';

const T = { timeout: 30_000 };
const build = (edit) => { const w = freshConfig(); edit?.(w); return normalizeConfig(w); };
const names = (l) => l.tools.map((t) => t.name);
const member = (cfg, id) => cfg.members.find((m) => m.id === id);
const grant = (list, caller) => list.find((g) => g.caller === caller);

test('row MCP Aggregate: one listing, every name prefixed by its alias (real counts)', T, () => {
  const cfg = build();
  const op = listAggregate(cfg, 'agent');
  assert.equal(op.tools.length, 6);
  assert.deepEqual(names(op), ['flights__list_trips', 'flights__book_flight', 'loyalty__get_balance', 'loyalty__list_activity', 'loyalty__transfer_points', 'status__flight_status']);
  for (const t of op.tools) assert.match(t.name, /^(flights|loyalty|status)__[a-z_]+$/);
  assert.equal(listAggregate(cfg, 'traveller').tools.length, 4);
  assert.equal(listAggregate(cfg, 'kiosk').tools.length, 1);
  // negative control: a member used directly is not prefixed
  assert.deepEqual(names(listMember(cfg, member(cfg, 'flights'), 'agent')), ['list_trips', 'book_flight', 'export_all_bookings']);
});

test('row MCP Aggregate: the alias is what prefixes (rename it and the names follow)', T, () => {
  const cfg = build((w) => { w.members[1].alias = 'air'; w.cap = w.cap.map((g) => ({ ...g, tools: g.tools.map((t) => t.replace(/^loyalty__/, 'air__')) })); });
  assert.equal(names(listAggregate(cfg, 'agent')).filter((n) => n.startsWith('air__')).length, 3);
  assert.equal(names(listAggregate(cfg, 'agent')).filter((n) => n.startsWith('loyalty__')).length, 0);
});

test('row MCP Aggregate: a tool the member allows but the cap denies is hidden and refused (counts: 3 in the member, 2 through the aggregate)', T, () => {
  const cfg = build();
  const flights = member(cfg, 'flights');
  assert.equal(listMember(cfg, flights, 'agent').tools.length, 3, 'the member itself allows all three');
  const viaAgg = names(listAggregate(cfg, 'agent')).filter((n) => n.startsWith('flights__'));
  assert.deepEqual(viaAgg, ['flights__list_trips', 'flights__book_flight']);
  const r = callAggregate(cfg, 'agent', 'flights__export_all_bookings');
  assert.equal(r.ok, false);
  assert.equal(r.message, REFUSAL);
  assert.equal(r.trace[0].layer, 'aggregate-cap');
  // negative control: widen the cap and the same tool is listed and callable
  const wide = build((w) => grant(w.cap, 'agent').tools.push('flights__export_all_bookings'));
  assert.ok(names(listAggregate(wide, 'agent')).includes('flights__export_all_bookings'));
  assert.equal(callAggregate(wide, 'agent', 'flights__export_all_bookings').ok, true);
});

test('row MCP Aggregate: the cap only removes. A tool the member denies stays hidden even if the cap allows it', T, () => {
  const cfg = build((w) => grant(w.cap, 'traveller').tools.push('flights__export_all_bookings')); // the traveller is not entitled to it in the member
  assert.ok(!names(listAggregate(cfg, 'traveller')).includes('flights__export_all_bookings'));
  const r = callAggregate(cfg, 'traveller', 'flights__export_all_bookings');
  assert.equal(r.ok, false);
  assert.equal(r.trace[0].layer, 'member-policy');
});

test('row MCP Aggregate: the cap is enforced again at the member hop, on its own', T, () => {
  const cfg = build();
  const flights = member(cfg, 'flights');
  // The hop alone, as if the entry check had been skipped (a stale listing, a routing slip): it must still refuse.
  assert.equal(stageHop(cfg, flights, 'export_all_bookings', 'agent'), 'aggregate-cap');
  assert.equal(stageHop(cfg, flights, 'book_flight', 'agent'), null, 'negative control: an allowed tool passes the hop');
  assert.equal(stageHop(cfg, flights, 'book_flight', 'traveller'), 'member-policy', 'the member own policy is applied at the hop too');
  const down = build((w) => { w.members[0].reachable = false; });
  assert.equal(stageHop(down, member(down, 'flights'), 'list_trips', 'traveller'), 'unreachable');
  // The entry check alone refuses the same cap-denied tool.
  assert.equal(stageEntry(cfg, flights, 'export_all_bookings', 'agent'), 'aggregate-cap');
  // The whole call refuses at the first stage that applies and reports a passed entry when only the hop refuses.
  assert.deepEqual(callAggregate(cfg, 'agent', 'flights__export_all_bookings').trace.map((s) => s.stage), ['entry']);
});

test('row MCP Aggregate: the entry check also covers what the hop does not (ToolFilter and per-user sign-in)', T, () => {
  const cfg = build();
  const status = member(cfg, 'status');
  // status.amend_status is outside the ToolFilter AND the member policy: the hop checks the member policy first.
  assert.equal(stageHop(cfg, status, 'amend_status', 'agent'), 'member-policy');
  const looser = build((w) => { grant(w.cap, 'agent').tools.push('status__amend_status'); w.members[2].policy.find((g) => g.caller === 'agent').tools.push('amend_status'); });
  assert.equal(stageHop(looser, member(looser, 'status'), 'amend_status', 'agent'), null, 'the hop alone would let it through');
  assert.equal(stageEntry(looser, member(looser, 'status'), 'amend_status', 'agent'), 'tool-filter');
  assert.equal(callAggregate(looser, 'agent', 'status__amend_status').ok, false);
  assert.equal(stageEntry(cfg, member(cfg, 'loyalty'), 'get_balance', 'kiosk'), 'upstream-sign-in');
});

test('row MCP Aggregate: an unreachable member is reported, not silently dropped', T, () => {
  const down = build((w) => { w.members[0].reachable = false; });
  const l = listAggregate(down, 'agent');
  assert.deepEqual(l.members, [{ alias: 'flights', status: 'unreachable' }, { alias: 'loyalty', status: 'ok' }, { alias: 'status', status: 'ok' }]);
  assert.equal(l.members.length, 3, 'all three members are still reported');
  assert.equal(l.tools.length, 4, 'its two listed tools are gone and nothing else is');
  assert.equal(names(l).filter((n) => n.startsWith('flights__')).length, 0);
  assert.equal(callAggregate(down, 'agent', 'flights__list_trips').trace[0].layer, 'unreachable');
  assert.deepEqual(listMember(down, member(down, 'flights'), 'agent').members, [{ alias: 'flights', status: 'unreachable' }]);
  // negative control: reachable again
  const up = listAggregate(build(), 'agent');
  assert.deepEqual(up.members.map((m) => m.status), ['ok', 'ok', 'ok']);
  assert.equal(up.tools.length, 6);
});

test('row MCP Aggregate: per-user upstream sign-in, reported as needed until the caller is linked', T, () => {
  const l = listAggregate(build(), 'kiosk');
  assert.deepEqual(l.members.find((m) => m.alias === 'loyalty'), { alias: 'loyalty', status: 'needs-upstream-sign-in' });
  assert.equal(names(l).filter((n) => n.startsWith('loyalty__')).length, 0);
  assert.equal(callAggregate(build(), 'kiosk', 'loyalty__get_balance').trace[0].layer, 'upstream-sign-in');
  // negative control: link the kiosk and the kiosk policy and cap now give one loyalty tool
  const linked = build((w) => { w.members[1].linkedCallers.push('kiosk'); grant(w.cap, 'kiosk').tools.push('loyalty__get_balance'); });
  assert.deepEqual(names(listAggregate(linked, 'kiosk')), ['loyalty__get_balance', 'status__flight_status']);
  // and the requirement is the switch: with upstream none, no link is needed
  const open = build((w) => { w.members[1].upstream = 'none'; grant(w.cap, 'kiosk').tools.push('loyalty__get_balance'); });
  assert.ok(names(listAggregate(open, 'kiosk')).includes('loyalty__get_balance'));
});

test('row MCP Aggregate (negative control): the same tool through the member directly follows the member own policy', T, () => {
  const cfg = build();
  const flights = member(cfg, 'flights');
  assert.equal(callAggregate(cfg, 'agent', 'flights__export_all_bookings').ok, false, 'refused through the aggregate (cap)');
  const direct = callMember(cfg, flights, 'agent', 'export_all_bookings');
  assert.equal(direct.ok, true, 'allowed directly: the member policy allows the agent');
  assert.equal(callMember(cfg, flights, 'traveller', 'export_all_bookings').ok, false, 'and refused directly for a caller the member policy does not name');
  assert.ok(listMember(cfg, flights, 'agent').tools.some((t) => t.name === 'export_all_bookings'));
  // The member ignores the aggregate ToolFilter and cap, and ignores nothing of its own.
  assert.ok(listMember(cfg, member(cfg, 'loyalty'), 'agent').tools.some((t) => t.name === 'transfer_points'), 'the member ignores the aggregate cap: transfer_points is listed direct');
});

test('direct use of a member: an unreachable member and a missing upstream sign-in are reported and refused there too', T, () => {
  const down = build((w) => { w.members[0].reachable = false; });
  assert.deepEqual(listMember(down, member(down, 'flights'), 'agent').tools, []);
  assert.equal(callMember(down, member(down, 'flights'), 'agent', 'list_trips').trace[0].layer, 'unreachable');
  const cfg = build();
  const loyalty = member(cfg, 'loyalty');
  const kiosk = listMember(cfg, loyalty, 'kiosk');
  assert.deepEqual(kiosk.members, [{ alias: 'loyalty', status: 'needs-upstream-sign-in' }]);
  assert.deepEqual(kiosk.tools, [], 'the member policy lists one tool for the kiosk, but the kiosk has not signed in');
  assert.equal(callMember(cfg, loyalty, 'kiosk', 'get_balance').trace[0].layer, 'upstream-sign-in');
  const linked = build((w) => w.members[1].linkedCallers.push('kiosk'));
  assert.deepEqual(names(listMember(linked, member(linked, 'loyalty'), 'kiosk')), ['get_balance']);
  assert.equal(callMember(linked, member(linked, 'loyalty'), 'kiosk', 'get_balance').ok, true);
});

test('row MCP Catalog (entitlement part): a tool the caller is not entitled to is removed from tools/list AND refused by name', T, () => {
  const cfg = build();
  for (const [caller, hidden] of [['traveller', 'flights__book_flight'], ['traveller', 'loyalty__transfer_points'], ['kiosk', 'flights__list_trips'], ['kiosk', 'loyalty__get_balance']]) {
    assert.ok(!names(listAggregate(cfg, caller)).includes(hidden), `${caller} must not see ${hidden}`);
    const r = callAggregate(cfg, caller, hidden);
    assert.equal(r.ok, false, `${caller} must be refused ${hidden}`);
    assert.equal(r.message, REFUSAL);
  }
  // negative control: the entitled caller sees it and can call it
  assert.ok(names(listAggregate(cfg, 'agent')).includes('flights__book_flight'));
  assert.equal(callAggregate(cfg, 'agent', 'flights__book_flight').ok, true);
  // real count: how many of the 8 tools in the catalog each caller is stopped from
  const total = cfg.members.reduce((n, m) => n + m.tools.length, 0);
  assert.equal(total, 8);
  assert.deepEqual(['traveller', 'agent', 'kiosk'].map((c) => total - listAggregate(cfg, c).tools.length), [4, 2, 7]);
});

test('row MCP Catalog (entitlement part): an unknown entry is refused, with the same words as a hidden one', T, () => {
  const cfg = build();
  const unknown = callAggregate(cfg, 'agent', 'flights__no_such_tool');
  const hidden = callAggregate(cfg, 'agent', 'flights__export_all_bookings');
  const noMember = callAggregate(cfg, 'agent', 'nobody__list_trips');
  const noAlias = callAggregate(cfg, 'agent', 'list_trips');
  for (const r of [unknown, hidden, noMember, noAlias]) { assert.equal(r.ok, false); assert.equal(r.message, REFUSAL); assert.equal(r.error, 'tool_not_available'); }
  assert.equal(unknown.trace[0].layer, 'unknown');
  assert.equal(callMember(cfg, member(cfg, 'flights'), 'agent', 'no_such_tool').ok, false);
  assert.equal(callAggregate(cfg, 'agent', 'flights__list_trips').ok, true, 'negative control: a known entitled entry passes');
});

test('row MCP Catalog (entitlement part): the very first request is already filtered (no warm-up, no state)', T, () => {
  const first = listAggregate(build(), 'kiosk');
  assert.deepEqual(names(first), ['status__flight_status']);
  assert.deepEqual(names(listAggregate(build(), 'kiosk')), names(first));
});

test('default deny: a caller with no policy and no cap entry gets nothing', T, () => {
  const cfg = build((w) => { w.callers.push({ id: 'newcomer', label: 'Newcomer' }); });
  assert.deepEqual(listAggregate(cfg, 'newcomer').tools, []);
  assert.deepEqual(listAggregate(build(), 'nobody').tools, [], 'a caller id the config does not list sees nothing');
  assert.equal(callAggregate(cfg, 'newcomer', 'status__flight_status').ok, false);
  const ids = new Set(audit(cfg, 'newcomer').map((r) => r.layer));
  assert.ok(!ids.has(null));
});

test('the audit view names every tool and the first layer that stopped it (demo only)', T, () => {
  const cfg = build();
  const rows = audit(cfg, 'agent');
  assert.equal(rows.length, 8);
  assert.equal(rows.filter((r) => r.visible).length, 6);
  assert.deepEqual(rows.filter((r) => !r.visible).map((r) => [r.name, r.layer]), [['flights__export_all_bookings', 'aggregate-cap'], ['status__amend_status', 'tool-filter']]);
  for (const r of rows) assert.ok(r.layer === null || LAYERS.includes(r.layer));
  assert.equal(audit(cfg, 'agent', member(cfg, 'flights')).filter((r) => r.visible).length, 3, 'direct view: the member policy only');
  // the audit and the listing never disagree
  for (const caller of ['traveller', 'agent', 'kiosk']) assert.deepEqual(audit(cfg, caller).filter((r) => r.visible).map((r) => r.name), names(listAggregate(cfg, caller)));
});

// Every editable policy field must change an outcome. A field the engine ignored would leave these tests green.
const FIELD_CASES = [
  ['members[].reachable', (w) => { w.members[2].reachable = false; }, 'agent', (l) => !names(l).includes('status__flight_status') && l.members[2].status === 'unreachable'],
  ['members[].alias', (w) => { w.members[2].alias = 'kb'; for (const g of w.cap) g.tools = g.tools.map((t) => t.replace('status__', 'kb__')); }, 'agent', (l) => names(l).includes('kb__flight_status') && !names(l).includes('status__flight_status')],
  ['members[].upstream', (w) => { w.members[2].upstream = 'per-user'; }, 'agent', (l) => l.members[2].status === 'needs-upstream-sign-in' && !names(l).includes('status__flight_status')],
  ['members[].linkedCallers', (w) => { w.members[1].linkedCallers = ['traveller']; }, 'agent', (l) => l.members[1].status === 'needs-upstream-sign-in'],
  ['members[].toolFilter', (w) => { w.members[0].toolFilter = ['list_trips']; }, 'agent', (l) => !names(l).includes('flights__book_flight') && names(l).includes('flights__list_trips')],
  ['members[].policy', (w) => { grant(w.members[1].policy, 'agent').tools = ['get_balance']; }, 'agent', (l) => !names(l).includes('loyalty__transfer_points') && names(l).includes('loyalty__get_balance')],
  ['cap', (w) => { grant(w.cap, 'agent').tools = grant(w.cap, 'agent').tools.filter((t) => t !== 'loyalty__list_activity'); }, 'agent', (l) => !names(l).includes('loyalty__list_activity') && names(l).includes('loyalty__get_balance')],
];
for (const [field, edit, caller, expect] of FIELD_CASES) {
  test(`editable field ${field}: changing it changes what the caller sees, and the unedited config does not`, T, () => {
    assert.equal(expect(listAggregate(build(), caller)), false, 'the expectation does not already hold on the default');
    assert.equal(expect(listAggregate(build(edit), caller)), true);
  });
}

test('hostile names: __proto__, constructor and friends are ordinary tool names, never object keys', T, () => {
  const evil = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
  const cfg = build((w) => {
    w.members[2].tools.push(...evil.map((name) => ({ name, description: 'x' })));
    w.members[2].toolFilter.push(...evil);
    grant(w.members[2].policy, 'agent').tools.push(...evil.slice(0, 2));
    grant(w.cap, 'agent').tools.push(...evil.slice(0, 2).map((n) => `status__${n}`));
  });
  const seen = names(listAggregate(cfg, 'agent'));
  assert.ok(seen.includes('status____proto__') && seen.includes('status__constructor'));
  assert.ok(!seen.includes('status__toString') && !seen.includes('status__hasOwnProperty'), 'only the granted ones appear');
  assert.equal(callAggregate(cfg, 'agent', 'status__constructor').ok, true);
  assert.equal(callAggregate(cfg, 'agent', 'status__toString').ok, false);
  assert.equal(callAggregate(cfg, 'traveller', 'status__constructor').ok, false);
  assert.equal(Object.getPrototypeOf({}).polluted, undefined);
});
