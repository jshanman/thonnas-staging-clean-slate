import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { CommerceApiClient } from './commerce-api.client';
import { CheckoutStart } from './commerce-models';

export type StripeFixtureResult = CheckoutStart & {
  declined: boolean;
  paymentKind: string;
  email: string;
};

const CONFIRMATION_STORAGE_KEY = 'tm_ecommerce_confirmation';

/**
 * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
 * Local Stripe fixture: checkout then POST /hooks/stripe. Never posts PAN/CVC.
 */
@Injectable({ providedIn: 'root' })
export class StripeCheckout {
  private readonly api = inject(CommerceApiClient);

  /**
   * @action checkoutOneTime
   */
  checkoutOneTime(cartId: string, email: string) {
    return this.api.checkoutOneTime(cartId, email);
  }

  /**
   * @action checkoutSubscription
   */
  checkoutSubscription(cartId: string, email: string) {
    return this.api.checkoutSubscription(cartId, email);
  }

  /**
   * @action applyWebhook
   */
  applyWebhook(type: string, confirmationSecret: string) {
    return this.api.applyStripeHook(type, confirmationSecret);
  }

  fixtureEvent(paymentKind: string, success: boolean): string {
    const subscription = paymentKind === 'subscription';
    if (success) {
      return subscription ? 'invoice.paid' : 'payment_intent.succeeded';
    }
    return subscription ? 'invoice.payment_failed' : 'payment_intent.payment_failed';
  }

  persist(result: StripeFixtureResult): void {
    try {
      sessionStorage.setItem(CONFIRMATION_STORAGE_KEY, JSON.stringify(result));
    } catch {
      /* private mode */
    }
  }

  readPersisted(): StripeFixtureResult | null {
    try {
      const raw = sessionStorage.getItem(CONFIRMATION_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as StripeFixtureResult) : null;
    } catch {
      return null;
    }
  }

  async completeFixture(input: {
    cartId: string;
    email: string;
    paymentKind: string;
    success: boolean;
  }): Promise<StripeFixtureResult> {
    const started =
      input.paymentKind === 'subscription'
        ? await firstValueFrom(this.checkoutSubscription(input.cartId, input.email))
        : await firstValueFrom(this.checkoutOneTime(input.cartId, input.email));
    const type = this.fixtureEvent(input.paymentKind, input.success);
    await firstValueFrom(this.applyWebhook(type, started.confirmationSecret));
    const result: StripeFixtureResult = {
      ...started,
      declined: !input.success,
      paymentKind: input.paymentKind,
      email: input.email
    };
    this.persist(result);
    return result;
  }
}

