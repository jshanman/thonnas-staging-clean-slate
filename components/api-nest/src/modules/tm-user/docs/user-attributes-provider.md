# User attributes provider

`tm-user` provides the shared `UserAttributesPort` contract (strategy `identity.attributes.namespaced`). The service is `UserAttributesService`, provided and exported under the DI token `TM_USER_ATTRIBUTES_IMPL`. It stores namespaced attributes in the `attributes` bag of the user document (`attributes[namespace][key]`).

## Contract

| Method | Behaviour |
|---|---|
| `getNamespace(userId, namespace)` | All keys of one namespace; `{}` if the user or namespace is unknown. |
| `get(userId, namespace, key)` | One value or `undefined`. |
| `patch(userId, namespace, keys)` | Writes (overwrites) the given keys. |
| `deleteKey(userId, namespace, key)` | Removes one key; a missing key is a no-op. |
| `patchIfAbsent(userId, namespace, keys)` | Writes all keys only if every key is absent; returns `true` if written, `false` if any key was already present. |

Values are a scalar or `string[]`. Reads return copies. Validation is stricter than the in-memory double of the shared suite: a value that is not a finite number, string, boolean, `null` or `string[]` is refused on every write, before anything is written, so a caller tested only against the double can meet an `invalid_input` here that the double never raised.

## Rules

| Rule | Behaviour |
|---|---|
| Blank `userId` | Throws `userId is required` first, on every method. |
| Wrong input type | A non-string `userId` or a non-object `keys` throws the typed `invalid_input`. |
| Unknown user, read | Reads of an unknown or malformed id return `{}` or `undefined`. |
| Unknown user, write | Writes are refused with the typed `user_not_found` and never upsert (an upsert would create a user without an email). |
| Namespace and key | Must match `^[A-Za-z0-9_-]+$` (they become dotted Mongo paths); `__proto__` is refused. Checked before any write. |
| Values | Scalar or `string[]` only; `NaN`, `Infinity`, nested objects, arrays with non-strings, functions and `undefined` are refused before any write. |
| `patch` | Overwrites. A same-value overwrite still counts as `updated`. The event type is decided by the write itself (see Atomic update). |
| Non-object stored value | If `attributes` or `attributes.<namespace>` holds something that is not an object (a string, number or array), `patch` and `patchIfAbsent` throw `invalid_input` with the message `attributes.<namespace> is not an object`, write nothing and publish nothing. Reads treat such a document as `{}`. Only MongoDB's `$mergeObjects` type error (code 40400) is translated; any other store error propagates unchanged. |
| Deleted user | A soft-deleted user (`deletedAt` set, see `user-soft-delete.md`) reads as unknown: reads return `{}` or `undefined`, writes are refused with `user_not_found`. Every read and write filter carries `deletedAt: null`. |
| Stored `null` | Counts as present for `patchIfAbsent`. |
| Empty `keys` in `patchIfAbsent` | Returns `true`, writes nothing. |

## Atomic update

Writes are raw MongoDB updates, not entity flushes, so two writers never overwrite each other's keys. `patchIfAbsent` is one atomic aggregation-pipeline update: the filter requires the user to exist and every key to be absent (`$exists: false`); the update merges all keys and sets `updatedAt`. All keys are written or none. It copes with `attributes` missing or `null`, a missing namespace and a stored `null` value. When no document matched, one follow-up read tells an unknown user (`user_not_found`) from a key that is already present (`false`, no event). `patch` is one atomic `findOneAndUpdate` (pipeline merge, `returnDocument: 'before'`): the previous state it returns decides `created` or `updated` per key, so two concurrent patches of one new key publish exactly one `created` and one `updated`. There is no read before the write; an unknown user matches nothing (no upsert) and is refused with `user_not_found`. `deleteKey` is a conditional `$unset` (the filter requires the key to exist), so a delete of a missing key matches nothing and publishes nothing. The ORM `version` is not bumped by these raw writes; the managed entity is dropped from the identity map after the write so the next ORM read loads the stored record.

### Version field and stale entities

Because the raw writes bypass the ORM, `User.version` (an optimistic-lock field) does not change when attributes change. A flush of a managed `User` entity that was loaded before an attribute write is therefore not rejected by the version check, and if that flush writes `attributes` it can overwrite keys written through this service. The paths affected are the `UsersService` methods that load a user and `persistFlushOnPrimary` it (profile and email changes, password change and reset, email verification and the like); the provider itself drops the managed entity from the identity map after each write, but another request that already holds a loaded copy does not see that. Reload the entity (`em.refresh` or a fresh `findById`) before changing it in a flow that can run beside an attribute write; flushes that change only other columns do not touch `attributes`.

## Events

Events go through the module's events bridge (`TM_USER_EVENTS_IMPL`) after the write: `user.attribute.created` (new key), `user.attribute.updated` (overwritten key, including a same-value overwrite), `user.attribute.deleted` (only when the key existed). One event per key, the aggregate id is the user id. The payload carries key names only, never values: `{ userId, namespace, key }`. A no-op, a refused `patchIfAbsent` and an unknown user publish nothing.

### Registration mail

The verification mail sent right after registration is fire-and-forget (`void sendVerificationLink(...)`, errors swallowed) and does not go through `reserveSend`. It is not counted against the limit of 3 per hour, so the first resend can be a fourth mail within the hour. On a serverless runtime the process may be frozen or stopped once the response is returned, so the un-awaited send can be cut short and the mail may never leave; a deployment that must guarantee the first mail needs to await it or queue it.

### Languages

Only `auth/i18n/en` exists. Email templates and messages are English only until another locale is added.

### Publish failure

If publish fails after the write, the error propagates to the caller and the write is not rolled back. The stored data is already changed; a caller that retries sees the key as existing (`updated`, or `false` for `patchIfAbsent`).

## Construction

The service has two optional constructor parameters (the user repository and `TM_USER_EVENTS_IMPL`). A missing one throws the module's own `UserAttributesConfigError` (code `missing_dependency`) instead of a Nest dependency error.

