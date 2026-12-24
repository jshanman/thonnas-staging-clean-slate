import { describe, expect, it, jest } from '@jest/globals';
import { accountName, decodeValue, encodeValue, serviceName } from '../codec';
import { createMemoryAdapter } from '../adapter-memory';
import { createMacosAdapter } from '../adapter-macos';
import { createLinuxAdapter } from '../adapter-linux';
import { createWindowsAdapter } from '../adapter-windows';
import { createOsKeychainProvider, isKeychainDisabled, isKeychainLocalEnv } from '../provider';
import { runKeychainTool, type ToolResult, type ToolRunner } from '../run-tool';
import { selectKeychainAdapter } from '../select';
import { KeychainError, type KeychainAdapter } from '../types';

const CANARY = 'canary-Zq9!secret value';

const ok = (stdout = '', stderr = '', code: number | null = 0): ToolResult => ({ stdout, stderr, code });

function recorder(reply: (command: string, args: string[], input?: string, env?: Record<string, string>) => ToolResult) {
  const calls: Array<{ command: string; args: string[]; input?: string; env?: Record<string, string> }> = [];
  const run: ToolRunner = async (command, args, options) => {
    calls.push({ command, args, input: options?.input, env: options?.env });
    return reply(command, args, options?.input, options?.env);
  };
  return { run, calls };
}

describe('degradation rules (code review)', () => {
  it('every kind except unavailable degrades the provider', () => {
    for (const kind of ['locked', 'denied', 'timeout', 'failed'] as const) expect(new KeychainError(kind, 'x').degradesProvider).toBe(true);
    expect(new KeychainError('unavailable', 'x').degradesProvider).toBe(false);
  });
  it('a probe that times out is rethrown, not reported as unavailable', async () => {
    const adapter = { ...createMemoryAdapter(), isAvailable: async () => { throw new KeychainError('timeout', 'slow', 'Probe timed out.'); } };
    const provider = createOsKeychainProvider({ projectRoot: '/x', adapter, env: {}, projectName: 'p' });
    await expect(provider.available!()).rejects.toMatchObject({ kind: 'timeout' });
    await expect(provider.resolve({ componentKey: 'a', componentInstanceKey: 'a', secretName: 'K', env: 'development' })).rejects.toMatchObject({ kind: 'timeout' });
  });
  it('a probe reporting kind unavailable stays a clean negative', async () => {
    const adapter = { ...createMemoryAdapter(), isAvailable: async () => { throw new KeychainError('unavailable', 'none', 'Install it.'); } };
    const provider = createOsKeychainProvider({ projectRoot: '/x', adapter, env: {}, projectName: 'p' });
    expect(await provider.available!()).toBe(false);
  });
  it('an entry that is not v1 fails the read instead of looking missing', async () => {
    const adapter = createMemoryAdapter();
    await adapter.set('thonnas/p/development', 'a:K', 'plain-old-value');
    const provider = createOsKeychainProvider({ projectRoot: '/x', adapter, env: {}, projectName: 'p' });
    await expect(provider.resolve({ componentKey: 'a', componentInstanceKey: 'a', secretName: 'K', env: 'development' })).rejects.toMatchObject({ degradesProvider: true });
  });
});

describe('codec and namespacing', () => {
  it('round-trips newlines, unicode and PEM-like text', () => {
    for (const v of ['plain', 'line1\nline2\r\nline3', 'ünï©ode ✓', '-----BEGIN KEY-----\nabc\n-----END KEY-----\n', ' spaced ']) {
      expect(decodeValue(encodeValue(v))).toBe(v);
    }
  });
  it('encodes to a quote-free alphabet', () => {
    expect(encodeValue(CANARY)).toMatch(/^v1:[A-Za-z0-9+/=]+$/);
  });
  it('rejects entries that are not v1', () => {
    expect(() => decodeValue('plain')).toThrow(KeychainError);
  });
  it('namespaces by project, env, component instance and secret name (AC-6.2)', () => {
    expect(serviceName('shop', 'development')).toBe('thonnas/shop/development');
    expect(serviceName('shop', 'feature/x')).toBe('thonnas/shop/feature/x');
    expect(accountName('api::main', 'DB_PASSWORD')).toBe('api::main:DB_PASSWORD');
  });
  it.each(['a"b', 'a\\b', 'a|b', 'a\nb'])('rejects unsafe project name %j without echoing control chars', (bad) => {
    expect(() => serviceName(bad, 'development')).toThrow(/Rename it/);
  });
});

