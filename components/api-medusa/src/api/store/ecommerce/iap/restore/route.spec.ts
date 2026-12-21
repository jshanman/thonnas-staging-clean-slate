import { POST } from './route'

jest.mock('../../../../../modules/tm-ecommerce', () => {
  const actual = jest.requireActual('../../../../../modules/tm-ecommerce')
  return {
    ...actual,
    createIapFacade: jest.fn(),
    createEntitlementFacade: jest.fn(() => ({})),
    getSharedLedgerStore: jest.fn(() => ({})),
    createCatalogSkuLookup: jest.fn(() => ({})),
  }
})

jest.mock('../../../../../modules/tm-ecommerce/catalog.medusa-store', () => ({
  createMedusaCatalogStore: jest.fn(() => ({})),
}))

const { createIapFacade } = jest.requireMock(
  '../../../../../modules/tm-ecommerce',
) as { createIapFacade: jest.Mock }

function mockRes() {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  return { status, json }
}

describe('POST /store/ecommerce/iap/restore', () => {
  const restoreIap = jest.fn()

  beforeEach(() => {
    restoreIap.mockReset()
    createIapFacade.mockReturnValue({ restoreIap })
  })

  it('returns 200 with entitlements', async () => {
    restoreIap.mockResolvedValue({
      userId: 'user-a',
      permissionIds: ['tm.starter'],
      skuAccess: [],
    })
    const res = mockRes()
    await POST(
      {
        body: {
          channel: 'ios',
          storePayload: {
            type: 'iap.verified',
            sku: 'TM-STARTER',
            providerRef: 'txn_rest',
          },
        },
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
    const { IapUnauthorizedError } = jest.requireActual(
      '../../../../../modules/tm-ecommerce',
    ) as { IapUnauthorizedError: new () => Error }
    restoreIap.mockRejectedValue(new IapUnauthorizedError())
    const res = mockRes()
    await POST(
      {
        body: { channel: 'ios', storePayload: { type: 'iap.verified' } },
        headers: {},
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(401)
  })

  it('returns 200 for another user without the first user ids', async () => {
    restoreIap.mockResolvedValue({
      userId: 'user-b',
      permissionIds: [],
      skuAccess: [],
    })
    const res = mockRes()
    await POST(
      {
        body: {
          channel: 'ios',
          storePayload: {
            type: 'iap.verified',
            sku: 'TM-STARTER',
            providerRef: 'txn_other',
          },
        },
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
})

