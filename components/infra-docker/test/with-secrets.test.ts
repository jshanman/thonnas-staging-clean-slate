// @intent FEAT-018 phase 4: with-secrets.js injects via the child environment only, and aborts instead of starting with missing secrets
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error plain JS helper
import { insertComposeFile, prerequisiteCommand, markerName } from '../scripts/lib/with-secrets.js';

const helper = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'lib', 'with-secrets.js');
const CANARY = 'canary-pw-91Q';
let work: string;
let cli: string;
let probe: string;
let out: string;
let mapping: string;

function run(opts: { cliMode: string; marker?: boolean; bin?: string; backend?: string; env?: string; extraEnv?: Record<string, string> }) {
  fs.rmSync(out, { force: true });
  fs.rmSync(`${out}.log`, { force: true });
  const markerDir = path.join(work, 'project', 'generated', 'config');
  fs.mkdirSync(markerDir, { recursive: true });
  const marker = path.join(markerDir, markerName(opts.env ?? 'development'));
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  if (opts.marker === false) fs.rmSync(marker, { force: true });
  else fs.writeFileSync(marker, '');
  const r = spawnSync(process.execPath, [helper, '--env', opts.env ?? 'development', '--secrets-compose', mapping, '--', process.execPath, probe, 'compose', '-f', 'a.yml', '-f', 'b.yml', 'up', '-d'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      THONNAS_PROJECT_ROOT: work,
      THONNAS_BIN: opts.bin ?? process.execPath,
      THONNAS_BIN_ARGS: JSON.stringify([cli]),
      CLI_MODE: opts.cliMode,
      BACKEND_MODE: opts.backend ?? 'none',
      PROBE_OUT: out,
      THONNAS_PREREQ_TIMEOUT_SEC: '10',
      ...opts.extraEnv,
    },
  });
  return { status: r.status, text: `${r.stdout}\n${r.stderr}`, probe: fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null, log: fs.existsSync(`${out}.log`) ? fs.readFileSync(`${out}.log`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [] };
}

describe('insertComposeFile', () => {
  it('goes after the last -f pair', () => {
    assert.deepStrictEqual(insertComposeFile(['compose', '-f', 'a', '-f', 'b', 'up'], 's'), ['compose', '-f', 'a', '-f', 'b', '-f', 's', 'up']);
  });
  it('goes before the subcommand without -f', () => {
    assert.deepStrictEqual(insertComposeFile(['compose', 'up', '-d'], 's'), ['compose', '-f', 's', 'up', '-d']);
  });
});

