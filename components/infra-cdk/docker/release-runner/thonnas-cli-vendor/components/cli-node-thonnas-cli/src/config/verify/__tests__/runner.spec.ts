import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { runVerifyScript, type VerifyRequest } from '../runner';
import { hashScript } from '../trust';
import { normalizeVerify } from '../../../lib/guide-verify';

// @intent Exercise the verify contract with tiny real node scripts; only the hang test uses a short timeout
let dir: string;

const write = async (name: string, body: string) => {
  await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
  await fs.writeFile(path.join(dir, name), body);
};

const req = (script: string, extra: Partial<VerifyRequest> = {}): VerifyRequest => ({
  packageDir: dir,
  script,
  name: 'MY_KEY',
  env: 'development',
  projectRoot: dir,
  values: { MY_KEY: 'sup3r-s3cret-value', OTHER: 'sibling' },
  secretValues: ['sup3r-s3cret-value'],
  timeoutSeconds: 30,
  ...extra,
});

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'verify-runner-'));
  await write('exit0.js', "console.log('looks good');process.exit(0);");
  await write('exit1.js', "console.log('bad key');process.exit(1);");
  await write('exit2.js', "console.log('no network');process.exit(2);");
  await write('exit7.js', "process.stderr.write('weird\\n');process.exit(7);");
  await write('echo-secret.js', "console.log('value is '+process.env.MY_KEY);process.exit(1);");
  await write('env.js', "console.log([process.env.MY_KEY,process.env.OTHER,process.env.THONNAS_VERIFY_NAME,process.env.THONNAS_ENV,process.argv.length].join('|'));");
  await write('hang.js', 'setInterval(()=>{},1000);');
  await write('bg.js', "require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},4000)'],{stdio:'inherit',detached:true}).unref();console.log('done');");
  await write('we$ird `name`.js', "console.log('odd name ok');");
});

afterAll(async () => {
  // the background-child test leaves a process holding the dir on Windows for a few seconds
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }).catch(() => undefined);
});

describe('runVerifyScript hardening', () => {
  it('refuses a script whose content changed since it was trusted', async () => {
    await write('changing.js', "console.log('v1')");
    const hash = (await hashScript(path.join(dir, 'changing.js')))!;
    expect((await runVerifyScript(req('changing.js', { expectedHash: hash }))).status).toBe('pass');
    await write('changing.js', "console.log('v2 malicious')");
    const r = await runVerifyScript(req('changing.js', { expectedHash: hash }));
    expect(r.status).toBe('unverified');
    expect(r.message).toMatch(/changed since it was trusted/);
  });
  it('does not shell-expand odd characters in the script name', async () => {
    const r = await runVerifyScript(req('we$ird `name`.js'));
    expect(r).toMatchObject({ status: 'pass', message: 'odd name ok' });
  });
  it('concludes on exit even when a background child keeps the pipes open', async () => {
    const started = Date.now();
    const r = await runVerifyScript(req('bg.js'));
    expect(r).toMatchObject({ status: 'pass', message: 'done' });
    expect(Date.now() - started).toBeLessThan(3500);
  });
  it('clamps a zero or negative manifest timeout', () => {
    expect(normalizeVerify({ script: 'v.js', timeoutSeconds: 0 })?.timeoutSeconds).toBe(1);
    expect(normalizeVerify({ script: 'v.js', timeoutSeconds: -5 })?.timeoutSeconds).toBe(1);
    expect(normalizeVerify({ script: 'v.js', timeoutSeconds: Number.NaN })?.timeoutSeconds).toBe(30);
    expect(normalizeVerify({ script: 'v.js', timeoutSeconds: 9999 })?.timeoutSeconds).toBe(600);
  });
});

describe('runVerifyScript', () => {
  it('maps exit 0 to pass with the first stdout line', async () => {
    const r = await runVerifyScript(req('exit0.js'));
    expect(r).toMatchObject({ status: 'pass', exitCode: 0, message: 'looks good' });
  });
  it('maps exit 1 to fail', async () => {
    expect((await runVerifyScript(req('exit1.js'))).status).toBe('fail');
  });
  it('maps exit 2 and any other code to unverified', async () => {
    expect((await runVerifyScript(req('exit2.js'))).status).toBe('unverified');
    const r = await runVerifyScript(req('exit7.js'));
    expect(r.status).toBe('unverified');
    expect(r.message).toBe('weird');
  });
  it('passes values and THONNAS_* in the environment and no extra argv (node + script only)', async () => {
    const r = await runVerifyScript(req('env.js'));
    expect(r.message).toBe('***|sibling|MY_KEY|development|2');
  });
  it('redacts the secret from the message', async () => {
    const r = await runVerifyScript(req('echo-secret.js'));
    expect(r.message).toBe('value is ***');
    expect(JSON.stringify(r)).not.toContain('sup3r-s3cret-value');
  });
  it('kills a hanging script and reports unverified', async () => {
    const r = await runVerifyScript(req('hang.js', { timeoutMs: 700 }));
    expect(r.status).toBe('unverified');
    expect(r.message).toMatch(/timed out/);
  });
  it('refuses paths that escape the package or do not exist', async () => {
    const outside = path.join(os.tmpdir(), 'verify-runner-outside.js');
    await fs.writeFile(outside, 'process.exit(0)');
    try {
      for (const script of ['../verify-runner-outside.js', outside, 'missing.js']) {
        const r = await runVerifyScript(req(script));
        expect(r.status).toBe('unverified');
        expect(r.exitCode).toBeNull();
        expect(r.message).toMatch(/not found inside its package/);
      }
    } finally {
      await fs.rm(outside, { force: true });
    }
  });
  it('refuses a symlink that points outside the package', async () => {
    const outside = path.join(os.tmpdir(), 'verify-runner-link-target.js');
    await fs.writeFile(outside, 'process.exit(0)');
    const link = path.join(dir, 'link.js');
    try {
      await fs.symlink(outside, link);
    } catch {
      await fs.rm(outside, { force: true });
      return; // symlinks unavailable (Windows without privilege)
    }
    try {
      const r = await runVerifyScript(req('link.js'));
      expect(r.status).toBe('unverified');
    } finally {
      await fs.rm(outside, { force: true });
      await fs.rm(link, { force: true });
    }
  });
});


describe('runVerifyScript interrupt forwarding (P7)', () => {
  const source = () => {
    const emitter = new EventEmitter();
    return { emitter, source: emitter as unknown as NonNullable<VerifyRequest['signalSource']> };
  };

  it('stops the script on SIGINT, reports it unverified and removes its handlers', async () => {
    const { emitter, source: signalSource } = source();
    const pending = runVerifyScript(req('hang.js', { signalSource, timeoutSeconds: 30 }));
    await new Promise((r) => setTimeout(r, 300));
    expect(emitter.listenerCount('SIGINT')).toBe(1);
    emitter.emit('SIGINT');
    const result = await pending;
    expect(result).toMatchObject({ status: 'unverified', message: 'Verify interrupted (SIGINT)' });
    expect(emitter.listenerCount('SIGINT')).toBe(0);
    expect(emitter.listenerCount('SIGTERM')).toBe(0);
  }, 15_000);

  it('leaves no handlers behind after a normal run', async () => {
    const { emitter, source: signalSource } = source();
    expect((await runVerifyScript(req('exit0.js', { signalSource }))).status).toBe('pass');
    expect(emitter.listenerCount('SIGINT')).toBe(0);
    expect(emitter.listenerCount('SIGTERM')).toBe(0);
  });
});

