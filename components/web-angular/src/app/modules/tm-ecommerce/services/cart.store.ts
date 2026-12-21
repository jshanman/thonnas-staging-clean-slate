import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { CommerceApiClient } from './commerce-api.client';
import {
  CommerceApiException,
  CommerceCart,
  WEB_CHANNEL
} from './commerce-models';
import { EcommerceSession } from './ecommerce-session';

export const CART_ID_STORAGE_KEY = 'tm_ecommerce_cart_id';

export class CartPaymentKindConflict extends Error {
  constructor(message = 'Cart cannot mix one-time and subscription lines') {
    super(message);
    this.name = 'CartPaymentKindConflict';
  }
}

// @intent Keep one guest cart id in sessionStorage; never mix payment kinds.
@Injectable({ providedIn: 'root' })
export class CartStore {
  private readonly api = inject(CommerceApiClient);
  private readonly session = inject(EcommerceSession);

  readonly cart = signal<CommerceCart | null>(null);
  readonly error = signal<string | null>(null);
  readonly loading = signal(false);

  persistedId(): string | null {
    try {
      return sessionStorage.getItem(CART_ID_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private writeId(id: string): void {
    try {
      sessionStorage.setItem(CART_ID_STORAGE_KEY, id);
    } catch {
      /* private mode */
    }
  }

  private clearId(): void {
    try {
      sessionStorage.removeItem(CART_ID_STORAGE_KEY);
    } catch {
      /* private mode */
    }
  }

  async ensureCart(channel: string = this.session.channel() || WEB_CHANNEL): Promise<CommerceCart> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const existingId = this.cart()?.id ?? this.persistedId();
      if (existingId) {
        try {
          const existing = await firstValueFrom(this.api.getCart(existingId));
          this.cart.set(existing);
          this.writeId(existing.id);
          return existing;
        } catch {
          this.clearId();
        }
      }
      const created = await firstValueFrom(this.api.createCart(channel));
      this.cart.set(created);
      this.writeId(created.id);
      return created;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not load cart');
      throw err;
    } finally {
      this.loading.set(false);
    }
  }

  async addSku(input: {
    sku: string;
    paymentKind: string;
    quantity?: number;
    channel?: string;
  }): Promise<CommerceCart> {
    const current = await this.ensureCart(input.channel);
    const existingKind = current.paymentKind;
    if (
      existingKind &&
      existingKind !== input.paymentKind &&
      current.lines.length > 0
    ) {
      const conflict = new CartPaymentKindConflict();
      this.error.set(conflict.message);
      throw conflict;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const next = await firstValueFrom(
        this.api.addLine(current.id, input.sku, input.quantity ?? 1)
      );
      this.cart.set(next);
      this.writeId(next.id);
      return next;
    } catch (err) {
      if (err instanceof CommerceApiException && err.isConflict) {
        const conflict = new CartPaymentKindConflict(err.message);
        this.error.set(conflict.message);
        throw conflict;
      }
      this.error.set(err instanceof Error ? err.message : 'Could not add to cart');
      throw err;
    } finally {
      this.loading.set(false);
    }
  }

  async removeLine(lineId: string): Promise<CommerceCart> {
    const current = this.cart();
    if (!current) {
      throw new Error('Cart is empty');
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const next = await firstValueFrom(this.api.removeLine(current.id, lineId));
      this.cart.set(next);
      this.writeId(next.id);
      return next;
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not remove line');
      throw err;
    } finally {
      this.loading.set(false);
    }
  }

  async changeQuantity(lineId: string, quantity: number): Promise<CommerceCart> {
    const current = this.cart();
    const line = current?.lines.find((row) => row.id === lineId);
    if (!current || !line) {
      throw new Error('Line not found');
    }
    if (quantity < 1) {
      return this.removeLine(lineId);
    }
    const kind = current.paymentKind || 'one_time';
    await this.removeLine(lineId);
    return this.addSku({ sku: line.sku, paymentKind: kind, quantity });
  }
}

