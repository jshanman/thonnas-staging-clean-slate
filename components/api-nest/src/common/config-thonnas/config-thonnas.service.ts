import { Inject, Injectable } from '@nestjs/common';
import type { IConfig } from 'config';
import { CONFIG_THONNAS_PACKAGE } from './config-thonnas.tokens';

/**
 * Thin wrapper around the `config` package so Nest providers can inject a single source of truth.
 * All callers should retrieve values via `configService.get('path.to.key')`.
 */
@Injectable()
export class ConfigThonnasService {
  /**
   * Expose the underlying config instance for rare cases where direct access is needed.
   */
  public readonly config: IConfig;

  constructor(@Inject(CONFIG_THONNAS_PACKAGE) configInstance: IConfig) {
    this.config = configInstance;
  }

  /**
   * Retrieve a configuration value using dot-notation (e.g. `database.uri`).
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

  /**
   * Determine whether a configuration key exists.
   */
  has(key: string): boolean {
    return this.config.has(key);
  }
}

