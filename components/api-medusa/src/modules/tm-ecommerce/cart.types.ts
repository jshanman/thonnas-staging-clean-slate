// @intent Local CommerceCart DTO copy — no @thonnas/contracts import in Docker.
import type { CommerceChannel, PaymentKind } from './catalog.types'

export interface CommerceCartLine {
  id: string
  sku: string
  quantity: number
  unitPriceMinor: number
}

export interface CommerceCart {
  id: string
  channel: CommerceChannel
  paymentKind: PaymentKind | null
  lines: CommerceCartLine[]
  totalMinor: number
  currency: string
}

export interface CartStore {
  create(cart: CommerceCart): Promise<CommerceCart>
  get(id: string): Promise<CommerceCart | null>
  save(cart: CommerceCart): Promise<CommerceCart>
}

