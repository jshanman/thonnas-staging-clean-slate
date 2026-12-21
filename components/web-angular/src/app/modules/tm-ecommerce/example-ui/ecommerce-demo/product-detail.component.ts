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
import { CartPaymentKindConflict, CartStore } from '../../services/cart.store';
import { CommerceApiClient } from '../../services/commerce-api.client';
import {
  CommerceProductDetail,
  CommerceSku,
  WEB_CHANNEL,
  channelSkus,
  formatMinor
} from '../../services/commerce-models';
import { EcommerceSession } from '../../services/ecommerce-session';

// @intent Show product detail and keyboard-operable add-to-cart.
@Component({
  selector: 'tm-ecommerce-product-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, ModuleListLinkComponent],
  templateUrl: './product-detail.component.html',
  styleUrl: './ecommerce-demo.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProductDetailComponent {
  private readonly api = inject(CommerceApiClient);
  private readonly cart = inject(CartStore);
  private readonly session = inject(EcommerceSession);
  private readonly route = inject(ActivatedRoute);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly detail = signal<CommerceProductDetail | null>(null);
  readonly busy = signal(false);
  readonly addMessage = signal('');
  readonly formatMinor = formatMinor;
  readonly visibleSkus = computed(() => {
    const product = this.detail();
    return product ? channelSkus(product) : [];
  });

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id || this.session.channel() !== WEB_CHANNEL) {
      this.error.set('Product unavailable');
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const product = await firstValueFrom(this.api.getProduct(id, WEB_CHANNEL));
      this.detail.set(product);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Product unavailable');
    } finally {
      this.loading.set(false);
    }
  }

  async add(sku: CommerceSku): Promise<void> {
    this.busy.set(true);
    this.addMessage.set('');
    try {
      await this.cart.addSku({ sku: sku.sku, paymentKind: sku.paymentKind });
      this.addMessage.set(`Added ${sku.sku} to cart.`);
    } catch (err) {
      this.addMessage.set(
        err instanceof CartPaymentKindConflict
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not add to cart'
      );
    } finally {
      this.busy.set(false);
    }
  }
}

