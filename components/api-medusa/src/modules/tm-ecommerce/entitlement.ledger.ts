import { createHash, randomUUID } from 'crypto'

export type LedgerPurchase = {
  id: string
  email: string
  userId: string | null
  sku: string
  channel: string
  kind: 'one_time' | 'subscription'
  provider: string
  providerRef: string
  status: string
  confirmationSecretHash: string
}

export type LedgerSubscription = {
  id: string
  purchaseId: string
  email: string
  userId: string | null
  sku: string
  status: string
}

export type LedgerEntitlement = {
  id: string
  userId: string
  permissionId: string
  sourcePurchaseId: string | null
  sourceSubscriptionId: string | null
}

export type LedgerStore = {
  savePurchase(row: LedgerPurchase): Promise<void>
  getPurchaseBySecretHash(hash: string): Promise<LedgerPurchase | null>
  getPurchaseBySecretHashAndEmail(
    hash: string,
    email: string,
  ): Promise<LedgerPurchase | null>
  getPurchaseByProviderRef(
    provider: string,
    providerRef: string,
  ): Promise<LedgerPurchase | null>
  listPurchasesByEmail(email: string): Promise<LedgerPurchase[]>
  attachUserId(purchaseId: string, userId: string): Promise<void>
  saveSubscription(row: LedgerSubscription): Promise<void>
  getSubscriptionByPurchaseId(
    purchaseId: string,
  ): Promise<LedgerSubscription | null>
  updateSubscriptionStatus(purchaseId: string, status: string): Promise<void>
  grantEntitlement(row: LedgerEntitlement): Promise<void>
  revokeByPurchaseId(purchaseId: string): Promise<void>
  revokeBySubscriptionId(subscriptionId: string): Promise<void>
  listEntitlementsByUserId(userId: string): Promise<LedgerEntitlement[]>
}

/** @intent Hash the unguessable confirmation secret so claim/webhook survive rebuild. */
export function hashConfirmationSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

export function newLedgerId(): string {
  return randomUUID()
}

function clonePurchase(row: LedgerPurchase): LedgerPurchase {
  return { ...row }
}

function cloneSub(row: LedgerSubscription): LedgerSubscription {
  return { ...row }
}

function cloneEnt(row: LedgerEntitlement): LedgerEntitlement {
  return { ...row }
}

/**
 * @intent In-memory ledger for unit tests — not the claim source after rebuild.
 */
export function memoryLedgerStore(): LedgerStore {
  const purchases = new Map<string, LedgerPurchase>()
  const subscriptions = new Map<string, LedgerSubscription>()
  const entitlements = new Map<string, LedgerEntitlement>()

  function entitlementKey(row: LedgerEntitlement): string {
    return [
      row.userId,
      row.permissionId,
      row.sourcePurchaseId ?? '',
      row.sourceSubscriptionId ?? '',
    ].join('|')
  }

  return {
    async savePurchase(row) {
      const existing = [...purchases.values()].find(
        (p) =>
          p.provider === row.provider && p.providerRef === row.providerRef,
      )
      const id = existing?.id ?? row.id
      purchases.set(id, clonePurchase({ ...row, id }))
    },
    async getPurchaseBySecretHash(hash) {
      const row = [...purchases.values()].find(
        (p) => p.confirmationSecretHash === hash,
      )
      return row ? clonePurchase(row) : null
    },
    async getPurchaseBySecretHashAndEmail(hash, email) {
      const row = [...purchases.values()].find(
        (p) =>
          p.confirmationSecretHash === hash && p.email === email.trim(),
      )
      return row ? clonePurchase(row) : null
    },
    async getPurchaseByProviderRef(provider, providerRef) {
      const row = [...purchases.values()].find(
        (p) => p.provider === provider && p.providerRef === providerRef,
      )
      return row ? clonePurchase(row) : null
    },
    async listPurchasesByEmail(email) {
      const trimmed = email.trim().toLowerCase()
      return [...purchases.values()]
        .filter((p) => p.email.trim().toLowerCase() === trimmed)
        .map(clonePurchase)
    },
    async attachUserId(purchaseId, userId) {
      const row = purchases.get(purchaseId)
      if (row) {
        row.userId = userId
        const sub = [...subscriptions.values()].find(
          (s) => s.purchaseId === purchaseId,
        )
        if (sub) {
          sub.userId = userId
        }
      }
    },
    async saveSubscription(row) {
      const existing = [...subscriptions.values()].find(
        (s) => s.purchaseId === row.purchaseId,
      )
      const id = existing?.id ?? row.id
      subscriptions.set(id, cloneSub({ ...row, id }))
    },
    async getSubscriptionByPurchaseId(purchaseId) {
      const row = [...subscriptions.values()].find(
        (s) => s.purchaseId === purchaseId,
      )
      return row ? cloneSub(row) : null
    },
    async updateSubscriptionStatus(purchaseId, status) {
      const row = [...subscriptions.values()].find(
        (s) => s.purchaseId === purchaseId,
      )
      if (row) {
        row.status = status
      }
    },
    async grantEntitlement(row) {
      const key = entitlementKey(row)
      if (![...entitlements.values()].some((e) => entitlementKey(e) === key)) {
        entitlements.set(row.id, cloneEnt(row))
      }
    },
    async revokeByPurchaseId(purchaseId) {
      for (const [id, row] of entitlements) {
        if (row.sourcePurchaseId === purchaseId) {
          entitlements.delete(id)
        }
      }
    },
    async revokeBySubscriptionId(subscriptionId) {
      for (const [id, row] of entitlements) {
        if (row.sourceSubscriptionId === subscriptionId) {
          entitlements.delete(id)
        }
      }
    },
    async listEntitlementsByUserId(userId) {
      return [...entitlements.values()]
        .filter((e) => e.userId === userId)
        .map(cloneEnt)
    },
  }
}

