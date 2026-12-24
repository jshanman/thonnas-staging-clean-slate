/**
 * `thonnas install` places `@thonnas/arch-thonnas`; npm `file:` may symlink that
 * pack. Copy it into node_modules so a production image that only copies
 * node_modules still resolves `require('@thonnas/contracts')`.
 */
const fs = require('fs');
const path = require('path');

const apiRoot = path.resolve(__dirname, '..');
const dest = path.join(apiRoot, 'node_modules', '@thonnas', 'contracts');
const repoRoot = path.resolve(apiRoot, '..', '..');
const pack = path.join(repoRoot, '.thonnas', 'libs', 'arch-thonnas', 'dist', 'node', '0.2.2');

function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

const src = fs.existsSync(dest) ? fs.realpathSync(dest) : pack;
if (!fs.existsSync(path.join(src, 'index.js')) && !fs.existsSync(path.join(src, 'package.json'))) {
  console.error(
    '[materialize-thonnas-contracts] Missing @thonnas/contracts pack. Run thonnas install (@thonnas/arch-thonnas is a thonnas-package dependency of api-nest).',
  );
  process.exit(1);
}

if (isLink(dest) || path.resolve(src) !== path.resolve(dest)) {
  const tmp = `${dest}.materialized`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.cpSync(src, tmp, { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
}

