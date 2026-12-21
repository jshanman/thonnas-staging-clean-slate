import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// @intent release-beta.sh is the whole compose-host release, and it only ever ran against a real host: a full disk and a
// stop-before-build order each took beta down before anyone saw them. These tests run the real script with every outside
// command (aws, docker, thonnas, git, curl) replaced by a recorder, and assert on the order of what it would have done.

const SCRIPT = path.resolve(__dirname, '../../scripts/release-beta.sh');
const TIMEOUT_MS = 60_000;

let work: string;
let bin: string;
let remoteScript: string;

function fake(name: string, body = ''): void {
  // @intent Every fake appends "<name> <args>" to $CALLS, so a test reads the order of side effects from one file
  fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "$CALLS"\n${body}\nexit 0\n`, { mode: 0o755 });
}

function bash(args: string[], env: Record<string, string>) {
  return spawnSync('bash', args, {
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    env: { ...process.env, ...env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` },
  });
}

// Runs the remote half (what SSM executes on the host) in a throwaway repo and returns the recorded calls, in order
function runRemote(name: string, env: Record<string, string> = {}, startScript = true): { calls: string[]; status: number | null; output: string } {
  const repo = fs.mkdtempSync(path.join(work, `${name}-repo-`));
  fs.mkdirSync(path.join(repo, 'project'));
  fs.writeFileSync(path.join(repo, 'project', 'config.json'), JSON.stringify({ default: { THONNAS_PROJECT_NAME: 'demo' } }, null, 2));
  if (startScript) {
    const dir = path.join(repo, 'components', 'infra-docker', 'scripts');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'start.beta.sh'),
      '#!/usr/bin/env bash\necho "start.beta.sh START_BUILD_ONLY=${START_BUILD_ONLY:-}" >> "$CALLS"\n[ -z "${FAIL_PREBUILD:-}" ] || exit 1\n',
      { mode: 0o755 },
    );
  }
  const calls = path.join(work, `${name}.calls`);
  fs.writeFileSync(calls, '');
  // @intent The one seam: the host script puts /usr/bin first on PATH (for the freshly installed CLI), which would run the
  // machine's real git and docker instead of the recorders. The repo dir is the temp repo instead of /opt/thonnas-app.
  const script = remoteScript.replace(/^export PATH="\/usr\/bin:\$PATH"$/m, '').replace('cd "/opt/thonnas-app"', `cd "${repo.replace(/\\/g, '/')}"`);
  const file = path.join(work, `${name}.sh`);
  fs.writeFileSync(file, script);
  const result = bash([file], { CALLS: calls, ...env });
  return { calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean), status: result.status, output: `${result.stdout}${result.stderr}` };
}

const index = (calls: string[], prefix: string) => calls.findIndex((line) => line.startsWith(prefix));

