import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { CommerceApiClient } from '../../services/commerce-api.client';
import { CommerceApiException, ProductPage } from '../../services/commerce-models';
import { EcommerceSession } from '../../services/ecommerce-session';
import { ProductListComponent } from './product-list.component';

describe('ProductListComponent', () => {
  let api: jasmine.SpyObj<CommerceApiClient>;

  const emptyPage: ProductPage = { items: [], page: 1, limit: 20, total: 0 };

  beforeEach(async () => {
    api = jasmine.createSpyObj<CommerceApiClient>('CommerceApiClient', ['listProducts']);
    await TestBed.configureTestingModule({
      imports: [ProductListComponent],
      providers: [
        provideRouter([]),
        EcommerceSession,
        { provide: CommerceApiClient, useValue: api }
      ]
    }).compileComponents();
  });

  it('shows empty catalog copy without treating it as an error', async () => {
    api.listProducts.and.returnValue(of(emptyPage));
    const fixture = TestBed.createComponent(ProductListComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Catalog is empty');
    expect(text).not.toContain('Retry');
  });

  it('shows error and retries the list request', async () => {
    api.listProducts.and.returnValues(
      throwError(() => new CommerceApiException(500, 'boom')),
      of(emptyPage)
    );
    const fixture = TestBed.createComponent(ProductListComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('boom');
    const retry = el.querySelector('[data-testid="catalog-retry"]') as HTMLButtonElement;
    retry.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.listProducts).toHaveBeenCalledTimes(2);
  });
});

