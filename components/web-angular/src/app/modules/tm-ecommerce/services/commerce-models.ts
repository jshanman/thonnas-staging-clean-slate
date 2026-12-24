// @intent Portable commerce DTOs for the Angular client — no Medusa types.

export const WEB_CHANNEL = 'web' as const;

export const PINNED_SKUS = {
  starter: 'TM-STARTER',
  proMonth: 'TM-PRO-MONTH'
} as const;

export interface CommerceProduct {
  id: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  productType: string;
  startingPriceMinor: number;
  currency: string;
}

export interface CommerceSku {
  sku: string;
  productId: string;
  priceMinor: number;
  currency: string;
  paymentKind: string;
  interval?: string | null;
}

export interface CommerceProductDetail extends CommerceProduct {
  skus: CommerceSku[];
}

export interface ProductPage {
  items: CommerceProduct[];
  page: number;
  limit: number;
  total: number;
}

export interface CommerceCartLine {
  id: string;
  sku: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface CommerceCart {
  id: string;
  channel: string;
  paymentKind?: string | null;
  lines: CommerceCartLine[];
  totalMinor: number;
  currency: string;
}

export interface CommerceEntitlement {
  userId: string;
  permissionIds: string[];
}

export interface CheckoutStart {
  clientSecret?: string;
  orderId?: string;
  subscriptionId?: string;
  confirmationSecret: string;
}

export interface GuestOrder {
  id?: string;
  status?: string;
}

export interface GuestSubscription {
  id?: string;
  status?: string;
}

export interface GuestStatus {
  orders: GuestOrder[];
  subscriptions: GuestSubscription[];
}

export class CommerceApiException extends Error {
  constructor(
    readonly status: number | null,
    message: string
  ) {
    super(message);
    this.name = 'CommerceApiException';
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isOffline(): boolean {
    return this.status === null || this.status === 0;
  }
}

export function asProductPage(json: Partial<ProductPage> | null | undefined): ProductPage {
  const items = Array.isArray(json?.items) ? json.items : [];
  return {
    items,
    page: Number(json?.page ?? 1),
    limit: Number(json?.limit ?? 20),
    total: Number(json?.total ?? 0)
  };
}

export function asProductDetail(
  json: Partial<CommerceProductDetail> | null | undefined
): CommerceProductDetail {
  const skus = Array.isArray(json?.skus) ? json.skus : [];
  return {
    id: String(json?.id ?? ''),
    name: String(json?.name ?? ''),
    description: json?.description ?? null,
    imageUrl: json?.imageUrl ?? null,
    productType: String(json?.productType ?? 'digital'),
    startingPriceMinor: Number(json?.startingPriceMinor ?? 0),
    currency: String(json?.currency ?? 'usd'),
    skus
  };
}

export function asCart(json: Partial<CommerceCart> | null | undefined): CommerceCart {
  const lines = Array.isArray(json?.lines) ? json.lines : [];
  return {
    id: String(json?.id ?? ''),
    channel: String(json?.channel ?? WEB_CHANNEL),
    paymentKind: json?.paymentKind ?? null,
    lines,
    totalMinor: Number(json?.totalMinor ?? 0),
    currency: String(json?.currency ?? 'usd')
  };
}

export function asEntitlement(
  json: Partial<CommerceEntitlement> | null | undefined
): CommerceEntitlement {
  const permissionIds = Array.isArray(json?.permissionIds) ? json.permissionIds.map(String) : [];
  return {
    userId: String(json?.userId ?? ''),
    permissionIds
  };
}

export function asCheckoutStart(json: Partial<CheckoutStart> | null | undefined): CheckoutStart {
  return {
    clientSecret: json?.clientSecret,
    orderId: json?.orderId,
    subscriptionId: json?.subscriptionId,
    confirmationSecret: String(json?.confirmationSecret ?? '')
  };
}

export function asGuestStatus(json: Partial<GuestStatus> | null | undefined): GuestStatus {
  return {
    orders: Array.isArray(json?.orders) ? json.orders : [],
    subscriptions: Array.isArray(json?.subscriptions) ? json.subscriptions : []
  };
}

export function channelSkus(detail: CommerceProductDetail): CommerceSku[] {
  if (detail.productType === 'physical') {
    return [];
  }
  return (detail.skus ?? []).filter((sku) => Boolean(sku.sku));
}

export function formatMinor(minor: number, currency: string): string {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