describe('release-beta.sh', () => {
  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'release-beta-test-'));
    bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    fake('thonnas', 'if [ "$1" = "--version" ]; then echo 9.9.9; fi\nif [ "$1" = "start" ] && [ -n "${FAIL_START:-}" ]; then exit 1; fi');
    fake('docker', 'if [ "$1" = "info" ]; then echo /; fi');
    fake('git');
    fake('curl');
    // @intent The local half only talks to AWS: capture the script it would send over SSM, answer "Success" to the poll
    fake(
      'aws',
      'for arg in "$@"; do case "$arg" in file://*) cp "${arg#file://}" "$PARAMS_OUT" ;; esac; done\n' +
        'case "$*" in *send-command*) echo cmd-123 ;; *"--query Status"*) echo Success ;; esac',
    );

    const paramsOut = path.join(work, 'params.json');
    const calls = path.join(work, 'local.calls');
    const result = bash([SCRIPT], { CALLS: calls, PARAMS_OUT: paramsOut, THONNAS_BETA_INSTANCE_ID: 'i-0123456789abcdef0', THONNAS_BETA_BRANCH: 'beta', AWS_REGION: 'us-east-2' });
    if (result.status !== 0) throw new Error(`release-beta.sh failed locally:\n${result.stdout}\n${result.stderr}`);
    remoteScript = (JSON.parse(fs.readFileSync(paramsOut, 'utf8')) as { commands: string[] }).commands[0];
  }, TIMEOUT_MS);

  afterAll(() => {
    fs.rmSync(work, { recursive: true, force: true });
  });

  it('sends one script over SSM that is valid shell', () => {
    const file = path.join(work, 'syntax.sh');
    fs.writeFileSync(file, remoteScript);
    expect(bash(['-n', file], {}).status).toBe(0);
    expect(remoteScript).toContain('cd "/opt/thonnas-app"');
  });

  it('builds the images while the previous release still runs, and only then stops and starts', () => {
    const { calls, status, output } = runRemote('order');
    expect(status).toBe(0);
    expect(output).toContain('Release complete');
    const prebuild = index(calls, 'start.beta.sh START_BUILD_ONLY=1');
    const stop = index(calls, 'thonnas stop --env beta');
    const start = index(calls, 'thonnas start --env beta');
    expect(prebuild).toBeGreaterThan(index(calls, 'thonnas build'));
    expect(stop).toBeGreaterThan(prebuild);
    expect(start).toBeGreaterThan(stop);
    // nothing that touches the checkout or the config runs after the stack is down
    for (const step of ['git reset --hard origin/beta', 'thonnas lib ci', 'thonnas setup', 'thonnas config resolve', 'thonnas build']) {
      expect(index(calls, step)).toBeGreaterThanOrEqual(0);
      expect(index(calls, step)).toBeLessThan(stop);
    }
  }, TIMEOUT_MS);

  it('leaves the running stack alone when the image build fails', () => {
    const { calls, status } = runRemote('prebuild-fails', { FAIL_PREBUILD: '1' });
    expect(status).not.toBe(0);
    expect(index(calls, 'start.beta.sh START_BUILD_ONLY=1')).toBeGreaterThanOrEqual(0);
    expect(index(calls, 'thonnas stop')).toBe(-1);
    expect(index(calls, 'thonnas start')).toBe(-1);
  }, TIMEOUT_MS);

  it('falls back to building during start when the start script has no build-only mode', () => {
    const { calls, status, output } = runRemote('no-prebuild', {}, false);
    expect(status).toBe(0);
    expect(output).toContain('has no build-only mode');
    expect(index(calls, 'thonnas start --env beta')).toBeGreaterThan(index(calls, 'thonnas stop --env beta'));
  }, TIMEOUT_MS);

  it('cleans up unused images, containers and anonymous volumes only after the new stack is up', () => {
    const { calls, status, output } = runRemote('cleanup');
    expect(status).toBe(0);
    const start = index(calls, 'thonnas start --env beta');
    for (const cleanup of ['docker image prune -af', 'docker volume prune -f', 'docker container prune -f --filter label!=com.docker.compose.project=demo', 'docker builder prune -f --keep-storage']) {
      expect(index(calls, cleanup)).toBeGreaterThan(start);
    }
    // named volumes hold the data: never --all on volumes
    expect(calls.some((line) => /^docker volume prune .*(-a\b|--all)/.test(line))).toBe(false);
    expect(output).toContain('docker disk after:');
  }, TIMEOUT_MS);

  it('after a failed start frees build leftovers only and keeps every image the old stack could fall back on', () => {
    const { calls, status, output } = runRemote('start-fails', { FAIL_START: '1' });
    expect(status).not.toBe(0);
    expect(output).toContain('freeing build leftovers only');
    expect(index(calls, 'docker image prune -f')).toBeGreaterThan(index(calls, 'thonnas start --env beta'));
    expect(index(calls, 'docker builder prune -f --keep-storage')).toBeGreaterThanOrEqual(0);
    expect(index(calls, 'docker image prune -af')).toBe(-1);
    expect(index(calls, 'docker volume prune')).toBe(-1);
    expect(index(calls, 'docker container prune')).toBe(-1);
  }, TIMEOUT_MS);

  it('removes stale one-shot containers together with their anonymous volumes', () => {
    fake('docker', 'if [ "$1" = "info" ]; then echo /; fi\nif [ "$1" = "ps" ] && [[ "$*" == *status=exited* ]]; then echo abc123; fi');
    try {
      const { calls, status } = runRemote('stale');
      expect(status).toBe(0);
      expect(index(calls, 'docker rm -f -v abc123')).toBeGreaterThan(index(calls, 'thonnas stop --env beta'));
      expect(index(calls, 'docker rm -f -v abc123')).toBeLessThan(index(calls, 'thonnas start --env beta'));
    } finally {
      fake('docker', 'if [ "$1" = "info" ]; then echo /; fi');
    }
  }, TIMEOUT_MS);
});

