import {
  CheckoutConflictError,
  CheckoutValidationError,
} from '../../../../../modules/tm-ecommerce'
import { POST } from './route'

jest.mock('../../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createCheckoutFacade: jest.fn(),
    createCatalogSkuLookup: jest.fn(() => ({})),
    createMockPaymentProvider: jest.fn(() => ({})),
    getSharedCartStore: jest.fn(() => ({})),
    getSharedOrderStore: jest.fn(() => ({})),
  }
})

jest.mock('../../../../../modules/tm-ecommerce/catalog.medusa-store', () => ({
  createMedusaCatalogStore: jest.fn(() => ({})),
}))

const { createCheckoutFacade } = jest.requireMock(
  '../../../../../modules/tm-ecommerce',
) as { createCheckoutFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('POST /store/ecommerce/checkout/subscription', () => {
  beforeEach(() => {
    createCheckoutFacade.mockReset()
  })

  it('returns clientSecret, subscriptionId, and confirmationSecret', async () => {
    createCheckoutFacade.mockReturnValue({
      checkoutSubscription: jest.fn().mockResolvedValue({
        clientSecret: 'cs_test_1',
        subscriptionId: 'sub_test_1',
        confirmationSecret: 'secret-hex',
      }),
    })
    const res = mockRes()
    await POST(
      { body: { cartId: 'cart_1', email: 'guest@example.com' }, scope: {} } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0]).toEqual({
      clientSecret: 'cs_test_1',
      subscriptionId: 'sub_test_1',
      confirmationSecret: 'secret-hex',
    })
  })

  it('returns 400 for an invalid email', async () => {
    createCheckoutFacade.mockReturnValue({
      checkoutSubscription: jest
        .fn()
        .mockRejectedValue(new CheckoutValidationError('A valid email is required')),
    })
    const res = mockRes()
    await POST(
      { body: { cartId: 'cart_1', email: 'not-an-email' }, scope: {} } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(400)
  })

  it('returns 409 on replay', async () => {
    createCheckoutFacade.mockReturnValue({
      checkoutSubscription: jest
        .fn()
        .mockRejectedValue(new CheckoutConflictError()),
    })
    const res = mockRes()
    await POST(
      { body: { cartId: 'cart_1', email: 'guest@example.com' }, scope: {} } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(409)
  })
})

