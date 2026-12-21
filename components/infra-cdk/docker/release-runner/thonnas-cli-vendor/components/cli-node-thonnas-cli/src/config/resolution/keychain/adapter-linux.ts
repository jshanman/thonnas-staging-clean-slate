import { KeychainError, type KeychainAdapter } from './types';
import { runKeychainTool, type ToolRunner } from './run-tool';

// @intent Linux Secret Service through `secret-tool` (libsecret); the value goes in on stdin, never in argv (FEAT-018 phase 3)

const INSTALL_HINT =
  'No usable Linux keyring was found. Install libsecret-tools (`secret-tool`) and run inside a desktop or D-Bus session with an unlocked keyring (gnome-keyring or KWallet), or provide the secret through an environment variable. Thonnas never stores secrets in plaintext without telling you.';

export function createLinuxAdapter(run: ToolRunner = runKeychainTool, env: NodeJS.ProcessEnv = process.env): KeychainAdapter {
  const label = (service: string, account: string): string => `thonnas ${service} ${account}`;
  return {
    id: 'libsecret',
    async isAvailable() {
      if (!env.DBUS_SESSION_BUS_ADDRESS) {
        return { available: false, reason: INSTALL_HINT };
      }
      try {
        await run('secret-tool', ['--version'], { timeoutMs: 5000 });
        return { available: true };
      } catch (e) {
        if (e instanceof KeychainError && e.kind === 'unavailable') {
          return { available: false, reason: INSTALL_HINT };
        }
        return { available: true };
      }
    },
    async get(service, account) {
      const r = await run('secret-tool', ['lookup', 'service', service, 'account', account]);
      if (r.code === 0 && r.stdout.length > 0) return r.stdout.replace(/\r?\n$/, '');
      if (r.code === 0 || (r.code === 1 && r.stderr.trim() === '')) return undefined;
      throw new KeychainError('locked', 'The keyring could not be read.', `${INSTALL_HINT} (keyring locked or unreachable)`);
    },
    async set(service, account, encoded) {
      const r = await run('secret-tool', ['store', `--label=${label(service, account)}`, 'service', service, 'account', account], {
        input: encoded,
      });
      if (r.code === 0) return;
      throw new KeychainError('locked', 'The keyring refused the write.', `${INSTALL_HINT} (keyring locked or unreachable)`);
    },
    async delete(service, account) {
      const r = await run('secret-tool', ['clear', 'service', service, 'account', account]);
      if (r.code === 0 || r.code === 1) return;
      throw new KeychainError('locked', 'The keyring refused the delete.', `${INSTALL_HINT} (keyring locked or unreachable)`);
    },
    // @intent No getAll: `secret-tool search --all` silently skips locked items, which would make every secret look missing.
    // Per-key `lookup` unlocks the keyring and tells locked apart from not-found.
  };
}

