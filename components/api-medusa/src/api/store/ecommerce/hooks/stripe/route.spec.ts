import { POST } from './route'

jest.mock('../../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../../modules/tm-ecommerce')
  return {
    ...actual,
    applyStripeFixture: jest.fn(),
    createCheckoutFacade: jest.fn(() => ({})),
    createMockPaymentProvider: jest.fn(() => ({})),
    getSharedCartStore: jest.fn(() => ({})),
    getSharedOrderStore: jest.fn(() => ({})),
  }
})

const { applyStripeFixture } = jest.requireMock(
  '../../../../../modules/tm-ecommerce',
) as { applyStripeFixture: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('POST /store/ecommerce/hooks/stripe', () => {
  beforeEach(() => {
    applyStripeFixture.mockReset()
  })

  it('applies a succeeded fixture', async () => {
    applyStripeFixture.mockResolvedValue(undefined)
    const res = mockRes()
    await POST(
      {
        body: {
          type: 'payment_intent.succeeded',
          confirmationSecret: 'abc',
        },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(applyStripeFixture).toHaveBeenCalled()
  })

  it('applies invoice.paid and invoice.payment_failed fixtures', async () => {
    applyStripeFixture.mockResolvedValue(undefined)
    const res = mockRes()
    await POST(
      {
        body: {
          type: 'invoice.paid',
          confirmationSecret: 'abc',
        },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(applyStripeFixture.mock.calls[0][1].type).toBe('invoice.paid')
    await POST(
      {
        body: {
          type: 'invoice.payment_failed',
          confirmationSecret: 'abc',
        },
      } as never,
      res as never,
    )
    expect(applyStripeFixture.mock.calls[1][1].type).toBe(
      'invoice.payment_failed',
    )
  })

  it('applies a failed fixture without treating it as paid', async () => {
    applyStripeFixture.mockResolvedValue(undefined)
    const res = mockRes()
    await POST(
      {
        body: {
          type: 'payment_intent.payment_failed',
          confirmationSecret: 'abc',
        },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(applyStripeFixture.mock.calls[0][1].type).toBe(
      'payment_intent.payment_failed',
    )
  })

  it('applies a charge.refunded fixture', async () => {
    applyStripeFixture.mockResolvedValue(undefined)
    const res = mockRes()
    await POST(
      {
        body: {
          type: 'charge.refunded',
          confirmationSecret: 'abc',
        },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(applyStripeFixture.mock.calls[0][1].type).toBe('charge.refunded')
  })
})