describe('local env and disable rules (P6)', () => {
  it('serves only local envs', () => {
    for (const e of ['development', 'local', 'feature/x', 'ephemeral/pr-1']) expect(isKeychainLocalEnv(e)).toBe(true);
    for (const e of ['beta', 'staging', 'production', 'release']) expect(isKeychainLocalEnv(e)).toBe(false);
  });
  it('is disabled by CI and THONNAS_DISABLE_KEYCHAIN', () => {
    expect(isKeychainDisabled({ CI: 'true' })).toBe(true);
    expect(isKeychainDisabled({ CI: 'false' })).toBe(false);
    expect(isKeychainDisabled({ CI: '1' })).toBe(true);
    expect(isKeychainDisabled({ THONNAS_DISABLE_KEYCHAIN: '1' })).toBe(true);
    expect(isKeychainDisabled({})).toBe(false);
  });
});

const req = (over: Record<string, string> = {}) => ({
  componentKey: 'api',
  componentInstanceKey: 'api::main',
  secretName: 'DB_PASSWORD',
  env: 'development',
  ...over,
});

describe('os-keychain provider', () => {
  const make = (adapter: KeychainAdapter = createMemoryAdapter(), env: NodeJS.ProcessEnv = {}) =>
    createOsKeychainProvider({ projectRoot: '/p', adapter, env, projectName: 'shop' });

  it('stores, resolves and deletes through the adapter, namespaced and encoded', async () => {
    const adapter = createMemoryAdapter();
    const provider = make(adapter);
    await provider.store!({ ...req(), value: CANARY });
    const raw = adapter.dump();
    expect([...raw.keys()][0]).toBe('thonnas/shop/development\u0000api::main:DB_PASSWORD');
    expect([...raw.values()][0]).toBe(encodeValue(CANARY));
    expect(await provider.resolve(req())).toBe(CANARY);
    await provider.delete!(req());
    expect(await provider.resolve(req())).toBeUndefined();
    await provider.delete!(req()); // idempotent
  });
  it('keeps projects, envs and instances apart', async () => {
    const adapter = createMemoryAdapter();
    const a = createOsKeychainProvider({ projectRoot: '/p', adapter, env: {}, projectName: 'a' });
    const b = createOsKeychainProvider({ projectRoot: '/p', adapter, env: {}, projectName: 'b' });
    await a.store!({ ...req(), value: 'A' });
    expect(await b.resolve(req())).toBeUndefined();
    expect(await a.resolve(req({ env: 'local' }))).toBeUndefined();
    expect(await a.resolve(req({ componentInstanceKey: 'api::other' }))).toBeUndefined();
  });
  it('prefetches a whole service with one getAll call and then serves from cache', async () => {
    const adapter = createMemoryAdapter();
    await adapter.set('thonnas/shop/development', 'api::main:A', encodeValue('1'));
    await adapter.set('thonnas/shop/development', 'api::main:B', encodeValue('2'));
    const getAll = jest.spyOn(adapter, 'getAll');
    const get = jest.spyOn(adapter, 'get');
    const provider = make(adapter);
    expect(await provider.resolve(req({ secretName: 'A' }))).toBe('1');
    expect(await provider.resolve(req({ secretName: 'B' }))).toBe('2');
    expect(await provider.resolve(req({ secretName: 'C' }))).toBeUndefined();
    expect(getAll).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
  });
  it('does not serve CI or disabled runs', () => {
    expect(make(undefined, { CI: 'true' }).supportsEnv('development')).toBe(false);
    expect(make(undefined, { THONNAS_DISABLE_KEYCHAIN: '1' }).supportsEnv('development')).toBe(false);
    expect(make().supportsEnv('development')).toBe(true);
    expect(make().supportsEnv('beta')).toBe(false);
  });
  it('is unavailable (reads empty, writes throw the reason) when the adapter says so', async () => {
    const adapter: KeychainAdapter = {
      ...createMemoryAdapter(),
      isAvailable: async () => ({ available: false, reason: 'install libsecret-tools' }),
    };
    const provider = make(adapter);
    expect(await provider.available()).toBe(false);
    expect(await provider.resolve(req())).toBeUndefined();
    await expect(provider.store!({ ...req(), value: CANARY })).rejects.toThrow(/libsecret/);
  });
  it('propagates a locked read as a degrading error without leaking values', async () => {
    const adapter: KeychainAdapter = {
      ...createMemoryAdapter(),
      getAll: undefined,
      get: async () => {
        throw new KeychainError('locked', 'locked', 'Unlock the keychain');
      },
    };
    const err = await make(adapter).resolve(req()).catch((e) => e as KeychainError);
    expect(err).toBeInstanceOf(KeychainError);
    expect((err as KeychainError).degradesProvider).toBe(true);
    expect((err as KeychainError).hint).toMatch(/Unlock/);
  });
  it('keeps ten parallel stores of different keys intact (AC-5.8)', async () => {
    const adapter = createMemoryAdapter();
    const provider = make(adapter);
    await Promise.all(Array.from({ length: 10 }, (_, i) => provider.store!({ ...req({ secretName: `K${i}` }), value: `v${i}` })));
    const fresh = make(adapter);
    for (let i = 0; i < 10; i += 1) expect(await fresh.resolve(req({ secretName: `K${i}` }))).toBe(`v${i}`);
  });
});

