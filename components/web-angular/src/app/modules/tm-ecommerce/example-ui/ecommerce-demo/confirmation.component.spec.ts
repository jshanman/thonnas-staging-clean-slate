import { TestBed } from '@angular/core/testing';
import { convertToParamMap } from '@angular/router';
import { provideRouter } from '@angular/router';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';

import { CommerceApiClient } from '../../services/commerce-api.client';
import { EcommerceSession } from '../../services/ecommerce-session';
import { StripeCheckout } from '../../services/stripe-checkout';
import { ConfirmationComponent } from './confirmation.component';

describe('ConfirmationComponent', () => {
  let api: jasmine.SpyObj<CommerceApiClient>;

  async function setup(query: Record<string, string>) {
    api = jasmine.createSpyObj<CommerceApiClient>('CommerceApiClient', [
      'getStatus',
      'getEntitlements'
    ]);
    api.getStatus.and.returnValue(of({ orders: [{ status: 'paid' }], subscriptions: [] }));
    api.getEntitlements.and.returnValue(of({ userId: 'u', permissionIds: [] }));
    await TestBed.configureTestingModule({
      imports: [ConfirmationComponent],
      providers: [
        provideRouter([]),
        EcommerceSession,
        { provide: CommerceApiClient, useValue: api },
        {
          provide: StripeCheckout,
          useValue: { readPersisted: () => null }
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(query) } }
        }
      ]
    }).compileComponents();
    return TestBed.createComponent(ConfirmationComponent);
  }

  it('does not claim entitlements granted without a signed-in Bearer', async () => {
    const fixture = await setup({
      email: 'a@example.com',
      confirmationSecret: 'secret',
      declined: '0'
    });
    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text.toLowerCase()).toContain('sign in');
    expect(text.toLowerCase()).toContain('permissionids');
    expect(text).not.toContain('Entitlements granted:');
  });

  it('does not show granted entitlements after a failed fixture', async () => {
    const fixture = await setup({
      email: 'fail8@example.com',
      confirmationSecret: 'secret',
      declined: '1'
    });
    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Payment declined');
    expect(text).not.toContain('Entitlements granted:');
  });
});

