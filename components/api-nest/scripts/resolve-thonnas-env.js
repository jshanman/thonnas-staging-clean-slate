// @intent Run thonnas config resolve so this component gets `.env.<env>` (requires thonnas on PATH)
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const componentRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(componentRoot, '..', '..');
const envName = process.env.THONNAS_ENV || 'development';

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

console.log(`Generating .env.${envName} via thonnas config resolve (repo root output)...`);
// @intent Resolve writes each component's `.env.<env>` under `components/<key>/` when --output is repo root
runOrExit(
  'thonnas',
  ['config', 'resolve', '--quiet', '--env', envName, '--output', '.'],
  'thonnas config resolve',
  { cwd: repoRoot },
);

const destPath = path.join(componentRoot, `.env.${envName}`);
if (!fs.existsSync(destPath)) {
  console.error(`Expected generated env file at ${destPath} but it was not found`);
  process.exit(1);
}
console.log(`Environment file ready at ${path.relative(componentRoot, destPath)}`);

