// @intent Generate tm-config env files via config-thonnas CLI resolve command (requires thonnas installed on host)
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const componentRoot = path.resolve(__dirname, '..');
const outputDir = path.resolve(componentRoot, 'tm-config');
const envName = process.env.THONNAS_ENV || 'development';

fs.mkdirSync(outputDir, { recursive: true });

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const runOrExit = (bin, binArgs, label, options = {}) => {
  console.log(`Executing ${label}...`);
  const result = spawnSync(bin, binArgs, {
    cwd: options.cwd ?? componentRoot,
    stdio: 'inherit',
    env: process.env,
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    console.error(`${label} failed`);
    process.exit(result.status ?? 1);
  }
};

runOrExit(npmBin, ['run', 'config:aggregate'], 'config aggregation');

console.log(`Generating tm-config for "${envName}" environment...`);
runOrExit('thonnas', ['config', 'resolve', '--quiet', '--env', envName, '--output', outputDir], 'tm-config generation', { cwd: path.resolve(componentRoot, '..', '..') });

const srcPath = path.join(outputDir, envName, 'api-nest.env');
const destPath = path.join(componentRoot, `.env.${envName}`);

if (!fs.existsSync(srcPath)) {
  console.error(`Expected generated env file at ${srcPath} but it was not found`);
  process.exit(1);
}

fs.copyFileSync(srcPath, destPath);
console.log(`Artifacts written to ${path.relative(componentRoot, srcPath)}`);
console.log(`Environment file ready at ${path.relative(componentRoot, destPath)}`);

