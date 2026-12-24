/** Codes of the errors the attributes provider throws on purpose. */
export type UserAttributesErrorCode = 'invalid_input' | 'user_not_found';

/**
 * A call the provider refuses: bad input, or a write to a user that does not exist.
 * @usecase UserAttributes@1.0.0 -- typed refusals of the user-attributes provider (AC-7.6)
 */
export class UserAttributesError extends Error {
  readonly code: UserAttributesErrorCode;

  constructor(code: UserAttributesErrorCode, message: string) {
    super(message);
    this.name = 'UserAttributesError';
    this.code = code;
  }
}

/**
 * The provider was built without one of its two dependencies (the user repository, the events bridge).
 * Thrown instead of Nest's own unknown-dependency error so the cause is named.
 * @usecase UserAttributes@1.0.0 -- construction check of the user-attributes provider (AC-7.6)
 */
export class UserAttributesConfigError extends Error {
  readonly code = 'missing_dependency' as const;

  constructor(dependency: string) {
    super(`UserAttributesService is missing its dependency: ${dependency}`);
    this.name = 'UserAttributesConfigError';
  }
}

