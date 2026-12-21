import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { CommerceApiClient } from './commerce-api.client';
import { StripeCheckout } from './stripe-checkout';

describe('StripeCheckout', () => {
  let api: jasmine.SpyObj<CommerceApiClient>;
  let checkout: StripeCheckout;

  beforeEach(() => {
    api = jasmine.createSpyObj<CommerceApiClient>('CommerceApiClient', [
      'checkoutOneTime',
      'checkoutSubscription',
      'applyStripeHook'
    ]);
    api.checkoutOneTime.and.returnValue(
      of({ confirmationSecret: 'sec', clientSecret: 'cs', orderId: 'o1' })
    );
    api.checkoutSubscription.and.returnValue(
      of({ confirmationSecret: 'sec', clientSecret: 'cs', subscriptionId: 's1' })
    );
    api.applyStripeHook.and.returnValue(of(void 0));
    TestBed.configureTestingModule({
      providers: [StripeCheckout, { provide: CommerceApiClient, useValue: api }]
    });
    checkout = TestBed.inject(StripeCheckout);
  });

  it('posts payment_intent.succeeded for one-time success', async () => {
    await checkout.completeFixture({
      cartId: 'c1',
      email: 'ok@example.com',
      paymentKind: 'one_time',
      success: true
    });
    expect(api.applyStripeHook).toHaveBeenCalledWith('payment_intent.succeeded', 'sec');
  });

  it('posts payment_intent.payment_failed and marks declined', async () => {
    const result = await checkout.completeFixture({
      cartId: 'c1',
      email: 'fail@example.com',
      paymentKind: 'one_time',
      success: false
    });
    expect(api.applyStripeHook).toHaveBeenCalledWith('payment_intent.payment_failed', 'sec');
    expect(result.declined).toBeTrue();
  });

  it('posts invoice.paid for subscription success', async () => {
    await checkout.completeFixture({
      cartId: 'c1',
      email: 'sub@example.com',
      paymentKind: 'subscription',
      success: true
    });
    expect(api.checkoutSubscription).toHaveBeenCalled();
    expect(api.applyStripeHook).toHaveBeenCalledWith('invoice.paid', 'sec');
  });
});

