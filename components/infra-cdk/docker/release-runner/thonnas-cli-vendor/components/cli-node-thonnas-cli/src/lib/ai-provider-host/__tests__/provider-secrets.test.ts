import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  applyProviderSecretsToEnv,
  applyProviderSecretsForRuntime,
} from '../provider-secrets';
import { aiProviderSecretsPath } from '../init-persist';
import type { AiProviderManifest } from '../manifest-types';

const manifest: AiProviderManifest = {
  display_name: 'Cursor',
  default_model: 'auto',
  rules_format: 'cursor',
  runtime_entry: 'dist/runtime.js',
  inputs: [
    {
      name: 'api_key',
      secret: true,
      required: false,
      env_alias: 'CURSOR_API_KEY',
      prompt: 'Cursor API key',
    },
  ],
};

describe('provider-secrets', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-provider-secrets-'));
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('maps persisted secrets to env aliases without overwriting existing values', () => {
    const env: NodeJS.ProcessEnv = { CURSOR_API_KEY: 'existing' };
    applyProviderSecretsToEnv(
      'ai-provider-cursor',
      manifest,
      { 'ai-provider-cursor': { api_key: 'from-file' } },
      env,
    );
    expect(env.CURSOR_API_KEY).toBe('existing');
  });

  it('loads secrets from disk and applies env aliases', async () => {
    await fs.ensureDir(path.dirname(aiProviderSecretsPath(projectRoot)));
    await fs.writeJson(aiProviderSecretsPath(projectRoot), {
      'ai-provider-cursor': { api_key: 'disk-key' },
    });
    const env: NodeJS.ProcessEnv = {};
    await applyProviderSecretsForRuntime(projectRoot, 'ai-provider-cursor', manifest, env);
    expect(env.CURSOR_API_KEY).toBe('disk-key');
  });
});

