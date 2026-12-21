import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { CartStore } from '../../services/cart.store';
import { CommerceApiException, formatMinor } from '../../services/commerce-models';
import { EcommerceSession } from '../../services/ecommerce-session';
import { StripeCheckout } from '../../services/stripe-checkout';

/**
 * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
 * Stripe fixture checkout. Never posts PAN/CVC.
 */
@Component({
  selector: 'tm-ecommerce-checkout',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, ModuleListLinkComponent],
  templateUrl: './checkout.component.html',
  styleUrl: './ecommerce-demo.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CheckoutComponent {
  private readonly fb = inject(FormBuilder);
  private readonly stripe = inject(StripeCheckout);
  private readonly session = inject(EcommerceSession);
  private readonly router = inject(Router);
  readonly cart = inject(CartStore);
  readonly formatMinor = formatMinor;

  readonly loading = signal(false);
  readonly status = signal('');
  readonly isError = signal(false);

  readonly form = this.fb.nonNullable.group({
    email: [this.session.email(), [Validators.required, Validators.email]]
  });

  constructor() {
    void this.cart.ensureCart();
  }

  /**
   * @action checkoutOneTime
   * @action checkoutSubscription
   * @action applyWebhook
   */
  async pay(event: Event, success: boolean): Promise<void> {
    event.preventDefault();
    this.form.markAllAsTouched();
    if (this.form.invalid) {
      this.status.set('Enter a valid email before payment.');
      this.isError.set(true);
      return;
    }
    const current = this.cart.cart();
    if (!current || current.lines.length === 0) {
      this.status.set('Cart is empty.');
      this.isError.set(true);
      return;
    }
    const email = this.form.controls.email.value.trim();
    this.session.setEmail(email);
    this.loading.set(true);
    this.status.set('');
    this.isError.set(false);
    try {
      const result = await this.stripe.completeFixture({
        cartId: current.id,
        email,
        paymentKind: current.paymentKind || 'one_time',
        success
      });
      await this.router.navigate(['/tm-ecommerce/confirmation'], {
        queryParams: {
          email: result.email,
          confirmationSecret: result.confirmationSecret,
          declined: result.declined ? '1' : '0'
        }
      });
    } catch (err) {
      this.isError.set(true);
      if (err instanceof CommerceApiException && err.status === 400) {
        this.status.set(err.message || 'Invalid email.');
      } else if (err instanceof CommerceApiException && err.isConflict) {
        this.status.set('This cart was already checked out. Start a new cart.');
      } else if (err instanceof CommerceApiException && err.isOffline) {
        this.status.set('Network error. Retry checkout.');
      } else {
        this.status.set(err instanceof Error ? err.message : 'Checkout failed');
      }
    } finally {
      this.loading.set(false);
    }
  }
}

