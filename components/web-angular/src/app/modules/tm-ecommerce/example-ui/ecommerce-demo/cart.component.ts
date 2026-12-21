import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import { CartStore } from '../../services/cart.store';
import { formatMinor } from '../../services/commerce-models';

// @intent Guest cart with one payment kind and keyboard quantity/remove.
@Component({
  selector: 'tm-ecommerce-cart',
  standalone: true,
  imports: [CommonModule, RouterLink, ModuleListLinkComponent],
  templateUrl: './cart.component.html',
  styleUrl: './ecommerce-demo.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CartComponent {
  readonly cart = inject(CartStore);
  readonly formatMinor = formatMinor;

  constructor() {
    void this.cart.ensureCart();
  }

  current() {
    return this.cart.cart();
  }

  reload(): void {
    void this.cart.ensureCart();
  }

  remove(lineId: string): void {
    void this.cart.removeLine(lineId);
  }

  inc(lineId: string): void {
    const line = this.current()?.lines.find((row) => row.id === lineId);
    if (!line) {
      return;
    }
    void this.cart.changeQuantity(lineId, line.quantity + 1);
  }

  dec(lineId: string): void {
    const line = this.current()?.lines.find((row) => row.id === lineId);
    if (!line) {
      return;
    }
    void this.cart.changeQuantity(lineId, line.quantity - 1);
  }

  onQty(lineId: string, event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    void this.cart.changeQuantity(lineId, Number.isFinite(value) ? value : 1);
  }
}

