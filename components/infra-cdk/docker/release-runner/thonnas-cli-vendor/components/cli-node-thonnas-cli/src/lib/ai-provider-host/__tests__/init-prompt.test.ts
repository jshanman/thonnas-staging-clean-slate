import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  promptSelectableAiProvider,
  readAiProviderLibFromInput,
  type PromptSelectableAiProviderDeps,
} from '../init-prompt';
import { getSelectableAiProviders } from '../selectable-providers';

describe('init-prompt', () => {
  describe('promptSelectableAiProvider', () => {
    it('returns the selected provider key', async () => {
      const key = await promptSelectableAiProvider({
        prompt: jest
          .fn()
          .mockResolvedValue({ key: 'ai-provider-ollama' }) as unknown as PromptSelectableAiProviderDeps['prompt'],
      });
      expect(key).toBe('ai-provider-ollama');
    });

    it('throws when selection is empty', async () => {
      await expect(
        promptSelectableAiProvider({
          prompt: jest
            .fn()
            .mockResolvedValue({ key: '' }) as unknown as PromptSelectableAiProviderDeps['prompt'],
        }),
      ).rejects.toThrow(/required/i);
    });
  });

  describe('readAiProviderLibFromInput', () => {
    let tmp: string;

    beforeEach(async () => {
      tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-init-input-'));
    });

    afterEach(async () => {
      await fs.remove(tmp);
    });

    it('reads ai_provider_lib from top-level input JSON', async () => {
      const file = path.join(tmp, 'input.json');
      await fs.writeJson(file, { ai_provider_lib: 'ai-provider-cursor' });
      await expect(readAiProviderLibFromInput(file)).resolves.toBe('ai-provider-cursor');
    });

    it('returns undefined when key is absent', async () => {
      const file = path.join(tmp, 'input.json');
      await fs.writeJson(file, { other: 'x' });
      await expect(readAiProviderLibFromInput(file)).resolves.toBeUndefined();
    });
  });

  it('getSelectableAiProviders lists known keys', () => {
    const keys = getSelectableAiProviders().map((p) => p.key);
    expect(keys).toContain('ai-provider-ollama');
  });
});

