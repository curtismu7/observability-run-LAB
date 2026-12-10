// Console and its agent details share one canonical package. Every file in it is pinned,
// including nested assets; neither a missing hash nor an unpinned file can pass this gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPin } from './agent-run-checkPin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pin = 'web/src/agent-run/agent-run.sha256';

test('the complete shared agent-run package, including every Console file, is pinned byte-for-byte', () => {
  assert.deepEqual(checkPin(root), []);
  const nested = fs.readFileSync(path.join(root, pin), 'utf8');
  assert.match(nested, /^# /);
  assert.match(nested, /  branding\/ping-logo\.png\n/);
});

test('the agent-run integrity gate fails closed in both directions', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'obsrun-agent-run-pin-'));
  try {
    const from = path.join(root, 'web/src/agent-run');
    const to = path.join(tmp, 'web/src/agent-run');
    fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    fs.mkdirSync(path.join(tmp, 'scripts'));
    fs.copyFileSync(path.join(to, 'checkPin.mjs'), path.join(tmp, 'scripts/agent-run-checkPin.mjs'));
    const original = fs.readFileSync(path.join(to, 'ConsoleViews.jsx'));
    const unpinned = 'agent-run-integrity-probe.txt';
    fs.writeFileSync(path.join(to, unpinned), 'not part of the package\n');
    assert.ok(checkPin(tmp).some((line) => line.includes(unpinned)));
    fs.rmSync(path.join(to, unpinned));
    assert.deepEqual(checkPin(tmp), []);
    fs.appendFileSync(path.join(to, 'ConsoleViews.jsx'), '\n');
    assert.ok(checkPin(tmp).some((line) => line.includes('ConsoleViews.jsx: modified')));
    fs.writeFileSync(path.join(to, 'ConsoleViews.jsx'), original);
    const text = fs.readFileSync(path.join(to, 'agent-run.sha256'), 'utf8');
    fs.writeFileSync(path.join(to, 'agent-run.sha256'), text.split('\n').filter((line) => !line.endsWith('  TopologyView.jsx')).join('\n'));
    assert.ok(checkPin(tmp).some((line) => line.includes('TopologyView.jsx') && line.includes('not in the pin file')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
