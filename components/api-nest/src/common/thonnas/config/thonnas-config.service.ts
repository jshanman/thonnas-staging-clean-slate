import { Inject, Injectable } from '@nestjs/common';
import type { IConfig } from 'config';
import { THONNAS_CONFIG_PACKAGE } from './thonnas-config.tokens';

/**
 * Thonnas config contract: thin wrapper around the `config` package so Nest providers share one source of truth.
 * Read values with `get('path.to.key')` (aggregated `config/` + `.env.<env>` from `thonnas config resolve`).
 */
@Injectable()
export class ThonnasConfigService {
  /** Expose the underlying config instance when direct access is required. */
  public readonly config: IConfig;

  constructor(@Inject(THONNAS_CONFIG_PACKAGE) configInstance: IConfig) {
    this.config = configInstance;
  }

  /**
   * Retrieve a configuration value using dot notation (e.g. `database.dsn`, `runtime.port`).
   * Throws when the key is missing and no default is provided.
   */
  get<T = any>(key: string, defaultValue?: T): T {
    if (this.config.has(key)) {
      return this.config.get<T>(key);
    }
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new Error(`Configuration key '${key}' not found and no default value provided`);
  }

  /** Whether a configuration key exists. */
  has(key: string): boolean {
    return this.config.has(key);
  }
}

