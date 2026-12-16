'use strict';

// Source-controlled decision shared by Pages, native staging and game releases.
// Neither removing an era, editing a manifest nor a command-line override
// establishes clearance for the complete archive required by existing saves.
const VAULT_BLOCKER = 'The Vault requires a distribution-cleared historical archive. ' +
  'The regular and legacy data/time-league archives include local-only 1970–1998 records. ' +
  'Only the unchanged WarRoom sandbox Pages archives have an owner exception. See docs/native-packaging.md.';

function assertVaultDistribution() {
  throw new Error(VAULT_BLOCKER);
}

// Sandbox Pages may retain only the bytes already served at 8754766.
// This does not authorize new archives, production, native or Edge releases.
function sandboxPagesArchives(root, env, stage = false) {
  if (env.GITHUB_REPOSITORY !== 'C2-Football/WarRoom-sandbox' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'push') {
    assertVaultDistribution();
  }
  const fs = require('node:fs');
  const path = require('node:path');
  const {createHash} = require('node:crypto');
  const pins = require('./sandbox-pages-archives.json');
  const files = new Map();
  for (const folder of ['data/time-league', 'data/duat']) {
    const dir = path.join(root, folder);
    if (!fs.lstatSync(dir).isDirectory()) throw Error('Expected a local directory: ' + folder);
    for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
      const name = folder + '/' + entry.name;
      if (!entry.isFile() || !Object.hasOwn(pins, name)) throw Error('Unexpected archive entry: ' + name);
      const bytes = fs.readFileSync(path.join(root, name));
      if (createHash('sha256').update(bytes).digest('hex') !== pins[name]) throw Error('Archive mismatch: ' + name);
      files.set(name, bytes);
    }
  }
  if (files.size !== Object.keys(pins).length || files.size !== 17) throw Error('Incomplete archive set');
  if (stage) {
    const dir = path.join(root, 'pages-artifact');
    fs.mkdirSync(path.join(dir, 'data'));
    for (const folder of ['time-league', 'duat']) fs.mkdirSync(path.join(dir, 'data', folder));
    for (const [name, bytes] of files) fs.writeFileSync(path.join(dir, name), bytes, {flag:'wx'});
  }
  return files.size;
}

if (require.main === module) {
  try {
    const mode = process.argv[2];
    if (!['--check-sandbox-pages', '--stage-sandbox-pages'].includes(mode)) assertVaultDistribution();
    const count = sandboxPagesArchives(process.cwd(), process.env, mode === '--stage-sandbox-pages');
    console.log(mode, count, 'pinned sandbox assets');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { VAULT_BLOCKER, assertVaultDistribution, sandboxPagesArchives };