describe('macOS adapter command construction', () => {
  it('writes the value on stdin only and reads/deletes through argv without a value', async () => {
    const enc = encodeValue(CANARY);
    const { run, calls } = recorder((_c, args) => (args[0] === 'find-generic-password' ? ok(`${enc}\n`) : ok()));
    const a = createMacosAdapter(run);
    await a.set('thonnas/p/development', 'api:K', enc);
    expect(await a.get('thonnas/p/development', 'api:K')).toBe(enc);
    await a.delete('thonnas/p/development', 'api:K');
    const [set, get, del] = calls;
    expect(set.args).toEqual(['-i']);
    expect(set.input).toContain(`-w "${enc}"`);
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain(enc);
    expect(get.args).toEqual(['find-generic-password', '-s', 'thonnas/p/development', '-a', 'api:K', '-w']);
    expect(del.args[0]).toBe('delete-generic-password');
  });
  it('maps not-found to undefined and a locked keychain to a degrading error', async () => {
    const notFound = createMacosAdapter(recorder(() => ok('', 'The specified item could not be found in the keychain.', 44)).run);
    expect(await notFound.get('s', 'a')).toBeUndefined();
    await expect(notFound.delete('s', 'a')).resolves.toBeUndefined();
    const locked = createMacosAdapter(recorder(() => ok('', 'User interaction is not allowed.', 36)).run);
    await expect(locked.get('s', 'a')).rejects.toMatchObject({ kind: 'locked', degradesProvider: true });
  });
  it('rejects a command line over 4 KB before it reaches the tool', async () => {
    const { run, calls } = recorder(() => ok());
    await expect(createMacosAdapter(run).set('s', 'a', 'v1:' + 'A'.repeat(5000))).rejects.toThrow(/4 KB/);
    expect(calls).toHaveLength(0);
  });
});

