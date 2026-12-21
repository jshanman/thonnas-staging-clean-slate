import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  loadProjectPreferences,
  resolveOperationAiPrefs,
} from '../operation-prefs';
import { resolveHostProvider, resolveProviderKey } from '../host-provider';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const MOCK_LIB = path.join(FIXTURES, 'mock-lib');
const MOCK_KEY = 'ai-provider-mock';

async function makeProject(prefs: Record<string, unknown> = {}): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-op-prefs-'));
  await fs.copy(MOCK_LIB, path.join(root, '.thonnas', 'libs', MOCK_KEY));
  await fs.ensureDir(path.join(root, 'project', 'preferences'));
  await fs.writeJson(path.join(root, 'project', 'preferences', 'thonnas-cli.json'), prefs);
  return root;
}

describe('operation-prefs + resolveProviderKey', () => {
  let root: string;

  afterEach(async () => {
    if (root) await fs.remove(root);
  });

  it('resolveOperationAiPrefs returns operation override', async () => {
    root = await makeProject({
      ai: { operations: { patch_merge: { provider_lib: MOCK_KEY, model: 'custom-model' } } },
    });
    const prefs = await loadProjectPreferences(root);
    expect(resolveOperationAiPrefs(prefs, 'patch_merge')).toEqual({
      provider_lib: MOCK_KEY,
      model: 'custom-model',
    });
  });

  it('resolveProviderKey prefers operation override over default_ai_provider_lib', async () => {
    root = await makeProject({
      default_ai_provider_lib: 'ai-provider-ollama',
      ai: { operations: { patch_merge: { provider_lib: MOCK_KEY } } },
    });
    const key = await resolveProviderKey(root, { operation: 'patch_merge' });
    expect(key).toBe(MOCK_KEY);
  });

  it('resolveProviderKey uses default_ai_provider_lib before sentinel', async () => {
    root = await makeProject({ default_ai_provider_lib: MOCK_KEY });
    await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
      provider: 'ai-provider-ollama',
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
    const key = await resolveProviderKey(root);
    expect(key).toBe(MOCK_KEY);
  });

  it('resolveProviderKey falls back to sentinel when prefs empty', async () => {
    root = await makeProject({});
    await fs.writeJson(path.join(root, '.thonnas', 'ai-ready.json'), {
      provider: MOCK_KEY,
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
    const key = await resolveProviderKey(root);
    expect(key).toBe(MOCK_KEY);
  });

  it('providerOverride beats prefs', async () => {
    root = await makeProject({
      ai: { operations: { patch_merge: { provider_lib: 'ai-provider-ollama' } } },
    });
    const key = await resolveProviderKey(root, {
      operation: 'patch_merge',
      providerOverride: MOCK_KEY,
    });
    expect(key).toBe(MOCK_KEY);
  });

  it('resolveHostProvider loads lib from operation prefs', async () => {
    root = await makeProject({
      ai: { operations: { patch_merge: { provider_lib: MOCK_KEY } } },
    });
    const resolved = await resolveHostProvider(root, { operation: 'patch_merge' });
    expect(resolved?.providerKey).toBe(MOCK_KEY);
  });
});

