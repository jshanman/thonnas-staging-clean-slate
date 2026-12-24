#!/usr/bin/env node
/**
 * Build local mock-registry tarballs for the global-lib fixtures (FEAT-017 Phase 1).
 *
 * Usage: node build-global-lib-fixtures.js <registryDir> [--version <v>] [--only <name,...>]
 *
 * Writes <registryDir>/<name>-<version>.tgz and .meta.json (sha512) for fx-dep, fx-lib, fx-comp.
 * <registryDir> is the mock registry: <home>/.thonnas/packages/mocks/@thonnas
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const tar = require('tar');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'global-lib');

async function buildOne(registryDir, name, version) {
  const src = path.join(FIXTURES, name);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), `fx-${name}-`));
  const pkgDir = path.join(staging, 'package');
  fs.cpSync(src, pkgDir, { recursive: true });

  const manifestPath = path.join(pkgDir, 'thonnas-package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.version = version;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  // v2 marker so a re-install visibly replaces files
  if (version !== '1.0.0') {
    fs.writeFileSync(path.join(pkgDir, 'UPDATED.md'), `# ${name} ${version}\n`);
  }

  fs.mkdirSync(registryDir, { recursive: true });
  const tarball = path.join(registryDir, `${name}-${version}.tgz`);
  await tar.c({ gzip: true, file: tarball, cwd: staging }, ['package']);
  const sha512 = crypto.createHash('sha512').update(fs.readFileSync(tarball)).digest('hex');
  fs.writeFileSync(
    path.join(registryDir, `${name}-${version}.meta.json`),
    JSON.stringify(
      {
        name: `@thonnas/${name}`,
        version,
        dist: { tarball: '' },
        checksums: { sha256: '', sha512 },
      },
      null,
      2,
    ),
  );
  fs.rmSync(staging, { recursive: true, force: true });
}

async function main() {
  const args = process.argv.slice(2);
  const registryDir = args[0];
  if (!registryDir) {
    console.error('usage: build-global-lib-fixtures.js <registryDir> [--version <v>] [--only a,b]');
    process.exit(2);
  }
  const versionIdx = args.indexOf('--version');
  const version = versionIdx >= 0 ? args[versionIdx + 1] : '1.0.0';
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? args[onlyIdx + 1].split(',') : ['fx-dep', 'fx-lib', 'fx-comp', 'fx-rules'];
  for (const name of only) {
    await buildOne(path.resolve(registryDir), name, version);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

