import { buildSubscriptionEvent, graceEndsAt, toSubscriptionView, type SubscriptionFacts } from './subscription-view'

const T0 = new Date('2026-11-10T00:00:00.000Z')
const facts = (over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  orderId: 'order_1', projectId: 'p1', planId: 'plan1', userId: 'u1', packageId: '@v/pkg', currency: 'USD', amountMinor: 500, interval: 'month',
  status: 'active', nextRenewalAt: new Date('2026-12-10T00:00:00.000Z'), cancelEffectiveAt: null, pastDueSince: null, endReason: null, cancelledAt: null,
  startedAt: T0, ...over,
})

describe('toSubscriptionView', () => {
  it('active: the next renewal is the period end, nothing pending', () => {
    expect(toSubscriptionView(facts(), T0)).toMatchObject({ state: 'active', currentPeriodEnd: '2026-12-10T00:00:00.000Z', cancelAtPeriodEnd: false, pastDueSince: null, graceEndsAt: null, endedAt: null })
  })

  it('past due: grace ends seven days after the first failure', () => {
    const since = new Date('2026-12-10T01:00:00.000Z')
    const v = toSubscriptionView(facts({ status: 'past_due', pastDueSince: since }), since)
    expect(v.state).toBe('past_due')
    expect(v.pastDueSince).toBe(since.toISOString())
    expect(v.graceEndsAt).toBe('2026-12-17T01:00:00.000Z')
    expect(graceEndsAt(facts({ status: 'active' }))).toBeNull()
  })

  it('cancelled before the effective date is ending; after it, ended with its reason', () => {
    const f = facts({ status: 'cancelled', nextRenewalAt: null, cancelEffectiveAt: new Date('2026-12-10T00:00:00.000Z'), endReason: 'omitted_from_deploy' })
    expect(toSubscriptionView(f, T0)).toMatchObject({ state: 'ending', cancelAtPeriodEnd: true, currentPeriodEnd: '2026-12-10T00:00:00.000Z', endedAt: null, endReason: 'omitted_from_deploy' })
    expect(toSubscriptionView(f, new Date('2026-12-10T00:00:01.000Z'))).toMatchObject({ state: 'ended', endedAt: '2026-12-10T00:00:00.000Z', endReason: 'omitted_from_deploy' })
  })
})

describe('buildSubscriptionEvent', () => {
  it('carries the contract fields and merges the extras', () => {
    const e = buildSubscriptionEvent('cancel_requested', facts(), 'ev1', T0, { cancelAtPeriodEnd: true, reason: 'uninstalled' })
    expect(e.eventType).toBe('commerce.subscription.cancel_requested')
    expect(e.aggregateId).toBe('order_1')
    expect(e.payload).toMatchObject({
      eventId: 'ev1', orderId: 'order_1', projectId: 'p1', planId: 'plan1', userId: 'u1', packageId: '@v/pkg', interval: 'month', amountMinor: 500,
      currency: 'USD', currentPeriodEnd: '2026-12-10T00:00:00.000Z', cancelAtPeriodEnd: true, reason: 'uninstalled',
    })
  })
})

