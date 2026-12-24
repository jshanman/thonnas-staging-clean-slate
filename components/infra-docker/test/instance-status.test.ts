// @intent FEAT-016: scripts/instance-status.sh tells the thonnas CLI whether an instance name is already in
// use and by whom. Checked against a stub `docker` that prints canned `docker ps -a` rows.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const hook = path.resolve(here, '..', 'scripts', 'instance-status.sh').replace(/\\/g, '/');

let work: string;
let bin: string;
let rowsFile: string;

function runFull(
  rows: string[] | null,
  root: string,
  extraArgs: string[] = ['--instance', 'demo'],
): { status: number; stdout: string } {
  // rows === null simulates docker not being installed
  if (rows !== null) fs.writeFileSync(rowsFile, rows.join('\n') + (rows.length ? '\n' : ''));
  // rows === null: drop PATH to the system dirs inside bash so a real docker (outside them) is not found
  const argv = rows === null ? ['-c', 'PATH=/usr/bin:/bin; exec bash "$0" "$@"', hook] : [hook];
  const result = spawnSync('bash', [...argv, ...extraArgs, '--root', root], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin.replace(/\\/g, '/')}${path.delimiter}${process.env.PATH ?? ''}`,
      ROWS_FILE: rowsFile.replace(/\\/g, '/'),
    },
  });
  return { status: result.status ?? -1, stdout: result.stdout ?? '' };
}

function run(rows: string[] | null, root: string, extraArgs: string[] = ['--instance', 'demo']): number {
  return runFull(rows, root, extraArgs).status;
}

describe('instance-status.sh', () => {
  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-docker-status-'));
    bin = path.join(work, 'bin');
    rowsFile = path.join(work, 'rows.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'docker'), '#!/usr/bin/env bash\n[ "$1" = "ps" ] && cat "$ROWS_FILE"\nexit 0\n', { mode: 0o755 });
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  it('reports free (0) when no container exists under the name', () => {
    assert.strictEqual(run([], '/work/proj'), 0);
  });

  it('reports running for this root (1) by the project-root label', () => {
    assert.strictEqual(run(['/work/proj||running'], '/work/proj'), 1);
  });

  it('reports occupied by another root (2) by the project-root label', () => {
    assert.strictEqual(run(['/work/other||running'], '/work/proj'), 2);
  });

  it('falls back to the compose working directory when there is no label (older stacks)', () => {
    assert.strictEqual(run(['|/work/proj/components/infra-docker|running'], '/work/proj'), 1);
    assert.strictEqual(run(['|/work/other/components/infra-docker|running'], '/work/proj'), 2);
  });

  it('does not treat a sibling directory with the same prefix as this root', () => {
    assert.strictEqual(run(['|/work/proj-two/components/infra-docker|running'], '/work/proj'), 2);
  });

  it('prefers the label over the working directory', () => {
    assert.strictEqual(run(['/work/proj|/somewhere/else|running'], '/work/proj'), 1);
  });

  it('treats only stopped containers of this root as free (0)', () => {
    assert.strictEqual(run(['/work/proj||exited'], '/work/proj'), 0);
  });

  it('treats stopped containers of another root as occupying the name (2)', () => {
    assert.strictEqual(run(['/work/other||exited'], '/work/proj'), 2);
  });

  it('reports occupied when any container belongs to another root', () => {
    assert.strictEqual(run(['/work/proj||running', '/work/other||running'], '/work/proj'), 2);
  });

  it('matches the same location across Windows, WSL and Docker Desktop path spellings', () => {
    assert.strictEqual(run(['C:\\Code\\Proj||running'], 'c:/code/proj'), 1);
    assert.strictEqual(run(['/mnt/c/code/proj||running'], 'C:\\code\\proj'), 1);
    assert.strictEqual(run(['/run/desktop/mnt/host/c/code/proj||running'], 'C:/Code/Proj/'), 1);
  });

  it('reports free (0) when docker is not installed', (t) => {
    const probe = spawnSync('bash', ['-c', 'PATH=/usr/bin:/bin command -v docker'], { encoding: 'utf8' });
    if (probe.status === 0) return t.skip('a docker binary lives in /usr/bin on this machine');
    assert.strictEqual(run(null, '/work/proj'), 0);
  });

  it('rejects missing arguments with a usage error (64)', () => {
    assert.strictEqual(run([], '/work/proj', []), 64);
  });
});

describe('instance-status.sh --ports', () => {
  const args = ['--instance', 'demo', '--ports'];
  const ports = (stdout: string): number[] => stdout.split(/\r?\n/).filter(Boolean).map(Number);

  before(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-docker-status-ports-'));
    bin = path.join(work, 'bin');
    rowsFile = path.join(work, 'rows.txt');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'docker'), '#!/usr/bin/env bash\n[ "$1" = "ps" ] && cat "$ROWS_FILE"\nexit 0\n', { mode: 0o755 });
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  it('prints the host port of a running stack of this root and still exits 1', () => {
    const r = runFull(['/work/proj||running|0.0.0.0:8080->80/tcp'], '/work/proj', args);
    assert.strictEqual(r.status, 1);
    assert.deepStrictEqual(ports(r.stdout), [8080]);
  });

  it('merges IPv4 and IPv6 duplicates, UDP, loopback binds and several containers, sorted', () => {
    const r = runFull(
      [
        '/work/proj||running|0.0.0.0:80->80/tcp, [::]:80->80/tcp',
        '/work/proj||running|127.0.0.1:20001->8081/tcp, 0.0.0.0:5353->53/udp',
      ],
      '/work/proj',
      args,
    );
    assert.strictEqual(r.status, 1);
    assert.deepStrictEqual(ports(r.stdout), [80, 5353, 20001]);
  });

  it('expands a published port range', () => {
    const r = runFull(['/work/proj||running|0.0.0.0:8000-8002->8000-8002/tcp'], '/work/proj', args);
    assert.deepStrictEqual(ports(r.stdout), [8000, 8001, 8002]);
  });

  it('ignores ports that are exposed but not published', () => {
    const r = runFull(['/work/proj||running|5432/tcp, 0.0.0.0:3000->3000/tcp'], '/work/proj', args);
    assert.deepStrictEqual(ports(r.stdout), [3000]);
  });

  it('prints nothing for a stopped container of this root and exits 0', () => {
    const r = runFull(['/work/proj||exited|'], '/work/proj', args);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout.trim(), '');
  });

  it('prints nothing when another root holds the name and exits 2', () => {
    const r = runFull(['/work/other||running|0.0.0.0:8080->80/tcp'], '/work/proj', args);
    assert.strictEqual(r.status, 2);
    assert.strictEqual(r.stdout.trim(), '');
  });

  it('prints nothing when no container exists', () => {
    const r = runFull([], '/work/proj', args);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout.trim(), '');
  });

  it('prints nothing and exits 0 when docker is not installed', () => {
    const r = runFull(null, '/work/proj', args);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout.trim(), '');
  });

  it('prints no ports without --ports, and keeps the exit code', () => {
    const r = runFull(['/work/proj||running|0.0.0.0:8080->80/tcp'], '/work/proj');
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout.trim(), '');
  });

  it('works for rows written before the Ports column existed (three fields)', () => {
    const r = runFull(['/work/proj||running'], '/work/proj', args);
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout.trim(), '');
  });
});