type PgPool = {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>
}

function purchaseFromRow(row: Record<string, unknown>): LedgerPurchase {
  return {
    id: String(row.id),
    email: String(row.email),
    userId: row.user_id == null ? null : String(row.user_id),
    sku: String(row.sku),
    channel: String(row.channel),
    kind: row.kind === 'subscription' ? 'subscription' : 'one_time',
    provider: String(row.provider),
    providerRef: String(row.provider_ref),
    status: String(row.status),
    confirmationSecretHash: String(row.confirmation_secret_hash),
  }
}

function subscriptionFromRow(row: Record<string, unknown>): LedgerSubscription {
  return {
    id: String(row.id),
    purchaseId: String(row.purchase_id),
    email: String(row.email),
    userId: row.user_id == null ? null : String(row.user_id),
    sku: String(row.sku),
    status: String(row.status),
  }
}

function entitlementFromRow(row: Record<string, unknown>): LedgerEntitlement {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    permissionId: String(row.permission_id),
    sourcePurchaseId:
      row.source_purchase_id == null ? null : String(row.source_purchase_id),
    sourceSubscriptionId:
      row.source_subscription_id == null
        ? null
        : String(row.source_subscription_id),
  }
}

/**
 * @intent Durable ledger on thonnas_ecommerce (ssl: false). Same DB as Medusa.
 */