describe('with-secrets.js', () => {
  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'with-secrets-'));
    cli = path.join(work, 'fake-cli.js');
    probe = path.join(work, 'probe.js');
    out = path.join(work, 'probe-out.json');
    mapping = path.join(work, 'secrets.yml');
    fs.writeFileSync(mapping, 'services:\n  api:\n    environment:\n      "SECRET__DB": "${THONNAS_SECRET__API__SECRET__DB:-}"\n');
    fs.writeFileSync(
      cli,
      `const m = process.env.CLI_MODE;
if (process.argv.includes('backend')) {
  const b = process.env.BACKEND_MODE;
  if (b === 'unknown') { console.error("error: unknown command 'backend'"); process.exit(1); }
  if (b === 'invalid') { console.error('Unknown secret backend "nope"'); process.exit(3); }
  if (b === 'none') { console.log(JSON.stringify({ schemaVersion: 1, env: 'development', backend: { id: 'os-keychain', source: 'default', prerequisites: { composeServices: [] }, ready: true } })); process.exit(0); }
  if (b === 'unsafe') { console.log(JSON.stringify({ schemaVersion: 1, env: 'development', backend: { id: 'fake-emu', source: 'project-env', prerequisites: { composeServices: ['x'], startScript: '../evil.sh' }, ready: false } })); process.exit(0); }
  if (b === 'script') { console.log(JSON.stringify({ schemaVersion: 1, env: 'development', backend: { id: 'fake-emu', source: 'project-env', prerequisites: { composeServices: ['x'], startScript: 'start-backend.sh' }, ready: false } })); process.exit(0); }
  const ready = b === 'ready';
  console.log(JSON.stringify({ schemaVersion: 1, env: 'development', backend: { id: 'fake-localstack', source: 'project-env', prerequisites: { composeServices: ['infra-localstack'] }, ready } }));
  process.exit(0);
}
if (m === 'locked') { console.error('Unlock the login keychain.'); process.exit(3); }
if (m === 'fail') process.exit(1);
if (m === 'garbage') { console.log('not json'); process.exit(0); }
if (m === 'files') { console.log(JSON.stringify({ schemaVersion: 1, filesContainSecrets: true, components: {} })); process.exit(0); }
console.log(JSON.stringify({ schemaVersion: 1, filesContainSecrets: false, components: { api: { SECRET__DB: '${CANARY}', SECRET__NEW: 'x' } } }));`,
    );
    fs.writeFileSync(probe, `const rec = { argv: process.argv.slice(2), val: process.env.THONNAS_SECRET__API__SECRET__DB || null }; require('fs').appendFileSync(process.env.PROBE_OUT + '.log', JSON.stringify(rec) + '\\n'); if (process.env.PROBE_FAIL && process.argv.includes('--wait')) process.exit(1); require('fs').writeFileSync(process.env.PROBE_OUT, JSON.stringify({ argv: process.argv.slice(2), keys: Object.keys(process.env).filter(k => k.startsWith('THONNAS_SECRET__')), val: process.env.THONNAS_SECRET__API__SECRET__DB || null }));`);
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  it('exports secrets to the child env only, adds the mapping, never prints values', () => {
    const r = run({ cliMode: 'ok' });
    assert.strictEqual(r.status, 0, r.text);
    assert.strictEqual(r.probe.val, CANARY);
    assert.deepStrictEqual(r.probe.argv, ['compose', '-f', 'a.yml', '-f', 'b.yml', '-f', mapping, 'up', '-d']);
    assert.ok(!r.text.includes(CANARY));
    assert.ok(!r.probe.argv.join(' ').includes(CANARY));
    assert.match(r.text, /no compose mapping.*NEW/s);
    assert.ok(!r.text.includes('SECRET__NEW=') && !r.text.includes("'x'"));
  });
  it('aborts without running the command when the backend is unreadable (marker present)', () => {
    const r = run({ cliMode: 'locked' });
    assert.notStrictEqual(r.status, 0);
    assert.strictEqual(r.probe, null);
    assert.match(r.text, /Unlock the login keychain/);
  });
  it('aborts for any other CLI failure, bad output, or missing CLI when the marker exists', () => {
    for (const cliMode of ['fail', 'garbage']) {
      const r = run({ cliMode });
      assert.notStrictEqual(r.status, 0, cliMode);
      assert.strictEqual(r.probe, null, cliMode);
    }
    const missing = run({ cliMode: 'ok', bin: path.join(work, 'no-such-binary') });
    assert.notStrictEqual(missing.status, 0);
    assert.strictEqual(missing.probe, null);
  });
  it('runs unchanged with one warning when there is no marker (AC-7.4), even if the CLI would fail', () => {
    const r = run({ cliMode: 'locked', marker: false });
    assert.strictEqual(r.status, 0, r.text);
    assert.deepStrictEqual(r.probe.argv, ['compose', '-f', 'a.yml', '-f', 'b.yml', 'up', '-d']);
    assert.strictEqual(r.probe.val, null);
    assert.strictEqual((r.text.match(/no secret injection marker/g) ?? []).length, 1);
  });
  it('aborts when a marker exists but the CLI says env files hold the secrets (files were written without them)', () => {
    const r = run({ cliMode: 'files' });
    assert.notStrictEqual(r.status, 0);
    assert.strictEqual(r.probe, null);
    assert.match(r.text, /omit secrets/);
  });
  it('passes the command exit code through', () => {
    const r = spawnSync(process.execPath, [helper, '--env', 'development', '--', process.execPath, '-e', 'process.exit(7)'], { env: { ...process.env, THONNAS_PROJECT_ROOT: work }, encoding: 'utf8' });
    fs.rmSync(path.join(work, 'project', 'generated', 'config', 'secrets-injected.development'), { force: true });
    const r2 = spawnSync(process.execPath, [helper, '--env', 'development', '--', process.execPath, '-e', 'process.exit(7)'], { env: { ...process.env, THONNAS_PROJECT_ROOT: work }, encoding: 'utf8' });
    assert.strictEqual(r2.status, 7);
    assert.ok(r.status !== null);
  });

  it('runs only `up -d --wait <services>` (no secrets) before the real command when the backend is not ready', () => {
    const r = run({ cliMode: 'ok', backend: 'notready' });
    assert.strictEqual(r.status, 0, r.text);
    assert.strictEqual(r.log.length, 2);
    assert.deepStrictEqual(r.log[0].argv, ['compose', '-f', 'a.yml', '-f', 'b.yml', 'up', '-d', '--wait', '--wait-timeout', '10', 'infra-localstack']);
    assert.strictEqual(r.log[0].val, null, 'no secrets while starting the backend');
    assert.strictEqual(r.log[1].val, CANARY);
    assert.ok(!r.text.includes(CANARY));
  });
  it('skips the prerequisite step when the backend is already ready or has none', () => {
    for (const backend of ['ready', 'none']) {
      const r = run({ cliMode: 'ok', backend });
      assert.strictEqual(r.status, 0, r.text);
      assert.strictEqual(r.log.length, 1, backend);
    }
  });
  it('aborts naming the service and backend when the prerequisite fails, without starting containers', () => {
    const r = run({ cliMode: 'ok', backend: 'notready', extraEnv: { PROBE_FAIL: '1' } });
    assert.strictEqual(r.status, 3, r.text);
    assert.match(r.text, /fake-localstack/);
    assert.match(r.text, /infra-localstack/);
    assert.strictEqual(r.log.filter((l) => !l.argv.includes('--wait')).length, 0, 'real command never ran');
  });
  it('treats an older CLI without `config backend` as having no prerequisites', () => {
    const r = run({ cliMode: 'ok', backend: 'unknown' });
    assert.strictEqual(r.status, 0, r.text);
    assert.strictEqual(r.log.length, 1);
  });
  it('aborts when the backend selection is invalid (exit 3)', () => {
    const r = run({ cliMode: 'ok', backend: 'invalid' });
    assert.strictEqual(r.status, 3, r.text);
    assert.strictEqual(r.log.length, 0);
    assert.match(r.text, /Unknown secret backend/);
  });
  it('finds the marker for feature/* environments (slash becomes underscore)', () => {
    assert.strictEqual(markerName('feature/x'), 'secrets-injected.feature_x');
    const r = run({ cliMode: 'ok', env: 'feature/x' });
    assert.strictEqual(r.status, 0, r.text);
    assert.strictEqual(r.probe.val, CANARY);
  });
  it('refuses a start script path that escapes the project', () => {
    const r = run({ cliMode: 'ok', backend: 'unsafe' });
    assert.strictEqual(r.status, 3, r.text);
    assert.match(r.text, /unsafe start script/);
    assert.strictEqual(r.log.length, 0);
  });
  it('runs a project-relative start script (no secrets in its env) before reading secrets', () => {
    fs.writeFileSync(path.join(work, 'start-backend.sh'), `echo started > "${path.join(work, 'script-ran').replace(/\\/g, '/')}"\nenv | grep -c THONNAS_SECRET__ > /dev/null && echo leak > "${path.join(work, 'script-leak').replace(/\\/g, '/')}"\nexit 0\n`);
    fs.rmSync(path.join(work, 'script-ran'), { force: true });
    fs.rmSync(path.join(work, 'script-leak'), { force: true });
    const r = run({ cliMode: 'ok', backend: 'script' });
    assert.strictEqual(r.status, 0, r.text);
    assert.ok(fs.existsSync(path.join(work, 'script-ran')), 'start script ran');
    assert.ok(!fs.existsSync(path.join(work, 'script-leak')), 'no secrets in the script environment');
  });
});

describe('prerequisiteCommand', () => {
  it('keeps everything before `up` and targets only the named services', () => {
    assert.deepStrictEqual(prerequisiteCommand(['docker', 'compose', '-f', 'a.yml', 'up', '-d', '--build'], ['x', 'y'], 30), ['docker', 'compose', '-f', 'a.yml', 'up', '-d', '--wait', '--wait-timeout', '30', 'x', 'y']);
  });
});

