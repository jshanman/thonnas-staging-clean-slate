/**
 * Unit tests for thonnas-ai.json providers.models enforcement when loading AI providers.
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  assertCliModelAllowedForComponent,
  getThonnasAiModelAllowlist,
} from '../thonnas-ai-cli-model';

describe('thonnas-ai-cli-model', () => {
  describe('getThonnasAiModelAllowlist', () => {
    it('returns undefined when providers.models missing or empty', () => {
      expect(getThonnasAiModelAllowlist({})).toBeUndefined();
      expect(getThonnasAiModelAllowlist({ providers: {} })).toBeUndefined();
      expect(getThonnasAiModelAllowlist({ providers: { models: {} } })).toBeUndefined();
    });

    it('returns keys from providers.models', () => {
      expect(
        getThonnasAiModelAllowlist({
          providers: {
            models: {
              a: { cost: 'free', quality: 'low', source: 'local' },
              b: { cost: 'low', quality: 'med', source: 'cloud' },
            },
          },
        }),
      ).toEqual(['a', 'b']);
    });
  });

  describe('assertCliModelAllowedForComponent', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cli-ai-'));
    });
    afterEach(async () => {
      await fs.remove(dir).catch(() => undefined);
    });

    it('no-op when thonnas-ai.json absent', async () => {
      await expect(assertCliModelAllowedForComponent(dir, 'anything')).resolves.toBeUndefined();
    });

    it('allows model when listed under providers.models', async () => {
      await fs.writeJson(path.join(dir, 'thonnas-ai.json'), {
        providers: {
          models: {
            'codellama:7b': { cost: 'free', quality: 'med', source: 'local' },
            auto: { cost: 'free', quality: 'low', source: 'local' },
          },
        },
      });
      await expect(assertCliModelAllowedForComponent(dir, 'codellama:7b')).resolves.toBeUndefined();
    });

    it('rejects model not in allowlist', async () => {
      await fs.writeJson(path.join(dir, 'thonnas-ai.json'), {
        providers: {
          models: {
            'codellama:7b': { cost: 'free', quality: 'med', source: 'local' },
          },
        },
      });
      await expect(assertCliModelAllowedForComponent(dir, 'mistral:7b')).rejects.toThrow(
        /not listed under providers\.models/,
      );
    });

    it('rejects invalid thonnas-ai.json schema', async () => {
      await fs.writeJson(path.join(dir, 'thonnas-ai.json'), {
        providers: {
          models: {
            ok: { cost: 'free', quality: 'low', source: 'local' },
          },
        },
        badTop: true,
      });
      await expect(assertCliModelAllowedForComponent(dir, 'ok')).rejects.toThrow(
        /failed schema validation/,
      );
    });
  });
});

