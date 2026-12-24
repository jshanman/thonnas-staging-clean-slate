import { Injectable, inject } from '@angular/core';

import { ConfigService } from '../../../common/services';

type EcommerceEnv = {
  ecommerce?: {
    apiBaseUrl?: string;
    host?: string;
    port?: number;
    channel?: string;
  };
};

// @intent Read Medusa browser origin from thonnas-config, never Nest apiBaseUrl.
@Injectable({ providedIn: 'root' })
export class EcommerceConfig {
  private readonly config = inject(ConfigService);

  apiBaseUrl(): string {
    const ecommerce = (this.config.config as EcommerceEnv).ecommerce;
    const fromUrl = ecommerce?.apiBaseUrl?.trim();
    if (fromUrl) {
      return fromUrl.replace(/\/$/, '');
    }
    const host = ecommerce?.host?.trim();
    if (host) {
      return `http://${host}:${ecommerce?.port ?? 9000}`;
    }
    return 'http://localhost:9000';
  }

  channel(): string {
    return (this.config.config as EcommerceEnv).ecommerce?.channel || 'web';
  }
}

