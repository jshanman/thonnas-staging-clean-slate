import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  ensureAiInitProjectDirs,
  resolveInitProviderKey,
  runAiProviderBootstrap,
} from '../init-command';
import * as initBootstrap from '../init-bootstrap';
import type { BootstrapAiProviderOptions } from '../init-bootstrap';
import { getLibsDir } from '../../thonnas-paths';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');

describe('init-command helpers', () => {
  describe('resolveInitProviderKey', () => {
    const originalIsTTY = process.stdin.isTTY;

    afterEach(() => {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    });

    it('prefers --ai-provider-lib over other sources', async () => {
      const key = await resolveInitProviderKey({
        aiProviderLib: 'ai-provider-cursor',
        yes: true,
        inputFile: '/tmp/unused.json',
      });
      expect(key).toBe('ai-provider-cursor');
    });

    it('reads ai_provider_lib from --input when --yes is set', async () => {
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-resolve-key-'));
      const inputFile = path.join(tmp, 'input.json');
      await fs.writeJson(inputFile, { ai_provider_lib: 'ai-provider-claude' });
      try {
        const key = await resolveInitProviderKey({ yes: true, inputFile });
        expect(key).toBe('ai-provider-claude');
      } finally {
        await fs.remove(tmp);
      }
    });

    it('returns undefined on a non-TTY without explicit provider', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      await expect(resolveInitProviderKey({})).resolves.toBeUndefined();
    });
  });

  describe('ensureAiInitProjectDirs', () => {
    let projectRoot: string;

    beforeEach(async () => {
      projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-init-dirs-'));
    });

    afterEach(async () => {
      await fs.remove(projectRoot);
    });

    it('creates .thonnas/libs and project/preferences on a bare project root', async () => {
      await ensureAiInitProjectDirs(projectRoot);
      expect(await fs.pathExists(path.join(projectRoot, '.thonnas'))).toBe(true);
      expect(await fs.pathExists(getLibsDir(projectRoot))).toBe(true);
      expect(await fs.pathExists(path.join(projectRoot, 'project', 'preferences'))).toBe(true);
    });
  });

  describe('runAiProviderBootstrap', () => {
    let projectRoot: string;
    let bootstrapSpy: jest.SpiedFunction<typeof initBootstrap.bootstrapAiProvider>;

    beforeEach(async () => {
      projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-run-bootstrap-'));
      await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
      bootstrapSpy = jest.spyOn(initBootstrap, 'bootstrapAiProvider').mockImplementation(
        async (opts: BootstrapAiProviderOptions) => ({
          provider: opts.selected.key,
          version: '0.2.0',
          libRoot: path.join(opts.projectRoot, '.thonnas', 'libs', opts.selected.key),
          model: 'test-model',
        }),
      );
    });

    afterEach(async () => {
      bootstrapSpy.mockRestore();
      await fs.remove(projectRoot);
    });

    it('delegates to bootstrapAiProvider for a selectable provider key', async () => {
      const result = await runAiProviderBootstrap({
        projectRoot,
        providerKey: 'ai-provider-ollama',
        quiet: true,
      });
      expect(result.provider).toBe('ai-provider-ollama');
      expect(bootstrapSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          projectRoot,
          selected: expect.objectContaining({ key: 'ai-provider-ollama' }),
        }),
      );
    });

    it('rejects unknown provider keys before bootstrap', async () => {
      await expect(
        runAiProviderBootstrap({ projectRoot, providerKey: 'ai-provider-unknown' }),
      ).rejects.toThrow(/Unknown AI provider lib/);
      expect(bootstrapSpy).not.toHaveBeenCalled();
    });
  });
});

