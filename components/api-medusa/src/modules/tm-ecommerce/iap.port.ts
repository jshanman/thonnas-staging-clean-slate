import { IapUnauthorizedError, IapUnverifiedError, IapValidationError } from './iap.errors'
import type { IapChannel, IapNotificationInput, IapProvider } from './iap.types'

export type IapVerified = {
  channel: IapChannel
  sku?: string
  provider: IapProvider
  providerRef: string
  kind: 'one_time' | 'subscription'
}

export type IapStorePort = {
  verify(payload: unknown, channel: IapChannel): IapVerified
  parseNotification(payload: unknown, expectedProvider: IapProvider): IapNotificationInput
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function providerFor(channel: IapChannel): IapProvider {
  return channel === 'ios' ? 'apple' : 'google'
}

/**
 * @intent Local IAP fixture — not App Store Server API or Play Developer API.
 */
export function createIapFixture(): IapStorePort {
  return {
    verify(payload, channel) {
      const body = asRecord(payload)
      if (body.type === 'iap.rejected') {
        throw new IapUnverifiedError()
      }
      if (body.type !== 'iap.verified') {
        throw new IapValidationError('storePayload.type must be iap.verified')
      }
      const providerRef =
        typeof body.providerRef === 'string' ? body.providerRef.trim() : ''
      if (!providerRef) {
        throw new IapValidationError('providerRef is required')
      }
      const kind = body.kind === 'subscription' ? 'subscription' : 'one_time'
      const sku = typeof body.sku === 'string' ? body.sku : undefined
      return {
        channel,
        sku,
        provider: providerFor(channel),
        providerRef,
        kind,
      }
    },
    parseNotification(payload, expectedProvider) {
      const body = asRecord(payload)
      if (body.type !== 'iap.notification') {
        throw new IapValidationError('type must be iap.notification')
      }
      const provider = body.provider
      if (provider !== 'apple' && provider !== 'google') {
        throw new IapValidationError('provider must be apple or google')
      }
      if (provider !== expectedProvider) {
        throw new IapUnauthorizedError('Notification provider does not match hook')
      }
      const providerRef =
        typeof body.providerRef === 'string' ? body.providerRef.trim() : ''
      if (!providerRef) {
        throw new IapValidationError('providerRef is required')
      }
      const status = body.status
      if (
        status !== 'canceled' &&
        status !== 'expired' &&
        status !== 'refunded' &&
        status !== 'past_due'
      ) {
        throw new IapValidationError(
          'status must be canceled, expired, refunded, or past_due',
        )
      }
      return { provider, providerRef, status }
    },
  }
}

