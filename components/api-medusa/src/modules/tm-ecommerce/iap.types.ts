/** @usecase IapVerify@1.0.0 [9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b] */
export const IAP_USECASE = {
  name: 'IapVerify',
  version: '1.0.0',
  uuid: '9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b',
} as const

export type IapChannel = 'ios' | 'android'
export type IapProvider = 'apple' | 'google'

export type IapVerifyInput = {
  channel: IapChannel
  sku?: string
  email?: string
  userJwt?: string
  storePayload: unknown
}

export type IapRestoreInput = {
  channel: IapChannel
  userJwt: string
  storePayload: unknown
}

export type IapVerifyResult = {
  purchaseId: string
}

export type IapNotificationInput = {
  provider: IapProvider
  providerRef: string
  status: 'canceled' | 'expired' | 'refunded' | 'past_due'
}

