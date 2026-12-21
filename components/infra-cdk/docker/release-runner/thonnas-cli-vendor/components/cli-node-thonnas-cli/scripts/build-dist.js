#!/usr/bin/env node
// @intent Produce only thonnas-cli-{version}-source.tar.gz for publish/deploy (install script); output to artifacts/
const path = require('path');
const os = require('os');
const fs = require('fs-extra');
const tar = require('tar');
const { execSync } = require('child_process');

const componentDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(componentDir, '..', '..');
const outputDir = process.env.THONNAS_DIST_OUTPUT || path.join(componentDir, 'artifacts');

// @intent Omit component-pack leftovers and SEA Node downloads from the install tarball
function shouldCopyDistEntryForSourceTarball(relativeFromDist) {
  const rel = String(relativeFromDist || '').replace(/\\/g, '/');
  if (!rel || rel === '.') return true;
  const top = rel.split('/').filter(Boolean)[0];
  if (!top) return true;
  if (top === '@thonnas') return false;
  if (top.startsWith('node-')) return false;
  if (top.endsWith('.tgz') || top.endsWith('.meta.json')) return false;
  return true;
}

// @intent Create thonnas-cli-{version}-source.tar.gz (pre-built CLI only: dist, bin, package.json) for macOS install; no src so install skips build
async function produceSourceTarball(cliComponentPath, outDir, version) {
  const stageName = `thonnas-cli-${version}-source`;
  const name = `${stageName}.tar.gz`;
  const tarballPath = path.join(outDir, name);
  fs.mkdirSync(outDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-source-'));
  try {
    const stageDir = path.join(tmpDir, stageName);
    fs.mkdirSync(stageDir, { recursive: true });
    const distDir = path.join(cliComponentPath, 'dist');
    const binDir = path.join(cliComponentPath, 'bin');
    if (!fs.existsSync(distDir)) {
      throw new Error(`dist/ not found at ${distDir}. Run npm run build first.`);
    }
    fs.copySync(distDir, path.join(stageDir, 'dist'), {
      filter: (src) => shouldCopyDistEntryForSourceTarball(path.relative(distDir, src)),
    });
    if (fs.existsSync(binDir)) {
      fs.copySync(binDir, path.join(stageDir, 'bin'));
    }
    const templatesDir = path.join(cliComponentPath, 'templates');
    if (fs.existsSync(templatesDir)) {
      fs.copySync(templatesDir, path.join(stageDir, 'templates'));
    }
    for (const file of ['package.json', 'thonnas-package.json']) {
      const src = path.join(cliComponentPath, file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(stageDir, file));
      }
    }
    await tar.create({ gzip: true, file: tarballPath, cwd: tmpDir }, [stageName]);
  } finally {
    fs.removeSync(tmpDir);
  }
  return tarballPath;
}

async function main() {
  const cliPath = path.join(repoRoot, 'components', 'cli-node-thonnas-cli');
  // THONNAS_ENV (e.g. production) sets default registry_url in built CLI (thonnas init); default beta
  execSync('npm run clean && npm run build', { cwd: cliPath, stdio: 'inherit', env: { ...process.env } });
  const { readCliVersion } = require('../dist/lib/build-orchestrator');
  const version = await readCliVersion(cliPath);
  const sourcePath = await produceSourceTarball(cliPath, outputDir, version);
  console.log('Created', sourcePath);
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { shouldCopyDistEntryForSourceTarball, produceSourceTarball };

