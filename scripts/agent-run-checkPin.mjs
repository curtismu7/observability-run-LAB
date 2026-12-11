// Integrity for a lab's complete vendored shared/agent-run tree. Change shared/agent-run
// canonically, copy every file, then regenerate agent-run.sha256; never edit a lab's copy.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PIN_FILE = 'web/src/agent-run/agent-run.sha256';
export const WEB_DIR = 'web/src/agent-run';
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const canonical = (rel) => typeof rel === 'string' && rel !== '' && !rel.startsWith('/') && !rel.includes('\\') && rel.split('/').every((p) => p !== '' && p !== '.' && p !== '..');

export function pinText(sharedDir) {
  return `# sha256 of the files apps copy unchanged into web/src/agent-run/. Re-pin in shared/agent-run: node checkPin.mjs --write\n${files(sharedDir).filter((name) => !['README.md', 'agent-run.sha256'].includes(name)).map((name) => `${sha(path.join(sharedDir, name))}  ${name}`).join('\n')}\n`;
}

function files(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? files(path.join(dir, entry.name), name) : [name];
  }).sort();
}

export function checkPin(labRoot, { pinFile = PIN_FILE } = {}) {
  const problems = [];
  let root;
  try { root = fs.realpathSync(path.resolve(String(labRoot))); } catch { return [`${String(labRoot)}: the lab folder does not exist`]; }
  const dir = path.dirname(pinFile);
  const tree = dir === '.' ? WEB_DIR : dir;
  let treeRoot;
  try { treeRoot = fs.realpathSync(path.join(root, tree)); } catch { return [`${tree}: the vendored tree does not exist`]; }
  if (treeRoot !== root && !treeRoot.startsWith(`${root}${path.sep}`)) return [`${tree}: resolves outside the lab`];
  const pinPath = path.join(root, pinFile);
  let st; try { st = fs.lstatSync(pinPath); } catch { return [`${pinFile}: the pin file is missing`]; }
  if (!st.isFile() || st.isSymbolicLink()) return [`${pinFile}: the pin file is not a regular file`];
  const pinned = new Map();
  for (const line of fs.readFileSync(pinPath, 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [hash, rel, ...rest] = line.trim().split(/\s+/);
    if (!/^[0-9a-f]{64}$/.test(hash || '') || rest.length || !canonical(rel) || rel === 'agent-run.sha256') { problems.push(`${pinFile}: cannot read the line "${line.slice(0, 80)}"`); continue; }
    if (pinned.has(rel)) { problems.push(`${pinFile}: ${rel} is pinned twice`); continue; }
    pinned.set(rel, hash);
  }
  if (!pinned.size) problems.push(`${pinFile}: no vendored files are pinned`);
  for (const [rel, hash] of pinned) {
    // The web tree includes this helper so the canonical --write command travels with the
    // package. A lab runs that same file as scripts/agent-run-checkPin.mjs: one canonical
    // byte stream, two explicitly declared destinations, never two implementations.
    const destinations = rel === 'checkPin.mjs' ? [path.join(dir, rel), 'scripts/agent-run-checkPin.mjs'] : [path.join(dir, rel)];
    for (const target of destinations) {
      const file = path.join(root, target);
      let stat; try { stat = fs.lstatSync(file); } catch { problems.push(`${target}: missing from the lab`); continue; }
      if (stat.isSymbolicLink() || !stat.isFile()) { problems.push(`${target}: must be a regular file, not a symlink, directory or device`); continue; }
      if (!fs.realpathSync(file).startsWith(`${root}${path.sep}`)) { problems.push(`${target}: resolves outside the lab`); continue; }
      if (sha(file) !== hash) problems.push(`${target}: modified (re-vendor it byte-for-byte from shared/agent-run/checkPin.mjs)`);
    }
  }
  const known = new Set([...pinned.keys(), 'agent-run.sha256', 'README.md']);
  const checkDir = path.join(root, WEB_DIR);
  const actual = fs.existsSync(checkDir) ? files(checkDir) : [];
  for (const rel of actual) if (!known.has(rel)) problems.push(`${WEB_DIR}/${rel}: is not in the pin file (nothing else may live beside the vendored files)`);
  return problems;
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === '--write') {
    const here = path.dirname(fileURLToPath(import.meta.url));
    fs.writeFileSync(path.join(here, 'agent-run.sha256'), pinText(here));
    console.log('agent-run.sha256 written');
  } else if (!process.argv[2]) { console.error('usage: node agent-run-checkPin.mjs <labRoot>'); process.exit(2); }
  else { const problems = checkPin(process.argv[2]); if (problems.length) { console.error(problems.join('\n')); process.exit(1); } console.log('agent-run pin ok'); }
}
