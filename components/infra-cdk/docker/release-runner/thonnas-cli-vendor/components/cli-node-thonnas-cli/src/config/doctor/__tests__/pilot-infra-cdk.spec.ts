import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigDoctor } from '../config-doctor';
import { exitCodeForReport, type DoctorReport } from '../types';
import { formatJson } from '../format';

// @intent Pilot proof: doctor verifies the tracked infra-cdk metadata through its real verify script, with a stub `aws` on PATH
const SRC = path.resolve(__dirname, '../../../../../infra-cdk');
const IS_WIN = process.platform === 'win32';
const KEY_ID = 'AKIAPILOTKEYID0000000';
const SECRET = 'pilotSecretKeyValue/abcdef0123456789xyz';

let root: string;
let binDir: string;
const savedEnv: Record<string, string | undefined> = {};

const copy = async (rel: string) => {
  await fs.mkdir(path.dirname(path.join(root, 'components', 'infra-cdk', rel)), { recursive: true });
  await fs.cp(path.join(SRC, rel), path.join(root, 'components', 'infra-cdk', rel), { recursive: true });
};

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'doctor-pilot-'));
  await fs.writeFile(path.join(root, 'thonnas-package.json'), JSON.stringify({ name: '@thonnas/pilot', version: '0.0.1', thonnas: { package_type: 'project' } }));
  for (const rel of ['thonnas-package.json', 'thonnas-config.json', 'thonnas-secrets.json', 'docs/guides', 'scripts/config']) await copy(rel);
  binDir = path.join(root, 'bin');
  await fs.mkdir(binDir);
  if (IS_WIN) {
    await fs.writeFile(
      path.join(binDir, 'aws.cmd'),
      [
        '@echo off',
        'if "%STUB_MODE%"=="ok" (echo {"Arn":"arn:aws:iam::123456789012:user/tester"}& exit /b 0)',
        'if "%STUB_MODE%"=="auth" (echo An error occurred ^(InvalidClientTokenId^) 1>&2& exit /b 254)',
        'if "%STUB_MODE%"=="net" (echo Could not connect to the endpoint URL 1>&2& exit /b 255)',
        'exit /b 255',
      ].join('\r\n'),
    );
  } else {
    await fs.writeFile(
      path.join(binDir, 'aws'),
      [
        '#!/bin/sh',
        'case "$STUB_MODE" in',
        '  ok) echo \'{"Arn":"arn:aws:iam::123456789012:user/tester"}\'; exit 0;;',
        '  auth) echo "An error occurred (InvalidClientTokenId)" >&2; exit 254;;',
        '  net) echo "Could not connect to the endpoint URL" >&2; exit 255;;',
        'esac',
        'exit 255',
      ].join('\n'),
      { mode: 0o755 },
    );
  }
  for (const k of ['PATH', 'Path', 'STUB_MODE']) savedEnv[k] = process.env[k];
});

afterEach(async () => {
  await fs.rm(path.join(root, '.thonnas'), { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const doctor = (mode: string, values: Record<string, string | undefined>, opts: Record<string, unknown> = {}) => {
  const pathKey = IS_WIN ? 'Path' : 'PATH';
  process.env[pathKey] = `${binDir}${path.delimiter}${process.env[pathKey] ?? ''}`;
  process.env.STUB_MODE = mode;
  process.env.THONNAS_VERIFY_TIMEOUT_MS = '20000';
  return new ConfigDoctor(
    { projectRoot: root, env: 'beta', yes: true, nonInteractive: true, ...opts } as never,
    { resolveSecret: async (e) => values[e.name], resolveConfig: async () => undefined },
  );
};
const aws = (r: DoctorReport) =>
  r.results.filter((x) => x.name === 'AWS_ACCESS_KEY_ID' || x.name === 'AWS_SECRET_ACCESS_KEY');

describe('pilot: infra-cdk AWS credentials through ConfigDoctor', () => {
  const vals = { AWS_ACCESS_KEY_ID: KEY_ID, AWS_SECRET_ACCESS_KEY: SECRET };

  it('passes both keys from one verify run when aws accepts them', async () => {
    const report = await doctor('ok', vals).run();
    expect(aws(report).map((r) => r.status)).toEqual(['pass', 'pass']);
    expect(aws(report)[0].message).toContain('arn:aws:iam::123456789012:user/tester');
  });

  it('fails (exit 1) when aws rejects the credentials, even though the entries are optional', async () => {
    const report = await doctor('auth', vals).run();
    expect(aws(report).map((r) => r.status)).toEqual(['fail', 'fail']);
    expect(exitCodeForReport(report, false)).toBe(1);
  });

  it('reports unverified when aws cannot be reached, failing only under --strict', async () => {
    const report = await doctor('net', vals).run();
    expect(aws(report).map((r) => r.status)).toEqual(['unverified', 'unverified']);
    const awsOnly = { ...report, results: aws(report) };
    expect(exitCodeForReport(awsOnly, false)).toBe(0);
    expect(exitCodeForReport(awsOnly, true)).toBe(1);
  });

  it('reports missing keys with the guide path and runs nothing', async () => {
    const report = await doctor('ok', {}).run();
    const r = aws(report);
    expect(r.map((x) => x.status)).toEqual(['missing', 'missing']);
    expect(report.results.find((x) => x.name === 'AWS_ACCESS_KEY_ID')).toMatchObject({ guide: 'components/infra-cdk/docs/guides/aws-credentials.md' });
  });

  it('never prints the key or secret', async () => {
    for (const mode of ['ok', 'auth', 'net']) {
      const text = formatJson(await doctor(mode, vals).run());
      expect(text).not.toContain(KEY_ID);
      expect(text).not.toContain(SECRET);
    }
  });

  it('does not run the script without --yes when non-interactive', async () => {
    const report = await doctor('ok', vals, { yes: false }).run();
    expect(aws(report).map((r) => r.status)).toEqual(['untrusted', 'untrusted']);
  });
});

