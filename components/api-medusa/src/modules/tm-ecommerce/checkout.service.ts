import { randomBytes, randomUUID } from 'crypto'
import { CartNotFoundError, CartValidationError } from './cart.errors'
import type { SkuLookup } from './cart.service'
import type { CartStore, CommerceCart } from './cart.types'
import {
  CheckoutConflictError,
  CheckoutUnauthorizedError,
  CheckoutValidationError,
} from './checkout.errors'
import {
  hashConfirmationSecret,
  newLedgerId,
  type LedgerStore,
} from './entitlement.ledger'
import type { EntitlementFacade } from './entitlement.service'
import type { ThonnasEvents } from './events.publish'
import { TM_ECOMMERCE_EVENT_TYPES } from './events.publish'
import type { PaymentProviderPort } from './payment.port'
import {
  getSharedRedisKv,
  orderCartKey,
  orderSecretKey,
  type RedisKv,
} from './redis-kv'

/** @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde] */
export const CHECKOUT_USECASE = {
  name: 'Checkout',
  version: '1.0.0',
  uuid: 'a1b2c3d4-e5f6-4789-a012-3456789abcde',
} as const

export type CommerceOrder = {
  id: string
  email: string
  status: 'pending' | 'paid' | 'failed'
  lines: { sku: string; quantity: number; unitPriceMinor: number }[]
  createdAt: string
}

export type SubscriptionStatus =
  | 'incomplete'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'expired'

export type CommerceSubscription = {
  id: string
  sku: string
  status: SubscriptionStatus
  email: string
  interval?: 'week' | 'month' | 'year'
}

export type StoredCheckout = {
  confirmationSecret: string
  email: string
  userId?: string | null
  cartId: string
  channel: string
  clientSecret: string
  order: CommerceOrder
  subscription?: CommerceSubscription
}

export type OrderStore = {
  save(row: StoredCheckout): Promise<void>
  getBySecret(secret: string): Promise<StoredCheckout | null>
  getByCartId(cartId: string): Promise<StoredCheckout | null>
}

/**
 * Process-wide order store shared with cart HTTP (T-3.15 / T-4.1).
 * Redis when a cache URL is set so checkout and the Stripe hook can land on different tasks.
 */
let processOrderStore: OrderStore | null = null

export function getSharedOrderStore(): OrderStore {
  if (!processOrderStore) {
    const redis = getSharedRedisKv()
    processOrderStore = redis ? redisOrderStore(redis) : memoryOrderStore()
  }
  return processOrderStore
}

export function redisOrderStore(redis: RedisKv): OrderStore {
  return {
    async save(row) {
      const cloned = cloneRow(row)
      const payload = JSON.stringify(cloned)
      await redis.set(orderSecretKey(row.confirmationSecret), payload)
      await redis.set(orderCartKey(row.cartId), row.confirmationSecret)
    },
    async getBySecret(secret) {
      const raw = await redis.get(orderSecretKey(secret))
      if (!raw) return null
      return cloneRow(JSON.parse(raw) as StoredCheckout)
    },
    async getByCartId(cartId) {
      const secret = await redis.get(orderCartKey(cartId))
      if (!secret) return null
      return this.getBySecret(secret)
    },
  }
}

function cloneRow(row: StoredCheckout): StoredCheckout {
  return {
    ...row,
    channel: row.channel,
    order: { ...row.order, lines: row.order.lines.map((line) => ({ ...line })) },
    subscription: row.subscription ? { ...row.subscription } : undefined,
  }
}

