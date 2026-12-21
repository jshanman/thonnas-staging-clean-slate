import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { CommerceApiClient } from '../../services/commerce-api.client';
import { GuestStatus } from '../../services/commerce-models';
import { EcommerceSession } from '../../services/ecommerce-session';
import { StripeCheckout } from '../../services/stripe-checkout';

/**
 * @usecase Entitlement@1.0.0 [7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e]
 * Show confirmationSecret; do not claim granted without a signed-in Bearer + permissionIds.
 */
@Component({
  selector: 'tm-ecommerce-confirmation',
  standalone: true,
  imports: [CommonModule, RouterLink, ModuleListLinkComponent],
  templateUrl: './confirmation.component.html',
  styleUrl: './ecommerce-demo.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ConfirmationComponent {
  private readonly api = inject(CommerceApiClient);
  private readonly session = inject(EcommerceSession);
  private readonly stripe = inject(StripeCheckout);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly statusBody = signal<GuestStatus | null>(null);
  readonly permissionIds = signal<string[]>([]);
  readonly email = signal('');
  readonly confirmationSecret = signal('');
  readonly declined = signal(false);

  readonly entitlementCopy = computed(() => {
    const ids = this.permissionIds();
    if (!this.session.bearer()) {
      return 'Entitlements not granted. Sign in to load permissionIds. Guest checkout is not an unlock.';
    }
    if (ids.length === 0) {
      return 'No entitlements granted (empty permissionIds). HTTP 200 isolation is OK.';
    }
    return `Entitlements granted: ${ids.join(', ')}`;
  });

  constructor() {
    const params = this.route.snapshot.queryParamMap;
    const persisted = this.stripe.readPersisted();
    this.email.set(params.get('email') || persisted?.email || this.session.email());
    this.confirmationSecret.set(
      params.get('confirmationSecret') || persisted?.confirmationSecret || ''
    );
    this.declined.set(params.get('declined') === '1' || persisted?.declined === true);
    void this.refresh();
  }

  orderSummary(body: GuestStatus): string {
    if (!body.orders.length) {
      return '(none)';
    }
    return body.orders.map((row) => row.status || row.id || 'order').join(', ');
  }

  subscriptionSummary(body: GuestStatus): string {
    if (!body.subscriptions.length) {
      return '(none)';
    }
    return body.subscriptions.map((row) => row.status || row.id || 'subscription').join(', ');
  }

  async refresh(): Promise<void> {
    const email = this.email().trim();
    const secret = this.confirmationSecret();
    if (!secret) {
      this.error.set('Missing confirmation secret.');
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const body = await firstValueFrom(this.api.getStatus(email, secret));
      this.statusBody.set(body);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not load status');
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * @action getEntitlements
   */
  async loadEntitlements(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.session.bearer()) {
      this.permissionIds.set([]);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const ents = await firstValueFrom(this.api.getEntitlements());
      this.permissionIds.set(ents.permissionIds);
    } catch (err) {
      this.permissionIds.set([]);
      this.error.set(err instanceof Error ? err.message : 'Could not load entitlements');
    } finally {
      this.loading.set(false);
    }
  }
}

