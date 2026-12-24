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

describe('POST /store/ecommerce/hooks/google', () => {
  const applyIapNotification = jest.fn()

  beforeEach(() => {
    applyIapNotification.mockReset()
    createIapFacade.mockReturnValue({ applyIapNotification })
  })

  it('applies a google iap.notification fixture', async () => {
    applyIapNotification.mockResolvedValue(undefined)
    const res = mockRes()
    const body = {
      type: 'iap.notification',
      provider: 'google',
      providerRef: 'tok_google',
      status: 'expired',
    }
    await POST({ body, scope: {} } as never, res as never)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(applyIapNotification).toHaveBeenCalledWith(body, 'google')
  })

  it('returns 401 when the provider does not match the hook', async () => {
    const { IapUnauthorizedError } = jest.requireActual(
      '../../../../../modules/tm-ecommerce',
    ) as { IapUnauthorizedError: new (message?: string) => Error }
    applyIapNotification.mockRejectedValue(
      new IapUnauthorizedError('Notification provider does not match hook'),
    )
    const res = mockRes()
    await POST(
      {
        body: {
          type: 'iap.notification',
          provider: 'apple',
          providerRef: 'txn_x',
          status: 'canceled',
        },
        scope: {},
      } as never,
      res as never,
    )
    expect(res.status).toHaveBeenCalledWith(401)
  })
})

