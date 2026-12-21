import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { CommerceApiClient } from '../../services/commerce-api.client';
import {
  CommerceProduct,
  ProductPage,
  WEB_CHANNEL,
  formatMinor
} from '../../services/commerce-models';
import { EcommerceSession } from '../../services/ecommerce-session';

// @intent Show catalog list/search states with aria-live status.
@Component({
  selector: 'tm-ecommerce-product-list',
  standalone: true,
  imports: [CommonModule, RouterLink, ModuleListLinkComponent],
  templateUrl: './product-list.component.html',
  styleUrl: './ecommerce-demo.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProductListComponent {
  private readonly api = inject(CommerceApiClient);
  private readonly session = inject(EcommerceSession);

  readonly channel = computed(() => this.session.channel() || WEB_CHANNEL);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly page = signal<ProductPage | null>(null);
  readonly pageNumber = signal(1);
  readonly query = signal('');

  readonly items = computed<CommerceProduct[]>(() => this.page()?.items ?? []);
  readonly empty = computed(() => !this.loading() && !this.error() && this.items().length === 0);
  readonly isSearch = computed(() => this.query().trim().length > 0);
  readonly hasNext = computed(() => {
    const current = this.page();
    if (!current) {
      return false;
    }
    return this.pageNumber() * current.limit < current.total;
  });

  readonly formatMinor = formatMinor;

  constructor() {
    void this.load();
  }

  onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  search(event: Event): void {
    event.preventDefault();
    this.pageNumber.set(1);
    void this.load();
  }

  clearSearch(): void {
    this.query.set('');
    this.pageNumber.set(1);
    void this.load();
  }

  prevPage(): void {
    if (this.pageNumber() <= 1) {
      return;
    }
    this.pageNumber.update((n) => n - 1);
    void this.load();
  }

  nextPage(): void {
    if (!this.hasNext()) {
      return;
    }
    this.pageNumber.update((n) => n + 1);
    void this.load();
  }

  async load(): Promise<void> {
    if (this.channel() !== WEB_CHANNEL) {
      this.error.set('Channel web is required before listing products.');
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const q = this.query().trim();
      const result = await firstValueFrom(
        this.api.listProducts({
          channel: WEB_CHANNEL,
          query: q || undefined,
          page: this.pageNumber()
        })
      );
      this.page.set(result);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not load catalog');
    } finally {
      this.loading.set(false);
    }
  }
}

