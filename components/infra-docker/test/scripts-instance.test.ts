// @intent FEAT-016: start/stop/devtools scripts name the compose project and network after THONNAS_INSTANCE
// (falling back to the project name), checked against a stub `docker` so no daemon is needed.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptsDir = path.resolve(here, '..', 'scripts');

let work: string;
let project: string;
let binDir: string;
let logFile: string;

function toBashPath(p: string): string {
  // Git Bash understands C:/x/y; keep forward slashes
  return p.replace(/\\/g, '/');
}

function runScriptRaw(
  script: string,
  env: Record<string, string> = {},
  args: string[] = [],
): { status: number; log: string[]; stderr: string } {
  fs.writeFileSync(logFile, '');
  const result = spawnSync('bash', [toBashPath(path.join(scriptsDir, script)), ...args], {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${toBashPath(binDir)}${path.delimiter}${process.env.PATH ?? ''}`,
      THONNAS_PROJECT_ROOT: toBashPath(project),
      THONNAS_PROJECT_NAME: 'demo',
      THONNAS_INSTANCE: '',
      THONNAS_NETWORK_NAME: '',
      ...env,
    },
  });
  return {
    status: result.status ?? -1,
    log: fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean),
    stderr: `${result.stderr}\n${result.stdout}`,
  };
}

function runScript(script: string, env: Record<string, string> = {}, args: string[] = []): string[] {
  const result = runScriptRaw(script, env, args);
  assert.strictEqual(result.status, 0, `${script} failed: ${result.stderr}`);
  return result.log;
}

describe('instance-aware docker scripts', () => {
  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-docker-instance-'));
    project = path.join(work, 'project');
    binDir = path.join(work, 'bin');
    logFile = path.join(work, 'docker.log');
    const component = path.join(project, 'components', 'infra-docker');
    fs.mkdirSync(path.join(component, 'generated'), { recursive: true });
    for (const f of ['docker-compose.generated.yml', 'docker-compose.devtools.generated.yml', 'docker-compose.override.generated.yml']) {
      fs.writeFileSync(path.join(component, 'generated', f), 'services: {}\n');
    }
    fs.writeFileSync(path.join(project, 'thonnas-package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }));
    fs.mkdirSync(binDir, { recursive: true });
    // Stub docker: log arguments and the network env var, answer "nothing" to queries
    fs.writeFileSync(
      path.join(binDir, 'docker'),
      `#!/usr/bin/env bash\necho "docker $* NET=\${THONNAS_NETWORK_NAME:-}" >> "${toBashPath(logFile)}"\nif [ -n "\${STUB_DOCKER_FAIL:-}" ] && [[ "$*" == *"$STUB_DOCKER_FAIL"* ]]; then exit 1; fi\nexit 0\n`,
      { mode: 0o755 },
    );
  });

  after(() => fs.rmSync(work, { recursive: true, force: true }));

  for (const [script, extra] of [
    ['start.development.sh', []],
    ['start.beta.sh', []],
  ] as const) {
    it(`${script} uses the plain project name when no instance is set`, () => {
      const log = runScript(script, {}, [...extra]);
      assert.ok(log.some((l) => l.includes('network create demo-thonnas-network')), log.join('\n'));
      assert.ok(log.some((l) => /compose .*-p demo( |$)/.test(l)), log.join('\n'));
    });

    it(`${script} scopes compose project and network to THONNAS_INSTANCE`, () => {
      const log = runScript(script, { THONNAS_INSTANCE: 'demo-abc123' }, [...extra]);
      assert.ok(log.some((l) => l.includes('network create demo-abc123-thonnas-network')), log.join('\n'));
      assert.ok(log.some((l) => /compose .*-p demo-abc123( |$)/.test(l)), log.join('\n'));
      assert.ok(!log.some((l) => /-p demo( |$)/.test(l)), `plain project name leaked: ${log.join('\n')}`);
    });

    it(`${script} lets an explicit THONNAS_NETWORK_NAME win`, () => {
      const log = runScript(script, { THONNAS_INSTANCE: 'demo-abc123', THONNAS_NETWORK_NAME: 'custom-net' }, [...extra]);
      assert.ok(log.some((l) => l.includes('network create custom-net')), log.join('\n'));
    });
  }

  it('start.development.sh passes the instance network to the devtools compose call', () => {
    const log = runScript('start.development.sh', { THONNAS_INSTANCE: 'demo-abc123' });
    const devtools = log.find((l) => l.includes('docker-compose.devtools.yml'));
    assert.ok(devtools, log.join('\n'));
    assert.match(devtools!, /-p demo-abc123 /);
    assert.match(devtools!, /NET=demo-abc123-thonnas-network/);
  });

  it('stop.development.sh stops the instance project, and --reset removes the same project', () => {
    assert.ok(runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123' }).some((l) => /-p demo-abc123 .* stop/.test(l)));
    assert.ok(runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123' }, ['--reset']).some((l) => /-p demo-abc123 .* down -v/.test(l)));
    assert.ok(runScript('stop.development.sh').some((l) => /-p demo .* stop/.test(l)));
  });

  describe('stop.development.sh and the devtools container (FEAT-016 phase 4)', () => {
    const stopCalls = (log: string[]) => log.filter((l) => l.startsWith('docker compose'));

    it('plain stop stops the main stack, then devtools, in the instance project', () => {
      const calls = stopCalls(runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123' }));
      assert.strictEqual(calls.length, 2, calls.join('\n'));
      assert.match(calls[0], /-p demo-abc123 .*docker-compose\.yml stop/);
      assert.match(calls[1], /-p demo-abc123 .*docker-compose\.devtools\.yml stop/);
    });

    it('--reset removes devtools with the rest', () => {
      const calls = stopCalls(runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123' }, ['--reset']));
      assert.strictEqual(calls.length, 2, calls.join('\n'));
      assert.match(calls[0], /docker-compose\.yml down -v --rmi local/);
      assert.match(calls[1], /docker-compose\.devtools\.yml down -v --rmi local/);
    });

    it('--reset removes the instance network, a plain stop keeps it', () => {
      const reset = runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123' }, ['--reset']);
      assert.ok(reset.some((l) => /^docker network rm demo-abc123-thonnas-network( |$)/.test(l)), reset.join('\n'));
      const plain = runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123' });
      assert.ok(!plain.some((l) => l.startsWith('docker network')), plain.join('\n'));
    });

    it('--reset leaves a network named by THONNAS_NETWORK_NAME alone', () => {
      const log = runScript('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123', THONNAS_NETWORK_NAME: 'shared-net' }, ['--reset']);
      assert.ok(!log.some((l) => l.startsWith('docker network')), log.join('\n'));
    });

    it('a network that cannot be removed does not fail --reset', () => {
      const result = runScriptRaw('stop.development.sh', { THONNAS_INSTANCE: 'demo-abc123', STUB_DOCKER_FAIL: 'network rm' }, ['--reset']);
      assert.strictEqual(result.status, 0, result.stderr);
    });

    it('uses the plain project name without an instance', () => {
      const calls = stopCalls(runScript('stop.development.sh'));
      assert.match(calls[1], /-p demo .*docker-compose\.devtools\.yml stop/);
    });

    it('a failing devtools command only warns: the stop still succeeds', () => {
      const result = runScriptRaw('stop.development.sh', { STUB_DOCKER_FAIL: 'docker-compose.devtools.yml' });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.match(result.stderr, /WARN: could not stop the devtools container/);
    });

    it('a failing devtools --reset only warns too', () => {
      const result = runScriptRaw('stop.development.sh', { STUB_DOCKER_FAIL: 'docker-compose.devtools.yml' }, ['--reset']);
      assert.strictEqual(result.status, 0, result.stderr);
      assert.match(result.stderr, /WARN: could not down the devtools container/);
    });

    it('a failing main stack still fails the stop, and devtools is not touched', () => {
      const result = runScriptRaw('stop.development.sh', { STUB_DOCKER_FAIL: ' -f components/infra-docker/docker-compose.yml' });
      assert.notStrictEqual(result.status, 0);
      assert.ok(!stopCalls(result.log).some((l) => l.includes('docker-compose.devtools.yml')), result.log.join('\n'));
    });
  });

  it('test-reverse-proxy-local.sh follows REVERSE_PROXY_HOST_PORT instead of a hardcoded port 80 (audit F-2)', () => {
    const text = fs.readFileSync(path.join(scriptsDir, 'test-reverse-proxy-local.sh'), 'utf8');
    assert.match(text, /REVERSE_PROXY_HOST_PORT:-80/);
    assert.ok(!/http:\/\/localhost:80\//.test(text), 'the script still curls http://localhost:80/');
  });

  it('devtools-compose.sh uses the instance project and exports the matching network name', () => {
    const log = runScript('devtools-compose.sh', { THONNAS_INSTANCE: 'demo-abc123' }, ['ps']);
    const call = log.find((l) => l.startsWith('docker compose'));
    assert.ok(call, log.join('\n'));
    assert.match(call!, /-p demo-abc123 /);
    assert.match(call!, /NET=demo-abc123-thonnas-network/);
  });

  // @intent release-beta.sh (infra-cdk) builds the images with START_BUILD_ONLY=1 while the previous release still serves,
  // then stops and starts. The mode must build and touch nothing that is running.
  describe('start.beta.sh START_BUILD_ONLY', () => {
    it('builds the images and starts nothing', () => {
      const log = runScript('start.beta.sh', { START_BUILD_ONLY: '1' });
      assert.ok(log.some((l) => /^docker compose .* build( |$)/.test(l)), log.join('\n'));
      assert.ok(!log.some((l) => / up -d/.test(l)), `started containers: ${log.join('\n')}`);
      assert.ok(!log.some((l) => / pull /.test(l)), `pulled: ${log.join('\n')}`);
    });

    it('also rebuilds BUILD_NO_CACHE_SERVICES before stopping there', () => {
      const log = runScript('start.beta.sh', { START_BUILD_ONLY: '1', BUILD_NO_CACHE_SERVICES: 'web-angular' });
      assert.ok(log.some((l) => l.includes('build --no-cache web-angular')), log.join('\n'));
      assert.ok(!log.some((l) => / up -d/.test(l)), log.join('\n'));
    });

    it('fails when the build fails, so the release stops before touching the running stack', () => {
      const result = runScriptRaw('start.beta.sh', { START_BUILD_ONLY: '1', STUB_DOCKER_FAIL: ' build' });
      assert.notStrictEqual(result.status, 0);
      assert.ok(!result.log.some((l) => / up -d/.test(l)), result.log.join('\n'));
    });

    it('without it, builds and then starts as before', () => {
      const log = runScript('start.beta.sh');
      const build = log.findIndex((l) => /^docker compose .* build( |$)/.test(l));
      const up = log.findIndex((l) => / up -d/.test(l));
      assert.ok(build >= 0 && up > build, log.join('\n'));
    });
  });

  it('devtools-compose.sh without an instance falls back to the project name', () => {
    const log = runScript('devtools-compose.sh', {}, ['ps']);
    const call = log.find((l) => l.startsWith('docker compose'));
    assert.match(call!, /-p demo /);
    assert.match(call!, /NET=demo-thonnas-network/);
  });
});

