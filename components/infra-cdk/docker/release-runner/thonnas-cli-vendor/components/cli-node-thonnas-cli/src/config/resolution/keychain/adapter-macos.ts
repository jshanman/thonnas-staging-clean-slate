import { KeychainError, type KeychainAdapter } from './types';
import { runKeychainTool, type ToolRunner } from './run-tool';

// @intent macOS Keychain through the `security` tool; the value goes in on stdin (`security -i`), never in argv (FEAT-018 phase 3)

const MAX_COMMAND_LINE = 4096;

function mapFailure(stderr: string, code: number | null): KeychainError {
  const text = stderr.toLowerCase();
  if (text.includes('user interaction is not allowed') || text.includes('user canceled') || text.includes('denied')) {
    return new KeychainError(
      text.includes('denied') || text.includes('canceled') ? 'denied' : 'locked',
      'The macOS keychain is locked or access was denied.',
      'The macOS login keychain is locked or access was denied. Unlock it (Keychain Access, or `security unlock-keychain`) and allow access when prompted, then run the command again.',
    );
  }
  return new KeychainError('failed', `The macOS \`security\` tool failed (exit ${code ?? 'unknown'}).`);
}

const isNotFound = (stderr: string, code: number | null): boolean =>
  code === 44 || stderr.toLowerCase().includes('could not be found');

export function createMacosAdapter(run: ToolRunner = runKeychainTool): KeychainAdapter {
  return {
    id: 'macos-keychain',
    async isAvailable() {
      try {
        const r = await run('security', ['help'], { timeoutMs: 5000 });
        void r;
        return { available: true };
      } catch (e) {
        if (e instanceof KeychainError && e.kind === 'unavailable') {
          return { available: false, reason: 'The macOS `security` tool was not found.' };
        }
        return { available: true };
      }
    },
    async get(service, account) {
      const r = await run('security', ['find-generic-password', '-s', service, '-a', account, '-w']);
      if (r.code === 0) return r.stdout.replace(/\r?\n$/, '');
      if (isNotFound(r.stderr, r.code)) return undefined;
      throw mapFailure(r.stderr, r.code);
    },
    async set(service, account, encoded) {
      const line = `add-generic-password -U -s "${service}" -a "${account}" -w "${encoded}"\n`;
      if (line.length > MAX_COMMAND_LINE) {
        throw new KeychainError('failed', 'The secret is too large for the macOS keychain adapter (4 KB command limit).');
      }
      const r = await run('security', ['-i'], { input: line });
      if (r.code === 0 && !/error|invalid|usage/i.test(r.stderr)) return;
      throw mapFailure(r.stderr, r.code);
    },
    async delete(service, account) {
      const r = await run('security', ['delete-generic-password', '-s', service, '-a', account]);
      if (r.code === 0 || isNotFound(r.stderr, r.code)) return;
      throw mapFailure(r.stderr, r.code);
    },
  };
}

