#!/usr/bin/env node
/**
 * Generates content-pack.json (repo root). Format: docs/content-pack.schema.json (a copy of the ID-JAG kit's schema).
 * Glossary from content/terms.json; stories from web/src/data/stories (none today). Deterministic: lists sorted by id,
 * 2-space JSON, no timestamps. The git commit is recorded only when passed (--commit=<sha>).
 *
 *   node scripts/build-content-pack.mjs [--commit=<sha>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PACK_PATH = path.join(ROOT, 'content-pack.json');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const CARDS = [
  { id: 'chain-tab', label: 'The per-hop chain', description: 'The Chain tab shows each hop of the run through the shared GatewayTrace: the exact request, the exact response and the decisions in between.', group: 'try-it', href: '/#run', terms: ['gateway-trace'] },
  { id: 'observability-run', label: 'Run an agent, see the logs', description: 'Fill a traveller request from a preset or free text, review or edit it, then Send; the evidence pane shows what each layer logged: agent, gateway, authorize, resource, each with its decision and the raw line, all labelled simulated in Mock.', group: 'try-it', href: '/#run', terms: ['agent-run', 'layer', 'decision', 'origin-tag'] },
  { id: 'tokens-tab', label: 'Tokens, raw and labelled', description: 'The Tokens tab shows the mock-issued token raw, labelled as such. Tokens are shown raw on purpose: that is the education. A mock-issued token is never a real credential.', group: 'reference', href: '/#run', terms: ['mock-issued-token'] },
];

export function buildPack({ commit } = {}) {
  const pkg = readJson('package.json');
  const stories = [];
  const pack = {
    schema: 'demo-content-pack/1',
    id: 'observability-run',
    title: 'Ping Air observability run lab',
    version: pkg.version,
    ...(commit ? { source: { repo: 'observability-run-LAB', commit } } : {}),
    demo: { id: 'observability-run', name: 'Ping Air observability run lab', catalog: 'D128', baseUrl: 'http://localhost:7848', doctor: '/api/health', tags: ['observability', 'agent-gateway', 'airline', 'simulated'] },
    glossary: readJson('content/terms.json').sort(byId),
    sources: [{ id: 'ping-air', title: 'Ping Air (lab-invented airline persona)', url: 'https://ping-air.example.invalid', kind: 'website', use: 'The fictional airline whose agent the lab runs. Invented for this lab; no real airline or tenant.', status: 'not-read', checked: '2026-11-28' }],
    cards: CARDS.map(({ href, ...c }) => ({ ...c, action: { type: 'route', href } })).sort(byId),
    diagrams: [{ id: 'gateway', label: 'The layers of one agent run', href: '/#run' }],
    stories,
  };
  return pack;
}

export const serialize = (pack) => `${JSON.stringify(pack, null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const commit = process.argv.find((a) => a.startsWith('--commit='))?.slice(9);
  fs.writeFileSync(PACK_PATH, serialize(buildPack({ commit })));
  console.log(`wrote ${path.relative(process.cwd(), PACK_PATH) || PACK_PATH}`);
}
