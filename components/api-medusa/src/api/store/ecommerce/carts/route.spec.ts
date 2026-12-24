import { CartConflictError, CartNotFoundError } from '../../../../modules/tm-ecommerce'
import { POST as createCart } from './route'
import { GET as getCart } from './[id]/route'
import { POST as addLine } from './[id]/lines/route'
import { DELETE as removeLine } from './[id]/lines/[lineId]/route'

jest.mock('../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createCartFacade: jest.fn(),
    createCatalogSkuLookup: jest.fn(() => ({})),
    getSharedCartStore: jest.fn(() => ({})),
  }
})

jest.mock('../../../../modules/tm-ecommerce/catalog.medusa-store', () => ({
  createMedusaCatalogStore: jest.fn(() => ({})),
}))

const { createCartFacade } = jest.requireMock(
  '../../../../modules/tm-ecommerce',
) as { createCartFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

const cart = {
  id: 'cart_1',
  channel: 'web',
  paymentKind: 'one_time',
  lines: [{ id: 'line_1', sku: 'TM-STARTER', quantity: 1, unitPriceMinor: 999 }],
  totalMinor: 999,
  currency: 'usd',
}

describe('cart routes', () => {
  beforeEach(() => {
    createCartFacade.mockReset()
  })

  it('creates and gets a cart', async () => {
    createCartFacade.mockReturnValue({
      createCart: jest.fn().mockResolvedValue({ ...cart, lines: [], totalMinor: 0, paymentKind: null }),
      getCart: jest.fn().mockResolvedValue(cart),
    })
    const created = mockRes()
    await createCart(
      { body: { channel: 'web' }, scope: { resolve: jest.fn() } } as never,
      created as never,
    )
    expect(created.status).toHaveBeenCalledWith(200)
    const got = mockRes()
    await getCart(
      { params: { id: 'cart_1' }, scope: { resolve: jest.fn() } } as never,
      got as never,
    )
    expect(got.status).toHaveBeenCalledWith(200)
    expect(got.json.mock.calls[0][0].id).toBe('cart_1')
  })

  it('adds a line and removes the last line', async () => {
    const empty = { ...cart, lines: [], totalMinor: 0, paymentKind: null }
    createCartFacade.mockReturnValue({
      addLine: jest.fn().mockResolvedValue(cart),
      removeLine: jest.fn().mockResolvedValue(empty),
    })
    const added = mockRes()
    await addLine(
      {
        params: { id: 'cart_1' },
        body: { sku: 'TM-STARTER', quantity: 1 },
        scope: { resolve: jest.fn() },
      } as never,
      added as never,
    )
    expect(added.status).toHaveBeenCalledWith(200)
    const removed = mockRes()
    await removeLine(
      {
        params: { id: 'cart_1', lineId: 'line_1' },
        scope: { resolve: jest.fn() },
      } as never,
      removed as never,
    )
    expect(removed.json.mock.calls[0][0].lines).toEqual([])
  })

  it('returns 409 for mixed payment kinds', async () => {
    createCartFacade.mockReturnValue({
      addLine: jest.fn().mockRejectedValue(new CartConflictError()),
    })
    const res = mockRes()
    await addLine(
      {
        params: { id: 'cart_1' },
        body: { sku: 'TM-PRO', quantity: 1 },
        scope: { resolve: jest.fn() },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(409)
  })

  it('returns 404 for an unknown cart', async () => {
    createCartFacade.mockReturnValue({
      getCart: jest.fn().mockRejectedValue(new CartNotFoundError()),
    })
    const res = mockRes()
    await getCart(
      { params: { id: 'missing' }, scope: { resolve: jest.fn() } } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(404)
  })
})

