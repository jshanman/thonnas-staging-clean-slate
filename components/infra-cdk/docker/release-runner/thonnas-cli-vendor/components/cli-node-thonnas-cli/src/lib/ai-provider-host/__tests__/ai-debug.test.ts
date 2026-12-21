import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { createHostAiDebugHooks, isAiDebugEnabled } from '../ai-debug';
import { Logger, LogLevel } from '../../logger';

describe('isAiDebugEnabled', () => {
  const prevLevel = Logger.getLevel();

  afterEach(() => {
    Logger.setLevel(prevLevel);
  });

  it('is true for opts.debug', () => {
    expect(isAiDebugEnabled({ debug: true }, {})).toBe(true);
  });

  it('is true for THONNAS_DEBUG=1', () => {
    expect(isAiDebugEnabled({}, { THONNAS_DEBUG: '1' })).toBe(true);
  });

  it('is true for THONNAS_AI_DEBUG=true', () => {
    expect(isAiDebugEnabled({}, { THONNAS_AI_DEBUG: 'true' })).toBe(true);
  });

  it('is true when Logger is at DEBUG', () => {
    Logger.setLevel(LogLevel.DEBUG);
    expect(isAiDebugEnabled({}, {})).toBe(true);
  });

  it('is false by default', () => {
    Logger.setLevel(LogLevel.INFO);
    expect(isAiDebugEnabled({}, {})).toBe(false);
  });
});

describe('createHostAiDebugHooks', () => {
  it('writes start + request files before any end', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-debug-'));
    try {
      const hooks = createHostAiDebugHooks({
        projectRoot,
        providerKey: 'mock',
      });
      await hooks.onStart!({
        model: 'm1',
        timeoutSecs: 30,
        projectRoot,
        meta: { useCase: 'patch_merge', filePath: 'src/a.ts' },
      });
      await hooks.onRequest!({
        model: 'm1',
        timeoutSecs: 30,
        projectRoot,
        system: 'SYS',
        user: 'USER',
        meta: { useCase: 'patch_merge', filePath: 'src/a.ts' },
      });
      const debugRoot = path.join(projectRoot, '.thonnas', 'tmp', 'ai-debug');
      const sessions = await fs.readdir(debugRoot);
      expect(sessions.length).toBe(1);
      const dir = path.join(debugRoot, sessions[0]);
      expect(await fs.readFile(path.join(dir, 'request.system.txt'), 'utf-8')).toBe('SYS');
      expect(await fs.readFile(path.join(dir, 'request.user.txt'), 'utf-8')).toBe('USER');
      expect(await fs.pathExists(path.join(dir, 'meta.txt'))).toBe(true);
    } finally {
      await fs.remove(projectRoot);
    }
  });
});

