import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { CartStore } from '../../services/cart.store';
import { CommerceCart } from '../../services/commerce-models';
import { EcommerceSession } from '../../services/ecommerce-session';
import { StripeCheckout } from '../../services/stripe-checkout';
import { CheckoutComponent } from './checkout.component';

describe('CheckoutComponent', () => {
  let stripe: jasmine.SpyObj<StripeCheckout>;
  let cart: { cart: () => CommerceCart; ensureCart: jasmine.Spy; loading: () => boolean; error: () => string | null };

  const filled: CommerceCart = {
    id: 'cart-1',
    channel: 'web',
    paymentKind: 'one_time',
    lines: [{ id: 'l1', sku: 'TM-STARTER', quantity: 1, unitPriceMinor: 999 }],
    totalMinor: 999,
    currency: 'usd'
  };

  beforeEach(async () => {
    stripe = jasmine.createSpyObj<StripeCheckout>('StripeCheckout', ['completeFixture']);
    cart = {
      cart: () => filled,
      ensureCart: jasmine.createSpy('ensureCart').and.resolveTo(filled),
      loading: () => false,
      error: () => null
    };
    await TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [
        provideRouter([]),
        EcommerceSession,
        { provide: StripeCheckout, useValue: stripe },
        { provide: CartStore, useValue: cart }
      ]
    }).compileComponents();
  });

  it('does not call hooks when email is invalid', async () => {
    const fixture = TestBed.createComponent(CheckoutComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.form.controls.email.setValue('not-an-email');
    await component.pay(new Event('submit'), true);
    expect(stripe.completeFixture).not.toHaveBeenCalled();
    expect(component.status()).toContain('valid email');
  });

  it('uses keyboard buttons and does not include card fields', () => {
    const fixture = TestBed.createComponent(CheckoutComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('button').length).toBeGreaterThan(0);
    expect(el.querySelector('input[autocomplete="cc-number"]')).toBeNull();
    expect(el.querySelector('input[name="cvc"]')).toBeNull();
    expect(el.querySelector('input[type="email"]')).toBeTruthy();
  });
});

