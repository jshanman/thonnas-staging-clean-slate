export class EntitlementUnauthorizedError extends Error {
  readonly status = 401
  constructor(message = 'Authorization bearer token required') {
    super(message)
    this.name = 'EntitlementUnauthorizedError'
  }
}

/** Reserved for a later user-scoped path. Owner-self GET /entitlements is 200. */
export class EntitlementForbiddenError extends Error {
  readonly status = 403
  constructor(message = 'Entitlements are owner-only') {
    super(message)
    this.name = 'EntitlementForbiddenError'
  }
}

