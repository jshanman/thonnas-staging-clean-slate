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

describe('POST /store/ecommerce/iap/verify', () => {
  const verifyIap = jest.fn()

  beforeEach(() => {
    verifyIap.mockReset()
    createIapFacade.mockReturnValue({ verifyIap })
  })

  it('returns 200 with purchaseId', async () => {
    verifyIap.mockResolvedValue({ purchaseId: 'pur_1' })
    const res = mockRes()
    await POST(
      {
        body: {
          channel: 'ios',
          sku: 'TM-STARTER',
          email: 'iap@example.com',
          storePayload: {
            type: 'iap.verified',
            sku: 'TM-STARTER',
            providerRef: 'txn_1',
          },
        },
        headers: {},
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.status().json).toHaveBeenCalledWith({ purchaseId: 'pur_1' })
  })

  it('returns 402 on iap.rejected', async () => {
    const { IapUnverifiedError } = jest.requireActual(
      '../../../../../modules/tm-ecommerce',
    ) as { IapUnverifiedError: new () => Error }
    verifyIap.mockRejectedValue(new IapUnverifiedError())
    const res = mockRes()
    await POST(
      {
        body: {
          channel: 'ios',
          sku: 'TM-STARTER',
          email: 'fail@example.com',
          storePayload: { type: 'iap.rejected' },
        },
        headers: {},
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(402)
  })

  it('returns 400 when email and Bearer are both missing', async () => {
    const { IapValidationError } = jest.requireActual(
      '../../../../../modules/tm-ecommerce',
    ) as { IapValidationError: new (message: string) => Error }
    verifyIap.mockRejectedValue(
      new IapValidationError('email or Authorization bearer is required'),
    )
    const res = mockRes()
    await POST(
      {
        body: {
          channel: 'ios',
          sku: 'TM-STARTER',
          storePayload: { type: 'iap.verified', providerRef: 'txn_x' },
        },
        headers: {},
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(400)
  })
})

