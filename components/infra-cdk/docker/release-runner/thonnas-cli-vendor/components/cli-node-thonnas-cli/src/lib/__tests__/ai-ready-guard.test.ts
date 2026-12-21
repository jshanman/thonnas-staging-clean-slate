import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase, PreflightOptions } from '../command-base';
import { AiNotReadyError } from '../errors';
import { writeAiReady } from '../ai-provider-host/ai-ready';
import type { GlobalOptions } from '../types';

// Minimal concrete command exposing the protected preflight for testing.
class TestCommand extends CommandBase {
  getCommandName(): string {
    return 'test-command';
  }
  getTransactionId(): string {
    return 'test-tx';
  }
  async execute(): Promise<void> {
    /* no-op */
  }
  async runPreflight(options: Partial<PreflightOptions>): Promise<void> {
    // Disable unrelated checks so only the AI-ready guard is exercised.
    await this.runPreflightChecks({
      requiresGitRepo: false,
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      ...options,
    });
  }
}

function makeCommand(options: GlobalOptions = {}): TestCommand {
  return new TestCommand(options);
}

describe('ai-ready preflight guard', () => {
  let tmpRoot: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-guard-'));
    process.chdir(tmpRoot);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.removeSync(tmpRoot);
  });

  it('blocks when requiresAiReady and no sentinel, naming `thonnas init`', async () => {
    const cmd = makeCommand();
    await expect(cmd.runPreflight({ requiresAiReady: true })).rejects.toBeInstanceOf(
      AiNotReadyError,
    );
    await expect(cmd.runPreflight({ requiresAiReady: true })).rejects.toThrow(
      /thonnas init/,
    );
  });

  it('passes when a valid sentinel is present', async () => {
    await writeAiReady(tmpRoot, {
      provider: 'ai-provider-ollama',
      version: '0.1.0',
      ready_at: new Date().toISOString(),
    });
    const cmd = makeCommand();
    await expect(cmd.runPreflight({ requiresAiReady: true })).resolves.toBeUndefined();
  });

  it('is bypassed by --force even without a sentinel', async () => {
    const cmd = makeCommand({ force: true });
    await expect(cmd.runPreflight({ requiresAiReady: true })).resolves.toBeUndefined();
  });

  it('is off by default (opt-in) — no sentinel still passes', async () => {
    const cmd = makeCommand();
    await expect(cmd.runPreflight({})).resolves.toBeUndefined();
  });
});

