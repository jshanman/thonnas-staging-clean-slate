import { GET } from './route'

jest.mock('../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createEntitlementFacade: jest.fn(),
    getSharedLedgerStore: jest.fn(() => ({})),
    createCatalogSkuLookup: jest.fn(() => ({})),
  }
})

jest.mock('../../../../modules/tm-ecommerce/catalog.medusa-store', () => ({
  createMedusaCatalogStore: jest.fn(() => ({})),
}))

const { createEntitlementFacade } = jest.requireMock(
  '../../../../modules/tm-ecommerce',
) as { createEntitlementFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('GET /store/ecommerce/entitlements', () => {
  const getEntitlements = jest.fn()

  beforeEach(() => {
    getEntitlements.mockReset()
    createEntitlementFacade.mockReturnValue({ getEntitlements })
  })

  it('returns 200 with permissionIds', async () => {
    getEntitlements.mockResolvedValue({
      userId: 'user-a',
      permissionIds: ['tm.starter'],
      skuAccess: [],
    })
    const res = mockRes()
    await GET(
      {
        headers: { authorization: 'Bearer tok-a' },
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.status().json).toHaveBeenCalledWith(
      expect.objectContaining({ permissionIds: ['tm.starter'] }),
    )
  })

  it('returns 401 without Bearer', async () => {
    const { EntitlementUnauthorizedError } = jest.requireActual(
      '../../../../modules/tm-ecommerce',
    ) as { EntitlementUnauthorizedError: new () => Error }
    getEntitlements.mockRejectedValue(new EntitlementUnauthorizedError())
    const res = mockRes()
    await GET({ headers: {}, scope: {} } as never, res as never)
    expect(res.status).toHaveBeenCalledWith(401)
  })

  it('returns 200 for another user without the first user ids', async () => {
    getEntitlements.mockResolvedValue({
      userId: 'user-b',
      permissionIds: [],
      skuAccess: [],
    })
    const res = mockRes()
    await GET(
      {
        headers: { authorization: 'Bearer tok-b' },
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.status().json.mock.calls[0][0].permissionIds).not.toContain(
      'tm.starter',
    )
  })

  it('second GET is idempotent', async () => {
    const body = {
      userId: 'user-a',
      permissionIds: ['tm.starter'],
      skuAccess: [],
    }
    getEntitlements.mockResolvedValue(body)
    const res1 = mockRes()
    const res2 = mockRes()
    const req = {
      headers: { authorization: 'Bearer tok-a' },
      scope: {},
    } as never
    await GET(req, res1 as never)
    await GET(req, res2 as never)
    expect(res1.status().json.mock.calls[0][0].permissionIds).toEqual(
      res2.status().json.mock.calls[0][0].permissionIds,
    )
  })
})

