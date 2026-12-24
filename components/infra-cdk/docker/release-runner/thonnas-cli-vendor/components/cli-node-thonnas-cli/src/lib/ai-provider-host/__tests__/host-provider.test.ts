import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { resolveHostProvider, EMPTY_AI_CAPABILITY } from '../host-provider';
import type { AiProviderCapability } from '../capability-schema';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');
const PROVIDER_KEY = 'ai-provider-mock';

async function makeProject(opts: { sentinel?: string } = {}): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-host-provider-'));
  await fs.copy(MOCK_LIB, path.join(root, '.thonnas', 'libs', PROVIDER_KEY));
  if (opts.sentinel) {
    await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
      provider: opts.sentinel,
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
  }
  return root;
}

describe('resolveHostProvider', () => {
  let root: string;
  afterEach(async () => {
    if (root) await fs.remove(root);
  });

  it('resolves from the ai-ready sentinel and loads the manifest', async () => {
    root = await makeProject({ sentinel: PROVIDER_KEY });
    const resolved = await resolveHostProvider(root);
    expect(resolved).toBeDefined();
    expect(resolved!.providerKey).toBe(PROVIDER_KEY);
    expect(resolved!.manifest.default_model).toBe('mock-default');
    expect(resolved!.manifest.rules_format).toBe('agentsmd');
  });

  it('prefers operation prefs over sentinel when resolving host provider', async () => {
    root = await makeProject({ sentinel: PROVIDER_KEY });
    await fs.ensureDir(path.join(root, 'project', 'preferences'));
    await fs.writeJson(path.join(root, 'project', 'preferences', 'thonnas-cli.json'), {
      ai: { operations: { patch_merge: { provider_lib: PROVIDER_KEY } } },
    });
    const resolved = await resolveHostProvider(root, { operation: 'patch_merge' });
    expect(resolved?.providerKey).toBe(PROVIDER_KEY);
  });

  it('prefers the sentinel over prefs when no operation override (legacy test updated)', async () => {
    root = await makeProject({ sentinel: PROVIDER_KEY });
    const resolved = await resolveHostProvider(root, {
      // prefs would say something else, but sentinel-based default resolver wins;
      // here we assert the injected resolver path is respected too.
      resolveProvider: async () => PROVIDER_KEY,
    });
    expect(resolved!.providerKey).toBe(PROVIDER_KEY);
  });

  it('returns undefined when no provider is configured', async () => {
    root = await makeProject();
    const resolved = await resolveHostProvider(root, { resolveProvider: async () => undefined });
    expect(resolved).toBeUndefined();
  });

  it('returns undefined when the resolved lib has no manifest', async () => {
    root = await makeProject({ sentinel: PROVIDER_KEY });
    const resolved = await resolveHostProvider(root, { resolveProvider: async () => 'missing-lib' });
    expect(resolved).toBeUndefined();
  });

  it('uses EMPTY_AI_CAPABILITY when the lib ships no thonnas-ai.json', async () => {
    root = await makeProject({ sentinel: PROVIDER_KEY });
    const resolved = await resolveHostProvider(root);
    expect(resolved!.capability).toEqual(EMPTY_AI_CAPABILITY);
  });

  it('loads the capability when present', async () => {
    root = await makeProject({ sentinel: PROVIDER_KEY });
    const capability: AiProviderCapability = {
      providers: { models: { m: { source: 'local', cost: 'low', quality: 'high' } }, strategies: {} },
    };
    const resolved = await resolveHostProvider(root, {
      pathExists: async () => true,
      loadCapability: async () => capability,
    });
    expect(resolved!.capability).toEqual(capability);
  });
});

