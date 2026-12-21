export class CheckoutValidationError extends Error {
  readonly status = 400
  constructor(message: string) {
    super(message)
    this.name = 'CheckoutValidationError'
  }
}

export class CheckoutUnauthorizedError extends Error {
  readonly status = 401
  constructor(message = 'Confirmation secret required') {
    super(message)
    this.name = 'CheckoutUnauthorizedError'
  }
}

/** @intent Replay checkout 409 — not the mixed-kind CartConflictError default. */
export class CheckoutConflictError extends Error {
  readonly status = 409
  constructor(message = 'Cart already has a checkout') {
    super(message)
    this.name = 'CheckoutConflictError'
  }
}

