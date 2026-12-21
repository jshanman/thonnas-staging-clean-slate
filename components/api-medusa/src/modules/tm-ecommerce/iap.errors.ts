export class IapValidationError extends Error {
  readonly status = 400
  constructor(message: string) {
    super(message)
    this.name = 'IapValidationError'
  }
}

export class IapUnauthorizedError extends Error {
  readonly status = 401
  constructor(message = 'Authorization bearer token required') {
    super(message)
    this.name = 'IapUnauthorizedError'
  }
}

export class IapUnverifiedError extends Error {
  readonly status = 402
  constructor(message = 'Store purchase could not be verified') {
    super(message)
    this.name = 'IapUnverifiedError'
  }
}

export class IapConflictError extends Error {
  readonly status = 409
  constructor(message = 'IAP purchase already recorded') {
    super(message)
    this.name = 'IapConflictError'
  }
}

