export class CartValidationError extends Error {
  readonly status = 400
  constructor(message: string) {
    super(message)
    this.name = 'CartValidationError'
  }
}

export class CartNotFoundError extends Error {
  readonly status = 404
  constructor(message = 'Cart not found') {
    super(message)
    this.name = 'CartNotFoundError'
  }
}

export class CartConflictError extends Error {
  readonly status = 409
  constructor(message = 'Cart cannot mix one-time and subscription lines') {
    super(message)
    this.name = 'CartConflictError'
  }
}

export function commerceErrorStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status: unknown }).status
    return typeof status === 'number' ? status : null
  }
  return null
}

