import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SecretProviderRegistry, type SecretProvider } from '../../resolution/secret-provider-registry';
import { createMemoryAdapter } from '../../resolution/keychain/adapter-memory';
import type { KeychainAdapter } from '../../resolution/keychain/types';

// @intent Shared fixture for the secret command specs: a project with two user-provided secrets (one with a verify script), an in-memory keychain and a fake plaintext file provider

export const CANARY = 'canary-cmd-secret-Q7';

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

export async function createSecretProject(extra?: { second?: boolean }): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'secret-cmds-'));
  await writeJson(path.join(root, 'thonnas-package.json'), { name: '@thonnas/test-project', version: '0.0.1', thonnas: { package_type: 'project' } });
  const dir = path.join(root, 'components', 'api-main');
  await writeJson(path.join(dir, 'thonnas-package.json'), {
    name: '@thonnas/api-main',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'api-main', component_type: 'api' },
  });
  await writeJson(path.join(dir, 'thonnas-config.json'), { imports: [], exports: [] });
  await writeJson(path.join(dir, 'thonnas-secrets.json'), {
    imports: [],
    exports: [
      { name: 'DB_PASSWORD', sourceType: 'user-provided', required: true },
      { name: 'API_TOKEN', sourceType: 'user-provided', required: true, verify: 'scripts/verify-token.js' },
    ],
    internal: [{ name: 'SESSION_SECRET', sourceType: 'generated', generator: { type: 'randomString', length: 16 } }],
  });
  await fs.mkdir(path.join(dir, 'scripts'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'scripts', 'verify-token.js'),
    "if (process.env.API_TOKEN === 'good-token') { console.log('token ok'); process.exit(0); } console.log('token rejected'); process.exit(1);\n",
  );
  if (extra?.second) {
    const other = path.join(root, 'components', 'worker-main');
    await writeJson(path.join(other, 'thonnas-package.json'), {
      name: '@thonnas/worker-main',
      version: '0.0.1',
      thonnas: { package_type: 'component', key: 'worker-main', component_type: 'api' },
    });
    await writeJson(path.join(other, 'thonnas-config.json'), { imports: [], exports: [] });
    await writeJson(path.join(other, 'thonnas-secrets.json'), {
      imports: [],
      exports: [{ name: 'DB_PASSWORD', sourceType: 'user-provided', required: true }],
    });
  }
  return root;
}

export function fakeFileProvider(over: Partial<SecretProvider> = {}) {
  const data = new Map<string, string>();
  const provider: SecretProvider = {
    id: 'fake-files',
    priority: 200,
    insecureAtRest: true,
    supportsEnv: (e) => e !== 'beta',
    resolve: async (r) => data.get(`${r.env}:${r.secretName}`),
    store: async (r) => {
      data.set(`${r.env}:${r.secretName}`, r.value);
    },
    delete: async (r) => {
      data.delete(`${r.env}:${r.secretName}`);
    },
    ...over,
  };
  return { provider, data };
}

export async function makeRegistry(
  root: string,
  adapter: KeychainAdapter = createMemoryAdapter(),
  warn: (m: string) => void = () => undefined,
  env: NodeJS.ProcessEnv = {},
) {
  return SecretProviderRegistry.create(root, { keychainAdapter: adapter, env, warn });
}

/** Sequential answers for a prompt, recording the question text. */
export function scriptedPrompt(answers: string[]) {
  const asked: string[] = [];
  const fn = (async (question: string) => {
    asked.push(question);
    return answers.shift() ?? 'y';
  }) as ((q: string) => Promise<string>) & { close?: () => void; asked: string[] };
  fn.asked = asked;
  return fn;
}

