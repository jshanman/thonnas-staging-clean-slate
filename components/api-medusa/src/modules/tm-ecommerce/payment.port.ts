// @intent Mock PaymentProviderPort — no Stripe SDK this phase (AC-6.5).
export type PaymentProviderPort = {
  startOneTime(input: {
    email: string
    amountMinor: number
    currency: string
    sku: string
  }): Promise<{ clientSecret: string }>
  startSubscription(input: {
    email: string
    stripePriceId: string
  }): Promise<{ clientSecret: string; subscriptionId: string }>
}

export function createMockPaymentProvider(): PaymentProviderPort {
  return {
    async startOneTime() {
      return { clientSecret: `cs_test_${Math.random().toString(36).slice(2, 12)}` }
    },
    async startSubscription() {
      return {
        clientSecret: `cs_test_${Math.random().toString(36).slice(2, 12)}`,
        subscriptionId: `sub_test_${Math.random().toString(36).slice(2, 12)}`,
      }
    },
  }
}

