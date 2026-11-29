// electron-builder leaves node_modules out of extraResources, so the server's dependencies
// (stage/node_modules) are copied into the packed app here, before the installer is made.
const { cpSync, existsSync } = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  const source = path.join(__dirname, '..', 'stage', 'node_modules');
  if (!existsSync(source)) throw new Error('stage/node_modules is missing: run `node scripts/stage.mjs` first.');
  const target = path.join(context.appOutDir, 'resources', 'server', 'node_modules');
  cpSync(source, target, { recursive: true, dereference: true });
  console.log(`  • copied server dependencies  to=${target}`);
};
