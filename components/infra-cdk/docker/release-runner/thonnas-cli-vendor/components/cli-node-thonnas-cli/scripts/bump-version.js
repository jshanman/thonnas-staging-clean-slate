#!/usr/bin/env node
// @intent Bump version in thonnas-package (or package.json) for pipeline; reuse format read by PackageParser
const path = require('path');
const fs = require('fs');
const semver = require('semver');

const componentDir = path.resolve(__dirname, '..');
const thonnasPath = path.join(componentDir, 'thonnas-package.json');
const packagePath = path.join(componentDir, 'package.json');

const RELEASE_FLAGS = [
  ['--premajor', 'premajor'],
  ['--major', 'major'],
  ['--preminor', 'preminor'],
  ['--minor', 'minor'],
  ['--prepatch', 'prepatch'],
  ['--prerelease', 'prerelease'],
  ['--patch', 'patch'],
];

function getVersion() {
  for (const p of [thonnasPath, packagePath]) {
    if (!fs.existsSync(p)) continue;
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    const v = data.version || data.thonnas?.version;
    if (v) return { file: p, version: v, data };
  }
  throw new Error('No version found in thonnas-package.json or package.json');
}

// @intent Parse bump flags including SemVer preid (not a string-suffix)
function parseArgs(argv) {
  const args = [...argv];
  let preid;
  let beta = false;
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--beta') {
      beta = true;
      continue;
    }
    if (arg === '--preid') {
      preid = args[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith('--preid=')) {
      preid = arg.slice('--preid='.length);
      continue;
    }
    rest.push(arg);
  }
  let release = 'patch';
  for (const [flag, kind] of RELEASE_FLAGS) {
    if (rest.includes(flag)) {
      release = kind;
      break;
    }
  }
  return { beta, preid, release };
}

// @intent Keep iterating -beta.N on beta; first hop from a release is preminor
function betaRelease(version) {
  const parsed = semver.parse(version);
  if (parsed && parsed.prerelease.length > 0 && parsed.prerelease[0] === 'beta') {
    return 'prerelease';
  }
  return 'preminor';
}

function nextVersion(version, argv) {
  const { beta, preid, release } = parseArgs(argv);
  const kind = beta ? betaRelease(version) : release;
  const identifier = beta ? (preid || 'beta') : preid;
  const next = identifier ? semver.inc(version, kind, identifier) : semver.inc(version, kind);
  if (!next) {
    throw new Error(`Cannot bump version '${version}' with ${kind}${identifier ? ` (${identifier})` : ''}`);
  }
  return next;
}

function main() {
  const { file, version, data } = getVersion();
  const next = nextVersion(version, process.argv.slice(2));
  if (data.version !== undefined) data.version = next;
  if (data.thonnas && data.thonnas.version !== undefined) data.thonnas.version = next;
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log(`${path.basename(file)}: ${version} -> ${next}`);
  console.log(
    'Docs: web-react-docusaurus picks up this version on `npm run build` (URL prefix + install form). Optional snapshot: cd ../web-react-docusaurus && npm run version:docs',
  );
}

if (require.main === module) {
  main();
}

module.exports = { parseArgs, betaRelease, nextVersion };

