import { Injectable, signal } from '@angular/core';

import { WEB_CHANNEL } from './commerce-models';

// @intent Hold web channel, guest email, and optional shopper Bearer (identity-owned; not pasted).
@Injectable({ providedIn: 'root' })
export class EcommerceSession {
  readonly channel = signal<string>(WEB_CHANNEL);
  readonly email = signal('shopper@example.com');
  readonly jwt = signal('');

  bearer(): string | null {
    const token = this.jwt().trim();
    return token ? token : null;
  }

  setJwt(value: string): void {
    this.jwt.set(value.trim());
  }

  setEmail(value: string): void {
    this.email.set(value.trim());
  }
}

