import { CheckoutUnauthorizedError } from '../../../../modules/tm-ecommerce'
import { GET } from './route'

jest.mock('../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createCheckoutFacade: jest.fn(),
    createMockPaymentProvider: jest.fn(() => ({})),
    getSharedCartStore: jest.fn(() => ({})),
    getSharedOrderStore: jest.fn(() => ({})),
  }
})

const { createCheckoutFacade } = jest.requireMock(
  '../../../../modules/tm-ecommerce',
) as { createCheckoutFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('GET /store/ecommerce/status', () => {
  it('returns orders for a valid secret', async () => {
    createCheckoutFacade.mockReturnValue({
      getGuestStatus: jest.fn().mockResolvedValue({
        orders: [{ id: 'ord_1', status: 'paid', email: 'a@b.c', lines: [] }],
        subscriptions: [],
      }),
    })
    const res = mockRes()
    await GET(
      {
        query: { email: 'a@b.c' },
        headers: { 'x-confirmation-secret': 'secret' },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0].orders[0].status).toBe('paid')
    expect(res.json.mock.calls[0][0].subscriptions).toEqual([])
  })

  it('returns subscriptions after a paid fixture', async () => {
    createCheckoutFacade.mockReturnValue({
      getGuestStatus: jest.fn().mockResolvedValue({
        orders: [{ id: 'ord_1', status: 'pending', email: 'a@b.c', lines: [] }],
        subscriptions: [{ id: 'sub_1', sku: 'TM-PRO', status: 'active' }],
      }),
    })
    const res = mockRes()
    await GET(
      {
        query: { email: ' a@b.c ' },
        headers: { 'x-confirmation-secret': 'secret' },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0].subscriptions[0].status).toBe('active')
  })

  it('returns 401 without a valid secret', async () => {
    createCheckoutFacade.mockReturnValue({
      getGuestStatus: jest
        .fn()
        .mockRejectedValue(new CheckoutUnauthorizedError()),
    })
    const res = mockRes()
    await GET(
      { query: { email: 'a@b.c' }, headers: {} } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(401)
  })
})