export function postgresLedgerStore(connectionString: string): LedgerStore {
  // pg is a transitive Medusa dependency; local declare keeps tsc happy.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pool } = require('pg') as {
    Pool: new (opts: { connectionString: string; ssl: false }) => PgPool
  }
  const pool = new Pool({ connectionString, ssl: false })

  return {
    async savePurchase(row) {
      await pool.query(
        `INSERT INTO purchases (
           id, email, user_id, sku, channel, kind, provider, provider_ref,
           status, confirmation_secret_hash
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (provider, provider_ref) DO UPDATE SET
           status = EXCLUDED.status,
           confirmation_secret_hash = EXCLUDED.confirmation_secret_hash,
           email = EXCLUDED.email,
           sku = EXCLUDED.sku`,
        [
          row.id,
          row.email,
          row.userId,
          row.sku,
          row.channel,
          row.kind,
          row.provider,
          row.providerRef,
          row.status,
          row.confirmationSecretHash,
        ],
      )
    },
    async getPurchaseBySecretHash(hash) {
      const { rows } = await pool.query(
        'SELECT * FROM purchases WHERE confirmation_secret_hash = $1 LIMIT 1',
        [hash],
      )
      return rows[0] ? purchaseFromRow(rows[0]) : null
    },
    async getPurchaseBySecretHashAndEmail(hash, email) {
      const { rows } = await pool.query(
        `SELECT * FROM purchases
         WHERE confirmation_secret_hash = $1 AND email = $2 LIMIT 1`,
        [hash, email.trim()],
      )
      return rows[0] ? purchaseFromRow(rows[0]) : null
    },
    async getPurchaseByProviderRef(provider, providerRef) {
      const { rows } = await pool.query(
        `SELECT * FROM purchases
         WHERE provider = $1 AND provider_ref = $2 LIMIT 1`,
        [provider, providerRef],
      )
      return rows[0] ? purchaseFromRow(rows[0]) : null
    },
    async listPurchasesByEmail(email) {
      const { rows } = await pool.query(
        'SELECT * FROM purchases WHERE lower(email) = lower($1)',
        [email.trim()],
      )
      return rows.map(purchaseFromRow)
    },
    async attachUserId(purchaseId, userId) {
      await pool.query('UPDATE purchases SET user_id = $2 WHERE id = $1', [
        purchaseId,
        userId,
      ])
      await pool.query(
        'UPDATE subscriptions SET user_id = $2 WHERE purchase_id = $1',
        [purchaseId, userId],
      )
    },
    async saveSubscription(row) {
      await pool.query(
        `INSERT INTO subscriptions (
           id, purchase_id, email, user_id, sku, status
         ) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (purchase_id) DO UPDATE SET
           status = EXCLUDED.status,
           email = EXCLUDED.email,
           sku = EXCLUDED.sku`,
        [row.id, row.purchaseId, row.email, row.userId, row.sku, row.status],
      )
    },
    async getSubscriptionByPurchaseId(purchaseId) {
      const { rows } = await pool.query(
        'SELECT * FROM subscriptions WHERE purchase_id = $1 LIMIT 1',
        [purchaseId],
      )
      return rows[0] ? subscriptionFromRow(rows[0]) : null
    },
    async updateSubscriptionStatus(purchaseId, status) {
      await pool.query(
        'UPDATE subscriptions SET status = $2 WHERE purchase_id = $1',
        [purchaseId, status],
      )
    },
    async grantEntitlement(row) {
      const { rows } = await pool.query(
        `SELECT id FROM entitlements
         WHERE user_id = $1 AND permission_id = $2
           AND source_purchase_id IS NOT DISTINCT FROM $3
           AND source_subscription_id IS NOT DISTINCT FROM $4
         LIMIT 1`,
        [
          row.userId,
          row.permissionId,
          row.sourcePurchaseId,
          row.sourceSubscriptionId,
        ],
      )
      if (rows[0]) {
        return
      }
      await pool.query(
        `INSERT INTO entitlements (
           id, user_id, permission_id, source_purchase_id, source_subscription_id
         ) VALUES ($1,$2,$3,$4,$5)`,
        [
          row.id,
          row.userId,
          row.permissionId,
          row.sourcePurchaseId,
          row.sourceSubscriptionId,
        ],
      )
    },
    async revokeByPurchaseId(purchaseId) {
      await pool.query(
        'DELETE FROM entitlements WHERE source_purchase_id = $1',
        [purchaseId],
      )
    },
    async revokeBySubscriptionId(subscriptionId) {
      await pool.query(
        'DELETE FROM entitlements WHERE source_subscription_id = $1',
        [subscriptionId],
      )
    },
    async listEntitlementsByUserId(userId) {
      const { rows } = await pool.query(
        'SELECT * FROM entitlements WHERE user_id = $1',
        [userId],
      )
      return rows.map(entitlementFromRow)
    },
  }
}

let processLedger: LedgerStore | null = null

/**
 * Process-wide ledger. Postgres when DATABASE_URL is set; memory otherwise.
 */
export function getSharedLedgerStore(): LedgerStore {
  if (!processLedger) {
    const url = process.env.DATABASE_URL
    processLedger = url ? postgresLedgerStore(url) : memoryLedgerStore()
  }
  return processLedger
}

