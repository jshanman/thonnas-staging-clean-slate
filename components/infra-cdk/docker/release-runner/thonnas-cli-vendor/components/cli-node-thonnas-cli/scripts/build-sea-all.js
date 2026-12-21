#!/usr/bin/env node
// @intent Build SEA binaries for all platforms via Docker and write them to repo dist/
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const componentDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(componentDir, '..', '..');
const distDir = path.join(repoRoot, 'dist');
const dockerfilePath = path.join(componentDir, 'docker', 'Dockerfile.sea');
const imageName = 'thonnas-cli-sea';

// Docker on Windows may require forward slashes or the path as-is; use absolute path
const distDirAbs = path.resolve(distDir);

function main() {
  if (!fs.existsSync(path.join(repoRoot, 'components'))) {
    console.error('Expected repo root to contain components/. Run this script from the CLI component or repo root.');
    process.exit(1);
  }

  fs.mkdirSync(distDir, { recursive: true });

  const dockerfileRel = path.relative(repoRoot, dockerfilePath).split(path.sep).join('/');
  const buildCmd = `docker build -f ${JSON.stringify(dockerfileRel)} -t ${imageName} .`;
  console.log('[build-sea-all] Building Docker image...');
  execSync(buildCmd, { cwd: repoRoot, stdio: 'inherit' });

  // Use volume mount: host dist -> container /out (Dockerfile sets THONNAS_SEA_OUTPUT=/out)
  const volumeArg = process.platform === 'win32' ? `"${distDirAbs}:/out"` : `${distDirAbs}:/out`;
  const runCmd = `docker run --rm -v ${volumeArg} ${imageName}`;
  console.log('[build-sea-all] Running SEA build for all platforms (output -> dist/)...');
  execSync(runCmd, { stdio: 'inherit' });

  console.log('[build-sea-all] Done. Artifacts in repo root dist/:', distDirAbs);
}

main();

