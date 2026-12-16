// Sandbox-only changes while the external engine is pinned. Reconcile and
// remove each entry when its owning change is accepted in dhq-shared.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { generated, local } = require('./manifest.json');

function check(file, expected) {
  if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expected) {
    throw Error('Reconcile sandbox changes for ' + path.basename(file) + ' before syncing shared modules.');
  }
}

function verifySnapshot(target) {
  for (const [name, hashes] of Object.entries(generated)) check(name === 'player-value.js'
    ? path.resolve(target, '../js/utils/player-value.js') : path.join(target, name), hashes.result);
}

// Apply only to disposable copies. A changed upstream file or broken patch
// must stop the build before any working copy is replaced.
function prepare(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dhq-shared-'));
  const overrides = new Map();
  try {
    for (const [name, sha] of Object.entries(local)) check(path.join(source, name), sha);
    for (const [name, hashes] of Object.entries(generated)) {
      const base = path.join(source, name), out = path.join(dir, name);
      check(base, hashes.source);
      fs.copyFileSync(base, out);
      execFileSync('git', ['apply', '--whitespace=nowarn', path.join(__dirname, name + '.patch')], { cwd: dir });
      check(out, hashes.result);
      overrides.set(name, fs.readFileSync(out));
    }
    return overrides;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = { local, prepare, verifySnapshot };
