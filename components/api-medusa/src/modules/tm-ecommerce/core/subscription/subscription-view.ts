/** The first line of a subscription order, as the signup order stores it in its metadata (the core names no order type of the host project). */
export type SubscriptionOrderLine = { packageId: string; skuId: string; monetizationType: string; amountMinor: number; currency: string }

// @usecase Checkout@1.0.0
// @intent Pure mapping from what Reorder stores (a subscription, its dunning case) plus the signup order metadata to the frozen
// `SubscriptionView` and the `commerce.subscription.*` event payloads (FEAT-003 R3). No Medusa types in here, so it is unit tested.
// State rules: ended > past_due > ending > active (the contract subscriptionRules).

export const GRACE_DAYS = 7
const DAY_MS = 86_400_000

export type SubscriptionDisplayState = 'active' | 'past_due' | 'ending' | 'ended'

/** The facts of one subscription, read from Reorder and the signup order. */
export type SubscriptionFacts = {
  /** the signup order id: the id the marketplace knows the subscription by */
  orderId: string
  projectId: string
  planId: string
  userId: string
  packageId: string
  currency: string
  /** the price the subscriber locked at signup */
  amountMinor: number
  interval: 'month' | 'year'
  status: 'active' | 'past_due' | 'cancelled' | 'paused' | string
  nextRenewalAt: Date | null
  cancelEffectiveAt: Date | null
  /** when the first renewal payment failed (the dunning case creation) */
  pastDueSince: Date | null
  /** why a cancelled subscription is cancelled: uninstalled, omitted_from_deploy, grace_expired */
  endReason: string | null
  cancelledAt: Date | null
  startedAt: Date
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

export function displayState(f: SubscriptionFacts, now: Date): SubscriptionDisplayState {
  if (f.status === 'cancelled') return f.cancelEffectiveAt && f.cancelEffectiveAt.getTime() > now.getTime() ? 'ending' : 'ended'
  if (f.status === 'past_due') return 'past_due'
  return 'active'
}

export function currentPeriodEnd(f: SubscriptionFacts): Date {
  return (f.status === 'cancelled' ? f.cancelEffectiveAt : f.nextRenewalAt) ?? f.nextRenewalAt ?? f.startedAt
}

export function graceEndsAt(f: SubscriptionFacts): Date | null {
  return f.status === 'past_due' && f.pastDueSince ? new Date(f.pastDueSince.getTime() + GRACE_DAYS * DAY_MS) : null
}

export type SubscriptionView = {
  orderId: string
  projectId: string
  packageId: string
  state: SubscriptionDisplayState
  interval: 'month' | 'year'
  amountMinor: number
  currency: string
  currentPeriodEnd: string
  cancelAtPeriodEnd: boolean
  pastDueSince: string | null
  graceEndsAt: string | null
  endedAt: string | null
  endReason: string | null
}

export function toSubscriptionView(f: SubscriptionFacts, now: Date = new Date()): SubscriptionView {
  const state = displayState(f, now)
  return {
    orderId: f.orderId,
    projectId: f.projectId,
    packageId: f.packageId,
    state,
    interval: f.interval,
    amountMinor: f.amountMinor,
    currency: f.currency,
    currentPeriodEnd: currentPeriodEnd(f).toISOString(),
    cancelAtPeriodEnd: state === 'ending' || state === 'ended',
    pastDueSince: state === 'past_due' ? iso(f.pastDueSince) : null,
    graceEndsAt: iso(graceEndsAt(f)),
    endedAt: state === 'ended' ? iso(f.cancelEffectiveAt) : null,
    endReason: state === 'ended' || state === 'ending' ? f.endReason : null,
  }
}

/** The first line of a project order (a subscription order holds exactly one). */
export function lineOf(metadata: Record<string, unknown> | null | undefined): SubscriptionOrderLine | null {
  const lines = metadata?.lines
  return Array.isArray(lines) && lines[0] ? (lines[0] as SubscriptionOrderLine) : null
}

export type SubscriptionEventType = 'started' | 'renewed' | 'past_due' | 'cancel_requested' | 'reactivated' | 'ended'

export type SubscriptionEvent = { eventType: string; aggregateId: string; occurredAt: string; payload: Record<string, unknown> }

/** One event in the shape the api-nest consumer reads (project-order.contract.json). `eventId` is deterministic for facts and fresh for commands. */
export function buildSubscriptionEvent(
  type: SubscriptionEventType,
  f: SubscriptionFacts,
  eventId: string,
  at: Date,
  extra: Record<string, unknown> = {},
): SubscriptionEvent {
  const base = {
    eventId,
    orderId: f.orderId,
    projectId: f.projectId,
    planId: f.planId,
    userId: f.userId,
    packageId: f.packageId,
    interval: f.interval,
    amountMinor: f.amountMinor,
    currency: f.currency,
    currentPeriodEnd: currentPeriodEnd(f).toISOString(),
    occurredAt: at.toISOString(),
  }
  return { eventType: `commerce.subscription.${type}`, aggregateId: f.orderId, occurredAt: at.toISOString(), payload: { ...base, ...extra } }
}

