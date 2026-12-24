import { CatalogNotFoundError } from '../../../../../modules/tm-ecommerce'
import { GET } from './route'

jest.mock('../../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createCatalogFacade: jest.fn(),
  }
})

jest.mock('../../../../../modules/tm-ecommerce/catalog.medusa-store', () => ({
  createMedusaCatalogStore: jest.fn(() => ({})),
}))

const { createCatalogFacade } = jest.requireMock(
  '../../../../../modules/tm-ecommerce',
) as { createCatalogFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('GET /store/ecommerce/products/:id', () => {
  beforeEach(() => {
    createCatalogFacade.mockReset()
  })

  it('returns product + skus', async () => {
    createCatalogFacade.mockReturnValue({
      getProduct: jest.fn().mockResolvedValue({
        id: 'prod_starter',
        name: 'Starter Pack',
        productType: 'digital',
        startingPriceMinor: 999,
        currency: 'usd',
        skus: [
          {
            sku: 'TM-STARTER',
            productId: 'prod_starter',
            priceMinor: 999,
            currency: 'usd',
            paymentKind: 'one_time',
          },
        ],
      }),
    })
    const res = mockRes()
    await GET(
      {
        query: { channel: 'web' },
        params: { id: 'prod_starter' },
        scope: { resolve: jest.fn() },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0].skus[0].sku).toBe('TM-STARTER')
  })

  it('returns 404 for an unknown id', async () => {
    createCatalogFacade.mockReturnValue({
      getProduct: jest.fn().mockRejectedValue(new CatalogNotFoundError()),
    })
    const res = mockRes()
    await GET(
      {
        query: { channel: 'web' },
        params: { id: 'does-not-exist' },
        scope: { resolve: jest.fn() },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(404)
  })

  it('returns 400 without channel', async () => {
    const res = mockRes()
    await GET(
      {
        query: {},
        params: { id: 'prod_starter' },
        scope: { resolve: jest.fn() },
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(400)
  })
})

