// @intent Keychain adapter contract and error model shared by the macOS, Windows, Linux and memory adapters (FEAT-018 phase 3)

export type KeychainErrorKind = 'unavailable' | 'locked' | 'denied' | 'timeout' | 'failed';

// @intent Errors carry a kind and operator remediation, never a value; locked/denied/timeout degrade the provider for the run
export class KeychainError extends Error {
  readonly kind: KeychainErrorKind;
  readonly hint: string;
  /** True when the registry must stop trusting this provider for the rest of the run (a read that failed is not "missing"). Every kind except 'unavailable'. */
  readonly degradesProvider: boolean;

  constructor(kind: KeychainErrorKind, message: string, hint?: string) {
    super(message);
    this.name = 'KeychainError';
    this.kind = kind;
    this.hint = hint ?? message;
    // @intent Review fix: a read that failed for ANY reason other than 'unavailable' is not "missing" (otherwise a generated value could overwrite the real secret)
    this.degradesProvider = kind !== 'unavailable';
  }
}

export interface KeychainAvailability {
  available: boolean;
  /** Operator-facing reason and remediation when unavailable. */
  reason?: string;
}

export interface KeychainAdapter {
  id: string;
  isAvailable(): Promise<KeychainAvailability>;
  /** Returns the stored (already encoded) value, or undefined when the entry does not exist. */
  get(service: string, account: string): Promise<string | undefined>;
  set(service: string, account: string, encoded: string): Promise<void>;
  /** Idempotent: a missing entry is success. */
  delete(service: string, account: string): Promise<void>;
  /** Optional one-call read of every account under a service (one process spawn for the whole resolve). */
  getAll?(service: string): Promise<Map<string, string>>;
}

