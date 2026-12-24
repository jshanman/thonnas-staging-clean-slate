import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { CartPaymentKindConflict, CART_ID_STORAGE_KEY, CartStore } from './cart.store';
import { CommerceApiClient } from './commerce-api.client';
import { CommerceApiException, CommerceCart } from './commerce-models';
import { EcommerceSession } from './ecommerce-session';

describe('CartStore', () => {
  let api: jasmine.SpyObj<CommerceApiClient>;
  let store: CartStore;

  const empty = (id: string): CommerceCart => ({
    id,
    channel: 'web',
    paymentKind: null,
    lines: [],
    totalMinor: 0,
    currency: 'usd'
  });

  beforeEach(() => {
    sessionStorage.clear();
    api = jasmine.createSpyObj<CommerceApiClient>('CommerceApiClient', [
      'createCart',
      'getCart',
      'addLine',
      'removeLine'
    ]);
    TestBed.configureTestingModule({
      providers: [
        CartStore,
        EcommerceSession,
        { provide: CommerceApiClient, useValue: api }
      ]
    });
    store = TestBed.inject(CartStore);
  });

  it('persists cart id in sessionStorage', async () => {
    api.createCart.and.returnValue(of(empty('cart-1')));
    await store.ensureCart('web');
    expect(sessionStorage.getItem(CART_ID_STORAGE_KEY)).toBe('cart-1');
  });

  it('rejects a second payment kind', async () => {
    api.createCart.and.returnValue(
      of({
        id: 'cart-1',
        channel: 'web',
        paymentKind: 'one_time',
        lines: [{ id: 'l1', sku: 'TM-STARTER', quantity: 1, unitPriceMinor: 999 }],
        totalMinor: 999,
        currency: 'usd'
      })
    );
    await store.ensureCart('web');
    await expectAsync(
      store.addSku({ sku: 'TM-PRO-MONTH', paymentKind: 'subscription' })
    ).toBeRejectedWithError(CartPaymentKindConflict);
  });

  it('surfaces server 409 as a payment-kind conflict', async () => {
    api.createCart.and.returnValue(of(empty('cart-1')));
    api.addLine.and.returnValue(throwError(() => new CommerceApiException(409, 'mixed')));
    await store.ensureCart('web');
    await expectAsync(
      store.addSku({ sku: 'TM-STARTER', paymentKind: 'one_time' })
    ).toBeRejectedWithError(CartPaymentKindConflict);
  });
});

