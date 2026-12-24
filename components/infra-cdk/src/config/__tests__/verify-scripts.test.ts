import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPTS = path.resolve(__dirname, '../../../scripts/config');
const KEY_ID = 'AKIATESTKEYID00000000';
const SECRET = 'testSecretKeyValue/abcdefghijklmnop12345';
const PASSWORD = 'ghp_testPasswordTokenValue0123456789';
const IS_WIN = process.platform === 'win32';

let tmp: string;
let binDir: string;
let logFile: string;

// @intent Install a stub executable named `name` on both Windows (.cmd) and POSIX (sh) flavours
function installStub(name: 'aws' | 'git', posixBody: string, cmdBody: string): void {
  if (IS_WIN) {
    fs.writeFileSync(path.join(binDir, `${name}.cmd`), `@echo off\r\n${cmdBody.replace(/\n/g, '\r\n')}\r\n`);
  } else {
    fs.writeFileSync(path.join(binDir, name), `#!/bin/sh\n${posixBody}\n`, { mode: 0o755 });
  }
}

// @intent Run a verify script with the stub dir as the only PATH entry and capture all output
function run(script: string, mode: string, extraEnv: Record<string, string> = {}, withStubs = true) {
  const emptyDir = path.join(tmp, 'empty');
  fs.mkdirSync(emptyDir, { recursive: true });
  // @intent On Linux /usr/bin holds git itself, so the tool-missing case must not put it on PATH (the test passed on Windows only and failed the first
  // time CI ran it). Node is started by absolute path and the scripts need no other tool in that case.
  const sysDirs = IS_WIN ? [path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')] : withStubs ? ['/usr/bin', '/bin'] : [];
  const env: NodeJS.ProcessEnv = {
    ...(IS_WIN ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: '.COM;.EXE;.BAT;.CMD' } : {}),
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    PATH: [withStubs ? binDir : emptyDir, ...sysDirs].join(path.delimiter),
    STUB_MODE: mode,
    STUB_LOG: logFile,
    THONNAS_VERIFY_TIMEOUT_MS: mode === 'hang' ? '700' : '15000',
    ...extraEnv,
  };
  // sysDirs hold only OS tools (sleep/ping) on Windows; elsewhere they are left out of the tool-missing case
  return spawnSync(process.execPath, [path.join(SCRIPTS, script)], { env, encoding: 'utf8', timeout: 30000 });
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-scripts-'));
  binDir = path.join(tmp, 'bin');
  fs.mkdirSync(binDir);
  logFile = path.join(tmp, 'stub.log');
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function installAws(): void {
  installStub(
    'aws',
    [
      'echo "$@" >> "$STUB_LOG"',
      'case "$STUB_MODE" in',
      '  ok) echo \'{"Account":"123456789012","Arn":"arn:aws:iam::123456789012:user/tester"}\'; exit 0;;',
      '  auth) echo "An error occurred (InvalidClientTokenId) when calling GetCallerIdentity" >&2; exit 254;;',
      '  net) echo "Could not connect to the endpoint URL" >&2; exit 255;;',
      '  hang) sleep 20; exit 0;;',
      'esac',
    ].join('\n'),
    [
      'echo %* >> "%STUB_LOG%"',
      'if "%STUB_MODE%"=="ok" (echo {"Account":"123456789012","Arn":"arn:aws:iam::123456789012:user/tester"}& exit /b 0)',
      'if "%STUB_MODE%"=="auth" (echo An error occurred ^(InvalidClientTokenId^) 1>&2& exit /b 254)',
      'if "%STUB_MODE%"=="net" (echo Could not connect to the endpoint URL 1>&2& exit /b 255)',
      'if "%STUB_MODE%"=="hang" (ping -n 4 127.0.0.1 >nul& exit /b 0)',
    ].join('\n'),
  );
}

function installGit(): void {
  installStub(
    'git',
    [
      'echo "$@" >> "$STUB_LOG"',
      'if [ -f "$GIT_ASKPASS" ]; then echo askpass-present >> "$STUB_LOG"; fi',
      'echo "prompt=$GIT_TERMINAL_PROMPT" >> "$STUB_LOG"',
      'echo "askpassfile=$GIT_ASKPASS" >> "$STUB_LOG"',
      'case "$STUB_MODE" in',
      '  ok) echo "abc123	refs/heads/main"; exit 0;;',
      '  auth) echo "fatal: Authentication failed for repo" >&2; exit 128;;',
      '  forbidden) echo "error: The requested URL returned error: 403" >&2; exit 128;;',
      '  net) echo "fatal: unable to access: Could not resolve host" >&2; exit 128;;',
      '  hang) sleep 20; exit 0;;',
      'esac',
    ].join('\n'),
    [
      'echo %* >> "%STUB_LOG%"',
      'if exist "%GIT_ASKPASS%" echo askpass-present >> "%STUB_LOG%"',
      'echo prompt=%GIT_TERMINAL_PROMPT% >> "%STUB_LOG%"',
      'echo askpassfile=%GIT_ASKPASS% >> "%STUB_LOG%"',
      'if "%STUB_MODE%"=="ok" (echo abc123 refs/heads/main& exit /b 0)',
      'if "%STUB_MODE%"=="auth" (echo fatal: Authentication failed for repo 1>&2& exit /b 128)',
      'if "%STUB_MODE%"=="forbidden" (echo error: The requested URL returned error: 403 1>&2& exit /b 128)',
      'if "%STUB_MODE%"=="net" (echo fatal: unable to access: Could not resolve host 1>&2& exit /b 128)',
      'if "%STUB_MODE%"=="hang" (ping -n 4 127.0.0.1 >nul& exit /b 0)',
    ].join('\n'),
  );
}

const awsEnv = { AWS_ACCESS_KEY_ID: KEY_ID, AWS_SECRET_ACCESS_KEY: SECRET };
const gitEnv = {
  THONNAS_COMPOSE_GIT_REPO_URL: 'https://example.invalid/acme/shop.git',
  THONNAS_COMPOSE_GIT_USERNAME: 'tester',
  GIT_CLONE_PASSWORD: PASSWORD,
};

function expectNoSecrets(result: { stdout: string; stderr: string }, ...values: string[]): void {
  for (const value of values) {
    expect(result.stdout).not.toContain(value);
    expect(result.stderr).not.toContain(value);
  }
}

describe('verify-aws-credentials.js', () => {
  beforeEach(installAws);

  it('exits 0 and names the caller ARN on success', () => {
    const r = run('verify-aws-credentials.js', 'ok', awsEnv);
    expect(r.status).toBe(0);
    expect(r.stdout.split('\n')[0]).toBe('Authenticated as arn:aws:iam::123456789012:user/tester');
    expectNoSecrets(r, KEY_ID, SECRET);
    expect(fs.readFileSync(logFile, 'utf8')).toContain('sts get-caller-identity');
    expect(fs.readFileSync(logFile, 'utf8')).not.toContain(SECRET);
  });

  it('accepts SECRET__-prefixed variables', () => {
    const r = run('verify-aws-credentials.js', 'ok', { SECRET__AWS_ACCESS_KEY_ID: KEY_ID, SECRET__AWS_SECRET_ACCESS_KEY: SECRET });
    expect(r.status).toBe(0);
  });

  it('exits 1 when AWS rejects the credentials', () => {
    const r = run('verify-aws-credentials.js', 'auth', awsEnv);
    expect(r.status).toBe(1);
    expectNoSecrets(r, KEY_ID, SECRET);
  });

  it('exits 1 when the keys are not provided', () => {
    const r = run('verify-aws-credentials.js', 'ok', {});
    expect(r.status).toBe(1);
  });

  it('exits 2 on a network error', () => {
    const r = run('verify-aws-credentials.js', 'net', awsEnv);
    expect(r.status).toBe(2);
    expectNoSecrets(r, KEY_ID, SECRET);
  });

  it('exits 2 when the aws CLI is missing', () => {
    const r = run('verify-aws-credentials.js', 'ok', awsEnv, false);
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('aws CLI was not found');
    expectNoSecrets(r, KEY_ID, SECRET);
  });

  it('exits 2 when aws exceeds the timeout', () => {
    const r = run('verify-aws-credentials.js', 'hang', awsEnv);
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('timed out');
    expectNoSecrets(r, KEY_ID, SECRET);
  });
});

describe('verify-git-clone-access.js', () => {
  beforeEach(installGit);

  it('exits 0 on success, uses a temporary askpass helper and removes it', () => {
    const r = run('verify-git-clone-access.js', 'ok', gitEnv);
    expect(r.status).toBe(0);
    const log = fs.readFileSync(logFile, 'utf8');
    expect(log).toContain('ls-remote');
    expect(log).toContain('askpass-present');
    expect(log).toContain('prompt=0');
    expect(log).not.toContain(PASSWORD);
    const askpass = /askpassfile=(.*)/.exec(log)?.[1]?.trim() ?? '';
    expect(askpass).not.toBe('');
    expect(fs.existsSync(askpass)).toBe(false);
    expectNoSecrets(r, PASSWORD);
  });

  it('exits 1 on an authentication failure', () => {
    const r = run('verify-git-clone-access.js', 'auth', gitEnv);
    expect(r.status).toBe(1);
    expectNoSecrets(r, PASSWORD);
  });

  it('exits 2 on a 403 (SSO, permissions or rate limit cannot prove the credentials bad)', () => {
    const r = run('verify-git-clone-access.js', 'forbidden', gitEnv);
    expect(r.status).toBe(2);
    expectNoSecrets(r, PASSWORD);
  });

  it('exits 2 on a network error', () => {
    const r = run('verify-git-clone-access.js', 'net', gitEnv);
    expect(r.status).toBe(2);
    expectNoSecrets(r, PASSWORD);
  });

  it('exits 2 when git is missing', () => {
    const r = run('verify-git-clone-access.js', 'ok', gitEnv, false);
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('git was not found');
    expectNoSecrets(r, PASSWORD);
  });

  it('exits 2 when git exceeds the timeout', () => {
    const r = run('verify-git-clone-access.js', 'hang', gitEnv);
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('timed out');
    expectNoSecrets(r, PASSWORD);
  });

  it('exits 2 when the repository URL is not set', () => {
    const r = run('verify-git-clone-access.js', 'ok', { GIT_CLONE_PASSWORD: PASSWORD });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('THONNAS_COMPOSE_GIT_REPO_URL is not set');
    expectNoSecrets(r, PASSWORD);
  });
});

