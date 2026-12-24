/**
 * Ensures `@thonnas/contracts` file: pack exists before `npm install` / `nest build`.
 * Builds from the installed `@thonnas/arch-thonnas` lib (`modules/contracts`).
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const apiRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(apiRoot, '..', '..');
const libRoot = path.join(repoRoot, '.thonnas', 'libs', 'arch-thonnas');
const distPackRoot = path.join(libRoot, 'dist', 'node', '0.2.2');
const marker = path.join(distPackRoot, 'index.js');
const indexDts = path.join(distPackRoot, 'index.d.ts');
const moduleRoot = path.join(libRoot, 'modules', 'contracts');

/** @intent Rebuild when the CJS pack is missing or missing required contract exports. */
function contractsDistNeedsRebuild() {
  if (!fs.existsSync(marker) || !fs.existsSync(indexDts)) {
    return true;
  }
  try {
    const dts = fs.readFileSync(indexDts, 'utf8');
    if (
      !dts.includes('ThonnasEmail') ||
      !dts.includes('ThonnasEmailSendOptions') ||
      !dts.includes('ThonnasHealth')
    ) {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

if (!contractsDistNeedsRebuild()) {
  process.exit(0);
}

if (!fs.existsSync(path.join(moduleRoot, 'package.json'))) {
  console.error(
    `[ensure-thonnas-contracts-dist] Missing @thonnas/arch-thonnas contracts at ${moduleRoot}. Run thonnas install (@thonnas/arch-thonnas is a thonnas-package dependency of api-nest).`,
  );
  process.exit(1);
}

execSync('npm install', { cwd: moduleRoot, stdio: 'inherit' });
execSync('npm run build:npm-dist', { cwd: moduleRoot, stdio: 'inherit' });

