import { ForbiddenException } from '@nestjs/common';

/**
 * Managed credential (FEAT-008 US-12): an account whose password is set only from outside the product (a secret manager,
 * a migration, a rotate command). The flag is generic; tm-user knows no account by name.
 * The rules live here so every path that reaches `UsersService` or `AuthService` applies the same check.
 */

/** The part of a user the check reads (a User entity, or any object with the flag). */
export type CredentialManagedSubject = { credentialManaged?: boolean | null } | null | undefined;

/** Thrown when an action is refused because the account has a managed credential. Answers 403. */
export class CredentialManagedError extends ForbiddenException {
  constructor(readonly action: string) {
    super({ code: 'credential_managed', message: 'This account is managed and cannot be changed through this action' });
  }
}

// @intent True only for an explicit `true`; a missing, null or non-boolean value is a normal account
export function isCredentialManaged(user: CredentialManagedSubject): boolean {
  return user?.credentialManaged === true;
}

// @intent Refuse an action on a managed account; `action` names it for the log and the metric, never a secret
export function assertNotCredentialManaged(user: CredentialManagedSubject, action = 'change'): void {
  if (isCredentialManaged(user)) {
    throw new CredentialManagedError(action);
  }
}

