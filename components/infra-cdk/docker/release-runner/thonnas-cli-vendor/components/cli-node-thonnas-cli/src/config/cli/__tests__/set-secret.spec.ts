import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs from 'node:fs/promises';
import { handleSetSecret } from '../set-secret';
import { handleGetSecret } from '../get-secret';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import { encodeValue } from '../../resolution/keychain/codec';
import { CANARY, createSecretProject, fakeFileProvider, makeRegistry, scriptedPrompt } from './secret-fixture';

const roots: string[] = [];
const project = async (extra?: { second?: boolean }) => {
  const r = await createSecretProject(extra);
  roots.push(r);
  return r;
};
afterEach(async () => {
  for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  delete process.env.DB_PASSWORD;
});

describe('set-secret', () => {
  it('stores through the keychain for a local env and reports the provider (AC-5.1)', async () => {
    const root = await project();
    const adapter = createMemoryAdapter();
    const log = jest.fn();
    const result = await handleSetSecret({
      projectRoot: root,
      key: 'DB_PASSWORD',
      env: 'development',
      registry: await makeRegistry(root, adapter),
      readHidden: async () => CANARY,
      isTty: true,
      isCi: false,
      log,
      warn: jest.fn(),
    });
    expect(result).toMatchObject({ success: true, name: 'DB_PASSWORD', provider: 'os-keychain', env: 'development' });
    expect([...adapter.dump().values()]).toEqual([encodeValue(CANARY)]);
    expect(log.mock.calls.flat().join('\n')).toContain('os-keychain');
    expect(log.mock.calls.flat().join('\n')).not.toContain(CANARY);
  });

  it('reads from stdin and never echoes the value (AC-5.2)', async () => {
    const root = await project();
    const log = jest.fn();
    const result = await handleSetSecret({
      projectRoot: root,
      key: 'DB_PASSWORD',
      stdin: true,
      readStdin: async () => CANARY,
      registry: await makeRegistry(root),
      isTty: false,
      isCi: false,
      log,
      warn: jest.fn(),
    });
    expect(result.provider).toBe('os-keychain');
    expect(JSON.stringify(log.mock.calls)).not.toContain(CANARY);
  });

  it('fails without a terminal or --stdin instead of reading argv', async () => {
    const root = await project();
    await expect(
      handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', registry: await makeRegistry(root), isTty: false, isCi: false, log: jest.fn(), warn: jest.fn() }),
    ).rejects.toThrow(/--stdin/);
  });

  it('accepts --value with a warning on stderr, and refuses it in CI and with --json (AC-5.2)', async () => {
    const root = await project();
    const warn = jest.fn();
    await handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', value: CANARY, registry: await makeRegistry(root), isCi: false, isTty: false, log: jest.fn(), warn });
    expect(String(warn.mock.calls[0][0])).toMatch(/shell history/);
    expect(String(warn.mock.calls[0][0])).not.toContain(CANARY);
    await expect(handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', value: CANARY, registry: await makeRegistry(root), isCi: true, log: jest.fn(), warn })).rejects.toThrow(/--stdin/);
    await expect(handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', value: CANARY, json: true, registry: await makeRegistry(root), isCi: false, log: jest.fn(), warn })).rejects.toThrow(/--stdin/);
  });

  it('rejects an empty value', async () => {
    const root = await project();
    await expect(
      handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', stdin: true, readStdin: async () => '', registry: await makeRegistry(root), isCi: false, isTty: false, log: jest.fn(), warn: jest.fn() }),
    ).rejects.toThrow(/empty/);
  });

  it('gives a helpful error for an unknown key and names candidates for an ambiguous one (AC-5.3)', async () => {
    const root = await project({ second: true });
    const base = { projectRoot: root, stdin: true, readStdin: async () => CANARY, isCi: false, isTty: false, log: jest.fn(), warn: jest.fn() };
    await expect(handleSetSecret({ ...base, key: 'DB_PASWORD', registry: await makeRegistry(root) })).rejects.toThrow(/Declared secrets include: .*DB_PASSWORD/);
    const err = (await handleSetSecret({ ...base, key: 'DB_PASSWORD', registry: await makeRegistry(root) }).catch((e) => e)) as Error;
    expect(err.message).toMatch(/api-main/);
    expect(err.message).toMatch(/worker-main/);
    await expect(handleSetSecret({ ...base, key: 'DB_PASSWORD', component: 'worker-main', registry: await makeRegistry(root) })).resolves.toMatchObject({ provider: 'os-keychain' });
  });

  it('uses the cloud backend for a cloud env and shows its hint without touching the keychain (AC-5.7)', async () => {
    const root = await project();
    const adapter = createMemoryAdapter();
    const registry = await makeRegistry(root, adapter);
    registry.register({
      id: 'aws-secrets-manager',
      priority: 100,
      supportsEnv: (e) => e === 'beta',
      resolve: async () => undefined,
      store: async () => {
        throw new Error('AWS credentials missing. Run `aws sso login`.');
      },
    });
    const err = (await handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', env: 'beta', stdin: true, readStdin: async () => CANARY, registry, isCi: false, isTty: false, log: jest.fn(), warn: jest.fn() }).catch((e) => e)) as Error;
    expect(err.message).toMatch(/aws sso login/);
    expect(adapter.dump().size).toBe(0);
  });

  describe('verify after storing (AC-5.4, P5)', () => {
    const run = async (value: string, opts: Record<string, unknown> = {}, answers: string[] = ['y', 'y']) => {
      const root = await project();
      const log = jest.fn();
      const prompt = scriptedPrompt(answers);
      const result = await handleSetSecret({
        projectRoot: root,
        key: 'API_TOKEN',
        readHidden: async () => value,
        prompt,
        isTty: true,
        isCi: false,
        log,
        warn: jest.fn(),
        registry: await makeRegistry(root),
        ...opts,
      });
      return { result, log: log.mock.calls.flat().join('\n'), prompt };
    };

    it('offers verify, asks for trust, runs the script with the entered value and shows the result', async () => {
      const { result, log, prompt } = await run('good-token');
      expect(result.verify).toBe('offered');
      expect(log).toContain('token ok');
      expect(prompt.asked.join('\n')).toMatch(/verify/i);
    });

    it('reports a failing verify but keeps the stored value', async () => {
      const { log } = await run('bad-token', {}, ['y', 'y', 'c']);
      expect(log).toContain('token rejected');
    });

    it('--no-verify never prompts or runs', async () => {
      const { log, prompt } = await run('good-token', { noVerify: true });
      expect(prompt.asked).toHaveLength(0);
      expect(log).not.toContain('token ok');
    });

    it('skips verify when non-interactive and says how to run it later', async () => {
      const { log, result } = await run('good-token', { nonInteractive: true });
      expect(result.verify).toBe('not-offered');
      expect(log).toMatch(/config doctor/);
    });

    it('does not offer verify for a secret without one', async () => {
      const root = await project();
      const prompt = scriptedPrompt([]);
      await handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', readHidden: async () => CANARY, prompt, isTty: true, isCi: false, registry: await makeRegistry(root), log: jest.fn(), warn: jest.fn() });
      expect(prompt.asked).toHaveLength(0);
    });
  });
});

describe('get-secret (AC-5.5)', () => {
  it('reports set / not set and the holder without ever returning the value', async () => {
    const root = await project();
    const registry = await makeRegistry(root);
    await handleSetSecret({ projectRoot: root, key: 'DB_PASSWORD', stdin: true, readStdin: async () => CANARY, registry, isCi: false, isTty: false, log: jest.fn(), warn: jest.fn() });
    const single = await handleGetSecret({ projectRoot: root, key: 'DB_PASSWORD', registry });
    expect(single.results).toEqual([{ name: 'DB_PASSWORD', scope: 'api-main', set: true, provider: 'os-keychain' }]);
    const all = await handleGetSecret({ projectRoot: root, registry });
    expect(all.results.map((r) => [r.name, r.set])).toEqual(expect.arrayContaining([['DB_PASSWORD', true], ['API_TOKEN', false]]));
    expect(all.allSet).toBe(false);
    expect(JSON.stringify([single, all])).not.toContain(CANARY);
  });

  it('shows which provider holds a legacy plaintext value', async () => {
    const root = await project();
    const registry = await makeRegistry(root);
    const files = fakeFileProvider();
    registry.register(files.provider);
    files.data.set('development:DB_PASSWORD', 'x');
    expect((await handleGetSecret({ projectRoot: root, key: 'DB_PASSWORD', registry })).results[0].provider).toBe('fake-files');
  });

  it('errors for an unknown key', async () => {
    const root = await project();
    await expect(handleGetSecret({ projectRoot: root, key: 'NOPE', registry: await makeRegistry(root) })).rejects.toThrow(/No declared secret/);
  });
});

