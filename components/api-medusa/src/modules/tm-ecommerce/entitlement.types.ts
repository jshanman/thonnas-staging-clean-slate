/** @usecase Entitlement@1.0.0 [7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e] */
export const ENTITLEMENT_USECASE = {
  name: 'Entitlement',
  version: '1.0.0',
  uuid: '7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e',
} as const

export type CommerceSkuAccess = {
  sku: string
  active: boolean
}

export type CommerceEntitlement = {
  userId: string
  permissionIds: string[]
  skuAccess: CommerceSkuAccess[]
}