export function memoryOrderStore(): OrderStore {
  const rows = new Map<string, StoredCheckout>()
  const byCart = new Map<string, string>()
  return {
    async save(row) {
      const cloned = cloneRow(row)
      rows.set(row.confirmationSecret, cloned)
      byCart.set(row.cartId, row.confirmationSecret)
    },
    async getBySecret(secret) {
      const row = rows.get(secret)
      return row ? cloneRow(row) : null
    },
    async getByCartId(cartId) {
      const secret = byCart.get(cartId)
      if (!secret) {
        return null
      }
      const row = rows.get(secret)
      return row ? cloneRow(row) : null
    },
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidCheckoutEmail(email: string): boolean {
  return EMAIL_RE.test(email)
}

export type CheckoutFacade = {
  checkoutOneTime(input: {
    cartId: string
    email: string
    userId?: string
  }): Promise<{ clientSecret: string; orderId: string; confirmationSecret: string }>
  checkoutSubscription(input: {
    cartId: string
    email: string
    userId?: string
  }): Promise<{
    clientSecret: string
    subscriptionId: string
    confirmationSecret: string
  }>
  getGuestStatus(
    email: string,
    confirmationSecret: string,
  ): Promise<{ orders: CommerceOrder[]; subscriptions: CommerceSubscription[] }>
  applyWebhook(input: {
    type: string
    confirmationSecret: string
    status?: string
  }): Promise<void>
}

/**
 * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
 * @intent Guest web checkout: one-time + subscription with mock payment and unguessable secret.
 */
export function createCheckoutFacade(input: {
  cartStore: CartStore
  orderStore: OrderStore
  payment: PaymentProviderPort
  skuLookup?: SkuLookup
  ledger?: LedgerStore
  entitlements?: EntitlementFacade
  events?: ThonnasEvents
}): CheckoutFacade {
  const { cartStore, orderStore, payment, skuLookup, ledger, entitlements, events } =
    input

  async function permissionIdsFor(sku: string): Promise<string[]> {
    if (!skuLookup) return []
    const record = await skuLookup.findSkuRecord(sku)
    return record?.permissionIds?.filter((id) => typeof id === 'string') ?? []
  }

  async function publishGranted(input: {
    userId: string
    email: string
    sku: string
    sourcePurchaseId: string
    sourceSubscriptionId?: string
    permissionIds: string[]
  }) {
    if (!events || input.permissionIds.length === 0) return
    await events.publish({
      eventType: TM_ECOMMERCE_EVENT_TYPES.entitlementGranted,
      aggregateId: input.userId,
      occurredAt: new Date().toISOString(),
      payload: {
        userId: input.userId,
        email: input.email,
        permissionIds: input.permissionIds,
        sku: input.sku,
        sourcePurchaseId: input.sourcePurchaseId,
        sourceSubscriptionId: input.sourceSubscriptionId,
      },
    })
  }

  async function persistPaid(row: StoredCheckout) {
    if (!ledger) {
      return
    }
    const sku = row.order.lines[0]?.sku
    if (!sku) {
      return
    }
    const kind = row.subscription ? 'subscription' : 'one_time'
    const purchaseId = newLedgerId()
    const userId = row.userId?.trim() || null
    await ledger.savePurchase({
      id: purchaseId,
      email: row.email,
      userId,
      sku,
      channel: row.channel || 'web',
      kind,
      provider: 'stripe',
      providerRef: row.subscription?.id ?? row.order.id,
      status: 'paid',
      confirmationSecretHash: hashConfirmationSecret(row.confirmationSecret),
    })
    const saved = await ledger.getPurchaseBySecretHash(
      hashConfirmationSecret(row.confirmationSecret),
    )
    if (row.subscription && saved) {
      await ledger.saveSubscription({
        id: newLedgerId(),
        purchaseId: saved.id,
        email: row.email,
        userId,
        sku,
        status: 'active',
      })
    }
    if (saved && userId) {
      const permissionIds = await permissionIdsFor(sku)
      for (const permissionId of permissionIds) {
        await ledger.grantEntitlement({
          id: newLedgerId(),
          userId,
          permissionId,
          sourcePurchaseId: saved.id,
          sourceSubscriptionId: row.subscription
            ? ((await ledger.getSubscriptionByPurchaseId(saved.id))?.id ?? null)
            : null,
        })
      }
      const subRow = await ledger.getSubscriptionByPurchaseId(saved.id)
      await publishGranted({
        userId,
        email: row.email,
        sku,
        sourcePurchaseId: saved.id,
        sourceSubscriptionId: subRow?.id,
        permissionIds,
      })
    }
  }

  async function revokePaid(confirmationSecret: string, nextSubStatus?: string) {
    if (ledger) {
      const hash = hashConfirmationSecret(confirmationSecret)
      const purchase = await ledger.getPurchaseBySecretHash(hash)
      if (purchase) {
        const rows = purchase.userId
          ? await ledger.listEntitlementsByUserId(purchase.userId)
          : []
        const permissionIds = [
          ...new Set(
            rows
              .filter((r) => r.sourcePurchaseId === purchase.id)
              .map((r) => r.permissionId),
          ),
        ]
        if (nextSubStatus) {
          await ledger.updateSubscriptionStatus(purchase.id, nextSubStatus)
        } else {
          await ledger.savePurchase({ ...purchase, status: 'refunded' })
        }
        if (entitlements) {
          await entitlements.revokeBySecret(confirmationSecret)
        }
        if (events && purchase.userId) {
          await events.publish({
            eventType: TM_ECOMMERCE_EVENT_TYPES.entitlementRevoked,
            aggregateId: purchase.userId,
            occurredAt: new Date().toISOString(),
            payload: {
              userId: purchase.userId,
              permissionIds,
              sku: purchase.sku,
              sourcePurchaseId: purchase.id,
            },
          })
        }
        return
      }
    }
    if (entitlements) {
      await entitlements.revokeBySecret(confirmationSecret)
    }
  }

  async function assertUnusedCart(cartId: string) {
    const existing = await orderStore.getByCartId(cartId)
    if (existing) {
      throw new CheckoutConflictError()
    }
  }

  function orderFromCart(cart: CommerceCart, email: string): CommerceOrder {
    return {
      id: randomUUID(),
      email,
      status: 'pending',
      lines: cart.lines.map((line) => ({
        sku: line.sku,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
      })),
      createdAt: new Date().toISOString(),
    }
  }

  return {
    // @action checkoutOneTime
    async checkoutOneTime({ cartId, email, userId }) {
      const trimmed = typeof email === 'string' ? email.trim() : ''
      if (!isValidCheckoutEmail(trimmed)) {
        throw new CheckoutValidationError('A valid email is required')
      }
      await assertUnusedCart(cartId)
      const cart = await cartStore.get(cartId)
      if (!cart) {
        throw new CartNotFoundError()
      }
      assertOneTimeWebCart(cart)
      const started = await payment.startOneTime({
        email: trimmed,
        amountMinor: cart.totalMinor,
        currency: cart.currency,
        sku: cart.lines[0].sku,
      })
      const confirmationSecret = randomBytes(32).toString('hex')
      const order = orderFromCart(cart, trimmed)
      await orderStore.save({
        confirmationSecret,
        email: trimmed,
        userId: userId?.trim() || null,
        cartId: cart.id,
        channel: cart.channel,
        clientSecret: started.clientSecret,
        order,
      })
      return {
        clientSecret: started.clientSecret,
        orderId: order.id,
        confirmationSecret,
      }
    },

    // @action checkoutSubscription
    async checkoutSubscription({ cartId, email, userId }) {
      const trimmed = typeof email === 'string' ? email.trim() : ''
      if (!isValidCheckoutEmail(trimmed)) {
        throw new CheckoutValidationError('A valid email is required')
      }
      await assertUnusedCart(cartId)
      const cart = await cartStore.get(cartId)
      if (!cart) {
        throw new CartNotFoundError()
      }
      assertSubscriptionWebCart(cart)
      const catalogSku = skuLookup
        ? await skuLookup.findSku(cart.lines[0].sku, cart.channel)
        : null
      const stripePriceId = catalogSku?.storeIds?.stripePriceId
      if (!stripePriceId) {
        throw new CheckoutValidationError(
          'Subscription SKU is missing a channel stripePriceId',
        )
      }
      const started = await payment.startSubscription({
        email: trimmed,
        stripePriceId,
      })
      const confirmationSecret = randomBytes(32).toString('hex')
      const order = orderFromCart(cart, trimmed)
      const subscription: CommerceSubscription = {
        id: started.subscriptionId,
        sku: cart.lines[0].sku,
        status: 'incomplete',
        email: trimmed,
        interval: catalogSku?.interval,
      }
      await orderStore.save({
        confirmationSecret,
        email: trimmed,
        userId: userId?.trim() || null,
        cartId: cart.id,
        channel: cart.channel,
        clientSecret: started.clientSecret,
        order,
        subscription,
      })
      return {
        clientSecret: started.clientSecret,
        subscriptionId: started.subscriptionId,
        confirmationSecret,
      }
    },

    // @action getGuestStatus
    async getGuestStatus(email, confirmationSecret) {
      if (!confirmationSecret) {
        throw new CheckoutUnauthorizedError()
      }
      const trimmed = typeof email === 'string' ? email.trim() : ''
      const row = await orderStore.getBySecret(confirmationSecret)
      if (!row || row.email !== trimmed) {
        throw new CheckoutUnauthorizedError('Invalid confirmation secret')
      }
      return {
        orders: [row.order],
        subscriptions: row.subscription ? [row.subscription] : [],
      }
    },

    // @action applyWebhook
    async applyWebhook({ type, confirmationSecret, status }) {
      const row = await orderStore.getBySecret(confirmationSecret)
      if (!row) {
        const purchase = ledger
          ? await ledger.getPurchaseBySecretHash(
              hashConfirmationSecret(confirmationSecret),
            )
          : null
        if (!purchase) {
          throw new CheckoutValidationError('Unknown confirmation secret')
        }
        if (
          type === 'payment_intent.succeeded' ||
          type === 'invoice.paid' ||
          type === 'payment_intent.payment_failed' ||
          type === 'invoice.payment_failed'
        ) {
          return
        }
        if (type === 'charge.refunded') {
          await revokePaid(confirmationSecret)
          return
        }
        if (type === 'customer.subscription.updated') {
          if (status !== 'past_due' && status !== 'expired') {
            throw new CheckoutValidationError(
              'status must be past_due or expired',
            )
          }
          await revokePaid(confirmationSecret, status)
          return
        }
        if (type === 'customer.subscription.deleted') {
          await revokePaid(confirmationSecret, 'canceled')
          return
        }
        throw new CheckoutValidationError('Unsupported webhook type')
      }
      if (type === 'payment_intent.succeeded') {
        if (row.order.status !== 'paid') {
          row.order.status = 'paid'
          await orderStore.save(row)
        }
        await persistPaid(row)
        return
      }
      if (type === 'payment_intent.payment_failed') {
        if (row.order.status !== 'paid') {
          row.order.status = 'failed'
          await orderStore.save(row)
        }
        return
      }
      if (type === 'charge.refunded') {
        await revokePaid(confirmationSecret)
        return
      }
      if (!row.subscription) {
        throw new CheckoutValidationError('Unknown subscription')
      }
      if (type === 'invoice.paid') {
        if (row.subscription.status !== 'active') {
          row.subscription.status = 'active'
          await orderStore.save(row)
        }
        await persistPaid(row)
        return
      }
      if (type === 'invoice.payment_failed') {
        return
      }
      if (type === 'customer.subscription.updated') {
        if (status !== 'past_due' && status !== 'expired') {
          throw new CheckoutValidationError(
            'status must be past_due or expired',
          )
        }
        row.subscription.status = status
        await orderStore.save(row)
        await revokePaid(confirmationSecret, status)
        return
      }
      if (type === 'customer.subscription.deleted') {
        row.subscription.status = 'canceled'
        await orderStore.save(row)
        await revokePaid(confirmationSecret, 'canceled')
        return
      }
      throw new CheckoutValidationError('Unsupported webhook type')
    },
  }
}

function assertOneTimeWebCart(cart: CommerceCart) {
  if (!cart.lines.length) {
    throw new CartValidationError('Cart is empty')
  }
  if (cart.channel !== 'web') {
    throw new CheckoutValidationError('One-time checkout is web only this phase')
  }
  if (cart.paymentKind !== 'one_time') {
    throw new CheckoutValidationError('Cart must contain one-time lines only')
  }
}

function assertSubscriptionWebCart(cart: CommerceCart) {
  if (!cart.lines.length) {
    throw new CartValidationError('Cart is empty')
  }
  if (cart.channel !== 'web') {
    throw new CheckoutValidationError(
      'Subscription checkout is web only this phase',
    )
  }
  if (cart.paymentKind !== 'subscription') {
    throw new CheckoutValidationError('Cart must contain subscription lines only')
  }
}


