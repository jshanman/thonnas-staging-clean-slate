import type { KeychainAdapter } from './types';
import { createMacosAdapter } from './adapter-macos';
import { createWindowsAdapter } from './adapter-windows';
import { createLinuxAdapter } from './adapter-linux';
import { createMemoryAdapter } from './adapter-memory';

// @intent Choose the keychain adapter: THONNAS_KEYCHAIN_ADAPTER = auto (default, by platform) | memory (per process) | none; jest never reaches a real keychain unless asked

let sharedMemory: ReturnType<typeof createMemoryAdapter> | undefined;

export function selectKeychainAdapter(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): KeychainAdapter | undefined {
  const requested = (env.THONNAS_KEYCHAIN_ADAPTER ?? '').trim().toLowerCase();
  if (requested === 'none') return undefined;
  if (requested === 'memory') {
    sharedMemory ??= createMemoryAdapter();
    return sharedMemory;
  }
  if (!requested && env.JEST_WORKER_ID) return undefined;
  switch (platform) {
    case 'darwin':
      return createMacosAdapter();
    case 'win32':
      return createWindowsAdapter();
    case 'linux':
      return createLinuxAdapter();
    default:
      return undefined;
  }
}

