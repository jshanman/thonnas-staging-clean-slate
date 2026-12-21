import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map } from 'rxjs';

import {
  CheckoutStart,
  CommerceApiException,
  CommerceCart,
  CommerceEntitlement,
  CommerceProductDetail,
  GuestStatus,
  ProductPage,
  WEB_CHANNEL,
  asCart,
  asCheckoutStart,
  asEntitlement,
  asGuestStatus,
  asProductDetail,
  asProductPage
} from './commerce-models';
import { EcommerceConfig } from './ecommerce-config';

/**
 * Portable shopper HTTP client for `/store/ecommerce`.
 * Never sends a publishable key. Optional wrapped arrays are sent as `[]` (L-39).
 */
@Injectable({ providedIn: 'root' })
export class CommerceApiClient {
  private readonly http = inject(HttpClient);
  private readonly config = inject(EcommerceConfig);

  private base(): string {
    return this.config.apiBaseUrl();
  }

  private path(suffix: string): string {
    return `${this.base()}${suffix}`;
  }

  private jsonHeaders(): HttpHeaders {
    return new HttpHeaders({ 'Content-Type': 'application/json' });
  }

  private wrapError(err: unknown): never {
    if (err instanceof CommerceApiException) {
      throw err;
    }
    if (err instanceof HttpErrorResponse) {
      const body = err.error as { message?: string } | string | null;
      const message =
        typeof body === 'object' && body && typeof body.message === 'string'
          ? body.message
          : err.message || 'request failed';
      throw new CommerceApiException(err.status, message);
    }
    throw new CommerceApiException(null, err instanceof Error ? err.message : 'request failed');
  }

  listProducts(input: {
    channel: string;
    query?: string;
    page?: number;
    limit?: number;
  }): Observable<ProductPage> {
    let params = new HttpParams()
      .set('channel', input.channel)
      .set('page', String(input.page ?? 1))
      .set('limit', String(input.limit ?? 20));
    if (input.query) {
      params = params.set('q', input.query);
    }
    return this.http
      .get<Partial<ProductPage>>(this.path('/store/ecommerce/products'), {
        params,
        headers: this.jsonHeaders()
      })
      .pipe(
        map((body) => asProductPage(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  getProduct(id: string, channel: string): Observable<CommerceProductDetail> {
    const params = new HttpParams().set('channel', channel);
    return this.http
      .get<Partial<CommerceProductDetail>>(this.path(`/store/ecommerce/products/${id}`), {
        params,
        headers: this.jsonHeaders()
      })
      .pipe(
        map((body) => asProductDetail(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  createCart(channel: string = WEB_CHANNEL): Observable<CommerceCart> {
    return this.http
      .post<Partial<CommerceCart>>(
        this.path('/store/ecommerce/carts'),
        { channel },
        { headers: this.jsonHeaders() }
      )
      .pipe(
        map((body) => asCart(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  getCart(id: string): Observable<CommerceCart> {
    return this.http
      .get<Partial<CommerceCart>>(this.path(`/store/ecommerce/carts/${id}`), {
        headers: this.jsonHeaders()
      })
      .pipe(
        map((body) => asCart(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  addLine(cartId: string, sku: string, quantity = 1): Observable<CommerceCart> {
    return this.http
      .post<Partial<CommerceCart>>(
        this.path(`/store/ecommerce/carts/${cartId}/lines`),
        { sku, quantity },
        { headers: this.jsonHeaders() }
      )
      .pipe(
        map((body) => asCart(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  removeLine(cartId: string, lineId: string): Observable<CommerceCart> {
    return this.http
      .delete<Partial<CommerceCart>>(
        this.path(`/store/ecommerce/carts/${cartId}/lines/${lineId}`),
        { headers: this.jsonHeaders() }
      )
      .pipe(
        map((body) => asCart(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  /**
   * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
   * @action checkoutOneTime
   */
  checkoutOneTime(cartId: string, email: string): Observable<CheckoutStart> {
    return this.http
      .post<Partial<CheckoutStart>>(
        this.path('/store/ecommerce/checkout/one-time'),
        { cartId, email },
        { headers: this.jsonHeaders() }
      )
      .pipe(
        map((body) => asCheckoutStart(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  /**
   * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
   * @action checkoutSubscription
   */
  checkoutSubscription(cartId: string, email: string): Observable<CheckoutStart> {
    return this.http
      .post<Partial<CheckoutStart>>(
        this.path('/store/ecommerce/checkout/subscription'),
        { cartId, email },
        { headers: this.jsonHeaders() }
      )
      .pipe(
        map((body) => asCheckoutStart(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  /**
   * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
   * @action applyWebhook
   */
  applyStripeHook(type: string, confirmationSecret: string): Observable<void> {
    return this.http
      .post<void>(
        this.path('/store/ecommerce/hooks/stripe'),
        { type, confirmationSecret },
        { headers: this.jsonHeaders() }
      )
      .pipe(catchError((err) => this.wrapError(err)));
  }

  getStatus(email: string, confirmationSecret: string): Observable<GuestStatus> {
    const params = new HttpParams().set('email', email);
    const headers = this.jsonHeaders().set('x-confirmation-secret', confirmationSecret);
    return this.http
      .get<Partial<GuestStatus>>(this.path('/store/ecommerce/status'), { params, headers })
      .pipe(
        map((body) => asGuestStatus(body)),
        catchError((err) => this.wrapError(err))
      );
  }

  /**
   * @usecase Entitlement@1.0.0 [7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e]
   * @action getEntitlements
   */
  getEntitlements(): Observable<CommerceEntitlement> {
    return this.http
      .get<Partial<CommerceEntitlement>>(this.path('/store/ecommerce/entitlements'), {
        headers: this.jsonHeaders()
      })
      .pipe(
        map((body) => asEntitlement(body)),
        catchError((err) => this.wrapError(err))
      );
  }
}

