// @intent FEAT-018 phase 4: start.development.sh injects through with-secrets.js and never starts containers with missing secrets
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'start.development.sh');
const bash = (p: string) => p.replace(/\\/g, '/');
const CANARY = 'canary-start-77Z';
let work: string;
let project: string;
let log: string;

function start(mode: string, marker = true) {
  fs.writeFileSync(log, '');
  const markerFile = path.join(project, 'project', 'generated', 'config', 'secrets-injected.development');
  fs.mkdirSync(path.dirname(markerFile), { recursive: true });
  if (marker) fs.writeFileSync(markerFile, '');
  else fs.rmSync(markerFile, { force: true });
  const r = spawnSync('bash', [bash(script)], {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bash(path.join(work, 'bin'))}${path.delimiter}${process.env.PATH ?? ''}`,
      THONNAS_PROJECT_ROOT: bash(project),
      THONNAS_PROJECT_NAME: 'demo',
      THONNAS_INSTANCE: '',
      THONNAS_NETWORK_NAME: '',
      THONNAS_BIN: process.execPath,
      THONNAS_BIN_ARGS: JSON.stringify([path.join(work, 'fake-cli.js')]),
      CLI_MODE: mode,
    },
  });
  return { status: r.status, text: `${r.stdout}\n${r.stderr}`, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
}

describe('start.development.sh secret injection', () => {
  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'start-secrets-'));
    project = path.join(work, 'project');
    log = path.join(work, 'docker.log');
    const gen = path.join(project, 'components', 'infra-docker', 'generated');
    fs.mkdirSync(gen, { recursive: true });
    for (const f of ['docker-compose.generated.yml', 'docker-compose.devtools.generated.yml', 'docker-compose.override.generated.yml']) fs.writeFileSync(path.join(gen, f), 'services: {}\n');
    fs.writeFileSync(path.join(gen, 'docker-compose.secrets.generated.yml'), 'services:\n  api:\n    environment:\n      "SECRET__DB": "${THONNAS_SECRET__API__SECRET__DB:-}"\n');
    fs.writeFileSync(path.join(project, 'thonnas-package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }));
    fs.mkdirSync(path.join(work, 'bin'), { recursive: true });
    fs.writeFileSync(
      path.join(work, 'bin', 'docker'),
      `#!/usr/bin/env bash\necho "docker $* SECRET=\${THONNAS_SECRET__API__SECRET__DB:-}" >> "${bash(log)}"\nexit 0\n`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(work, 'fake-cli.js'),
      `if (process.argv.includes('backend')) { console.log(JSON.stringify({ schemaVersion: 1, env: 'development', backend: { id: 'os-keychain', source: 'default', prerequisites: { composeServices: [] }, ready: true } })); process.exit(0); }
if (process.env.CLI_MODE === 'locked') { console.error('Unlock the login keychain.'); process.exit(3); }
console.log(JSON.stringify({ schemaVersion: 1, filesContainSecrets: false, components: { api: { SECRET__DB: '${CANARY}' } } }));`,
    );
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  it('adds the mapping file and passes the secret through the environment of compose up only', () => {
    const r = start('ok');
    assert.strictEqual(r.status, 0, r.text);
    const up = r.calls.find((l) => / up -d /.test(l) && l.includes('docker-compose.override.yml'));
    assert.ok(up, r.calls.join('\n'));
    assert.match(up!, /-f components\/infra-docker\/docker-compose\.override\.yml -f components\/infra-docker\/generated\/docker-compose\.secrets\.generated\.yml up/);
    assert.ok(up!.endsWith(`SECRET=${CANARY}`));
    // the devtools call and every other docker call get no secret and the secret is never in argv
    assert.ok(r.calls.filter((l) => l !== up).every((l) => l.endsWith('SECRET=')), r.calls.join('\n'));
    assert.ok(!up!.split(' SECRET=')[0].includes(CANARY));
    assert.ok(!r.text.includes(CANARY));
  });

  it('stops before compose up (and devtools) when the keychain is unreadable', () => {
    const r = start('locked');
    assert.notStrictEqual(r.status, 0);
    assert.match(r.text, /Unlock the login keychain/);
    assert.ok(!r.calls.some((l) => /compose .* up /.test(l)), r.calls.join('\n'));
  });

  it('starts as before when no marker exists', () => {
    const r = start('locked', false);
    assert.strictEqual(r.status, 0, r.text);
    assert.ok(r.calls.some((l) => / up -d /.test(l)));
    assert.ok(r.calls.every((l) => l.endsWith('SECRET=')));
  });
});