describe('Linux adapter command construction', () => {
  const env = { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1/bus' };
  it('stores the value on stdin, never in argv, and looks up by attributes', async () => {
    const enc = encodeValue(CANARY);
    const { run, calls } = recorder((_c, args) => (args[0] === 'lookup' ? ok(enc) : ok()));
    const a = createLinuxAdapter(run, env);
    await a.set('svc', 'acct', enc);
    expect(await a.get('svc', 'acct')).toBe(enc);
    await a.delete('svc', 'acct');
    expect(calls[0].input).toBe(enc);
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain(enc);
    expect(calls[0].args.slice(0, 1)).toEqual(['store']);
    expect(calls[1].args).toEqual(['lookup', 'service', 'svc', 'account', 'acct']);
    expect(calls[2].args).toEqual(['clear', 'service', 'svc', 'account', 'acct']);
  });
  it('reports unavailable without a D-Bus session or secret-tool', async () => {
    expect((await createLinuxAdapter(recorder(() => ok()).run, {}).isAvailable()).available).toBe(false);
    const missing: ToolRunner = async () => {
      throw new KeychainError('unavailable', 'secret-tool is not installed');
    };
    const r = await createLinuxAdapter(missing, env).isAvailable();
    expect(r.available).toBe(false);
    expect(r.reason).toMatch(/libsecret-tools/);
  });
  it('has no getAll: search --all silently skips locked items, so reads go per key where a locked keyring is reported', async () => {
    const a = createLinuxAdapter(recorder(() => ok('', 'Cannot autolaunch D-Bus', 1)).run, env);
    expect(a.getAll).toBeUndefined();
    await expect(a.get('svc', 'acct')).rejects.toMatchObject({ kind: 'locked', degradesProvider: true });
  });
});

describe('Windows adapter command construction', () => {
  it('passes the encoded value only through the child environment, never argv or the script', async () => {
    const enc = encodeValue(CANARY);
    const { run, calls } = recorder((_c, _a, _i, env) => (env?.THONNAS_KC_OP === 'get' ? ok(enc) : ok()));
    const a = createWindowsAdapter(run);
    await a.set('svc', 'acct', enc);
    expect(await a.get('svc', 'acct')).toBe(enc);
    expect(calls[0].env?.THONNAS_KC_VALUE).toBe(enc);
    expect(calls[1].env?.THONNAS_KC_VALUE).toBeUndefined();
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain(enc);
    expect(Buffer.from(calls[0].args[calls[0].args.length - 1], 'base64').toString('utf16le')).not.toContain(enc);
    expect(calls[0].args).toContain('-EncodedCommand');
    expect(calls[0].input).toBeUndefined();
  });
  it('maps exit codes: 3 is not found, 4 is a failure whose error never carries tool output', async () => {
    const nf = createWindowsAdapter(recorder(() => ok('', '', 3)).run);
    expect(await nf.get('s', 'a')).toBeUndefined();
    const bad = createWindowsAdapter(recorder(() => ok('', `ERR:exception ${CANARY}`, 4)).run);
    const err = await bad.set('s', 'a', encodeValue(CANARY)).catch((e) => e as Error);
    expect(err).toBeInstanceOf(KeychainError);
    expect(String((err as Error).message) + String((err as KeychainError).hint)).not.toContain(CANARY);
    expect(String((err as Error).message) + String((err as KeychainError).hint)).not.toContain(encodeValue(CANARY));
  });
  it('refuses a secret over the 2560-byte credential blob limit with a clear message, without calling PowerShell', async () => {
    const { run, calls } = recorder(() => ok());
    const err = await createWindowsAdapter(run).set('s', 'a', encodeValue('x'.repeat(2000))).catch((e) => e as KeychainError);
    expect(err).toMatchObject({ kind: 'failed' });
    expect(String((err as Error).message)).toMatch(/too large/);
    expect(calls).toHaveLength(0);
  });
  it('reads and writes UTF-8 (script sets the console output encoding)', () => {
    const { run, calls } = recorder(() => ok());
    void createWindowsAdapter(run).get('s', 'a');
    const script = Buffer.from(calls[0].args[calls[0].args.length - 1], 'base64').toString('utf16le');
    expect(script).toContain('UTF8Encoding');
    expect(script).toContain('GetLastWin32Error()==1168');
  });
  it('parses the one-spawn getAll listing', async () => {
    const a = createWindowsAdapter(recorder(() => ok('api:A\tv1:AAA\r\napi:B\tv1:BBB\r\n')).run);
    expect([...(await a.getAll!('svc')).entries()]).toEqual([['api:A', 'v1:AAA'], ['api:B', 'v1:BBB']]);
  });
});

describe('runKeychainTool', () => {
  it('feeds stdin, merges child env, and returns output', async () => {
    const r = await runKeychainTool(
      process.execPath,
      ['-e', "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>process.stdout.write(d+'|'+process.env.KC_TEST))"],
      { input: 'hello', env: { KC_TEST: 'x' } },
    );
    expect(r).toMatchObject({ stdout: 'hello|x', code: 0 });
  });
  it('times out a tool that never answers with a degrading timeout error (AC-6.8)', async () => {
    const err = (await runKeychainTool(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { timeoutMs: 250 }).catch((e) => e as KeychainError)) as KeychainError;
    expect(err).toBeInstanceOf(KeychainError);
    expect(err.kind).toBe('timeout');
    expect(err.degradesProvider).toBe(true);
  });
  it('reports a missing tool as unavailable', async () => {
    const err = (await runKeychainTool('definitely-not-a-real-tool-xyz', []).catch((e) => e)) as KeychainError;
    expect(err.kind).toBe('unavailable');
  });
  it('never puts input or env values into errors', async () => {
    const err = (await runKeychainTool('definitely-not-a-real-tool-xyz', [], { input: CANARY, env: { S: CANARY } }).catch((e) => e)) as KeychainError;
    expect(`${err.message} ${err.hint}`).not.toContain(CANARY);
  });
});

describe('adapter selection', () => {
  it('honours none, memory and the jest default', () => {
    expect(selectKeychainAdapter({ THONNAS_KEYCHAIN_ADAPTER: 'none' }, 'win32')).toBeUndefined();
    expect(selectKeychainAdapter({ THONNAS_KEYCHAIN_ADAPTER: 'memory' }, 'win32')?.id).toBe('memory');
    expect(selectKeychainAdapter({ JEST_WORKER_ID: '1' }, 'win32')).toBeUndefined();
  });
  it('auto-selects by platform', () => {
    expect(selectKeychainAdapter({}, 'darwin')?.id).toBe('macos-keychain');
    expect(selectKeychainAdapter({}, 'win32')?.id).toBe('windows-credential-manager');
    expect(selectKeychainAdapter({}, 'linux')?.id).toBe('libsecret');
    expect(selectKeychainAdapter({}, 'freebsd')).toBeUndefined();
  });
});

