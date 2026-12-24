import { CatalogValidationError } from '../../../../modules/tm-ecommerce'
import { GET } from './route'

jest.mock('../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createCatalogFacade: jest.fn(),
  }
})

jest.mock('../../../../modules/tm-ecommerce/catalog.medusa-store', () => ({
  createMedusaCatalogStore: jest.fn(() => ({})),
}))

const { createCatalogFacade } = jest.requireMock(
  '../../../../modules/tm-ecommerce',
) as { createCatalogFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('GET /store/ecommerce/products', () => {
  beforeEach(() => {
    createCatalogFacade.mockReset()
  })

  it('returns a Page of products', async () => {
    createCatalogFacade.mockReturnValue({
      listProducts: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'prod_starter',
            name: 'Starter Pack',
            productType: 'digital',
            startingPriceMinor: 999,
            currency: 'usd',
          },
        ],
        page: 1,
        limit: 20,
        total: 1,
      }),
    })
    const res = mockRes()
    await GET(
      { query: { channel: 'web' }, scope: { resolve: jest.fn() } } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0].items[0].name).toBe('Starter Pack')
  })

  it('maps q to query and returns empty items for a miss', async () => {
    const listProducts = jest.fn().mockResolvedValue({
      items: [],
      page: 1,
      limit: 20,
      total: 0,
    })
    createCatalogFacade.mockReturnValue({ listProducts })
    const res = mockRes()
    await GET(
      {
        query: { channel: 'web', q: '__no_such_product__' },
        scope: { resolve: jest.fn() },
      } as never,
      res as never,
    )
    expect(listProducts).toHaveBeenCalledWith({
      channel: 'web',
      query: '__no_such_product__',
      page: 1,
      limit: 20,
    })
    expect(res.json.mock.calls[0][0].items).toEqual([])
  })

  it('clamps pagination bounds', async () => {
    const listProducts = jest.fn().mockResolvedValue({
      items: [],
      page: 1,
      limit: 100,
      total: 0,
    })
    createCatalogFacade.mockReturnValue({ listProducts })
    await GET(
      {
        query: { channel: 'web', page: '0', limit: '999' },
        scope: { resolve: jest.fn() },
      } as never,
      mockRes() as never,
    )
    expect(listProducts).toHaveBeenCalledWith({
      channel: 'web',
      query: undefined,
      page: 1,
      limit: 100,
    })
  })

  it('returns 400 without channel', async () => {
    const res = mockRes()
    await GET({ query: {}, scope: { resolve: jest.fn() } } as never, res as never)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(createCatalogFacade).not.toHaveBeenCalled()
    expect(() => {
      throw new CatalogValidationError('x')
    }).toThrow('x')
  })
})

