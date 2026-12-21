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

describe('POST /store/ecommerce/hooks/apple', () => {
  const applyIapNotification = jest.fn()

  beforeEach(() => {
    applyIapNotification.mockReset()
    createIapFacade.mockReturnValue({ applyIapNotification })
  })

  it('applies an apple iap.notification fixture', async () => {
    applyIapNotification.mockResolvedValue(undefined)
    const res = mockRes()
    const body = {
      type: 'iap.notification',
      provider: 'apple',
      providerRef: 'txn_apple',
      status: 'refunded',
    }
    await POST({ body, scope: {} } as never, res as never)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(applyIapNotification).toHaveBeenCalledWith(body, 'apple')
  })

  it('returns 400 for an unknown fixture type', async () => {
    const { IapValidationError } = jest.requireActual(
      '../../../../../modules/tm-ecommerce',
    ) as { IapValidationError: new (message: string) => Error }
    applyIapNotification.mockRejectedValue(
      new IapValidationError('type must be iap.notification'),
    )
    const res = mockRes()
    await POST(
      { body: { type: 'unknown' }, scope: {} } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(400)
  })
})

