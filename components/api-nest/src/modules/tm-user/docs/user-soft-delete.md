# User soft delete

`tm-user` implements the shared user lifecycle contract (strategy `identity.user.lifecycle`). `UsersService.adminDeleteUser` no longer removes the user document. It is a **soft delete**: one conditional update removes every personal value, keeps the id as a tombstone and sets `deletedAt`; then `user.deleted` is published with exactly `{ userId, deletedAt }` (the contract helper `publishUserDeleted` checks that). The route is unchanged: `DELETE admin/:id` (role `admin`).

## Behaviour change

| Before | Now |
|---|---|
| The user document was removed. | The document stays as a tombstone (id, `createdAt`, kept attribute keys). |
| `user.deleted` carried `{ userId, email }`, and was published **before** the removal. | `user.deleted` carries `{ userId, deletedAt }` and is published **after** the write. No personal value is in the event. |
| Deleting an unknown or deleted id gave 404. | An unknown id is 404; an already deleted id succeeds and changes nothing. |

The event type stays at payload version 1; `deletedAt` is added and `email` is no longer sent. A subscriber that read `email` from `user.deleted` must stop (the consumer survey of this phase found none in the marketplace).

## Rules

| Rule | Behaviour |
|---|---|
| D1 | `email` becomes `deleted-<id>@deleted.invalid`: unique per user (the unique index keeps working), in the reserved `.invalid` domain, never placed in an event. Registration refuses any address in that domain, so nobody can block a later delete by pre-registering a tombstone. |
| D2 | `firstName` is removed. |
| D3 | `passwordHash` and `salt` are replaced by random values generated in the service (`crypto.randomBytes`); no password matches them. |
| D4 | The five email-verification fields are removed and `isEmailVerified` is `false`. |
| D5 | Personal attribute keys are removed from the kept `attributes` bag. tm-user names no project key: the default list `PERSONAL_ATTRIBUTE_KEYS` in `user-soft-delete.ts` is empty, and a project lists its own by overriding `UsersService.personalAttributeKeys()`. The spec drives the rule with the synthetic key `profile.nickname`. |
| D6 | Every other attribute key and namespace stays (attribution facts, marketplace preferences). A missing or null `attributes` stays as it was. |
| D7 | `roles` is emptied in the record, so the id grants nothing when read. |
| D8 | The user's password-reset tokens are deleted. A repeat delete re-runs this idempotent step (it recovers a crash after the write). |
| D9 | `deletedAt` is set once from one instant; `_id` and `createdAt` are kept; `version` is bumped by one (a managed copy loaded earlier cannot flush over the tombstone) and `updatedAt` is set. The update is an **allowlist** (`$replaceWith`): only the fields listed under "Stored fields" survive, so a field added later or a legacy field is removed too. |
| D10 | The event is published after the write with exactly `{ userId, deletedAt }` (ISO instant). |
| D11 | A repeat delete is a no-op: no write, no second event, the first `deletedAt` stays. |
| D12 | A deleted user is hidden: `findById` throws 404 (the criteria hold `deletedAt: null`, so a cached entity cannot answer), `findByEmail` returns `null`, the list excludes it. |
| D13 | Login, refresh (401), password reset by token (the same 400 as an unknown token), resend-verification, verify-email, change-password, profile and role updates and the bootstrap interceptors refuse or answer 404. |
| D14 | `UserAttributesService` reads a deleted user as empty and refuses writes with `user_not_found`. |
| D15 | Late writers cannot write personal data to a tombstone: email-verification `issue` and `reserveSend`, and `updateUserAttributeNamespace`. |

Stored fields after a delete: `_id`, `email` (tombstone), `passwordHash`, `salt`, `isEmailVerified` (`false`), `createdAt`, `updatedAt`, `version`, `deletedAt`, `roles` (`{}`) and `attributes` (when it existed).

## Limits, stated plainly

- **An access token that was already issued keeps working until it expires**, with the roles it carried. There is no per-request database read. Rules D12 and D13 stop every new token (login, refresh) and every write that needs the user record.
- **The write is kept if the publish fails.** The event is published after the write; if `publish` throws, the error propagates and the write is not rolled back. A repeat delete does not publish again (D11), so a lost event is not repaired by retrying. Callers that need the event must handle the failure.
- **The address can register again.** After a delete the original email is free (the record holds the tombstone address); registration creates a new user with a new id.
- **Other places still hold the email.** Earlier `user.registered`, `user.updated` and `user.password_changed` events and log lines keep it, and so does any other service that stored it. Removing those is outside this module (design OQ-29).
- No undelete.

## Schema

`User` gets one nullable field, `deletedAt`. There is no migration and no new index: an existing row has no value and reads as not deleted (`deletedAt: null` matches a missing field).

## Contract coverage

`runUserLifecycleConformance` runs against the real service twice: `[tm-user, stub collection]` in `user-soft-delete.conformance.spec.ts` and `[tm-user, mongo]` in `user-soft-delete.mongo.spec.ts` (flag `TM_USER_MONGO=1`, throwaway `mongo:7.0` container). The stub does not prove that MongoDB evaluates the pipeline operators the way it does; the Mongo spec does.

