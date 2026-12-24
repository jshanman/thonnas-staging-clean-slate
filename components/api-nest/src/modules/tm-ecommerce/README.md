# tm-ecommerce (api-nest slice): the entitlement projection

Turns `commerce.entitlement.granted` and `commerce.entitlement.revoked` events into keys of the `commerce` namespace of the user attributes, through `UserAttributesPort` and through nothing else. Engine-free: it imports no commerce engine, no sibling module and nothing outside this folder (`__tests__/agnosticism.spec.ts`).

## Names written (the real store allows only `[A-Za-z0-9_-]+`)

`grant-<id>-permissions` (string array), `grant-<id>-sku`, `grant-<id>-subscription`, `revoked-<id>`, and the derived `permissionIds`; `<id>` is the source id (`<orderId>:<SKU>`) encoded as base64url. `readPermissionIds` derives the exact union from the per-source keys; the stored `permissionIds` is healed on every event and is eventually consistent between processes.

## Switching it on

The host binds three tokens (`entitlement-projection.tokens.ts`): `TM_ECOMMERCE_EVENT_CONSUMER`, `TM_ECOMMERCE_USER_ATTRIBUTES`, `TM_ECOMMERCE_PROJECTION_ACTIVE`. **The projection registers nothing unless the last one is `true`.** While another consumer still writes the `commerce` namespace (tm-user's legacy consumer) it stays off; the host turns it on in the same change that removes the other consumer. The slice declares NO subscription: the queue belongs to the host, which owns the consumer the process polls. The host declares the two entitlement events in its own `thonnas-events.json` as `{ consumerId, events }` (an object, the bare-string form breaks the queue plan) on the queue its process consumes, and `thonnas infra apply` creates the binding; the old queue's backlog is drained first.

## Rules it keeps

- A deleted or unknown user is a no-op that does not retry (the provider answers `user_not_found`), as the legacy consumer did (D15); any other failure rejects so the event is redelivered.
- A revoked source stays revoked: a redelivered grant does not resurrect it.
- A user the legacy consumer wrote (a stored `permissionIds`, no per-source keys) keeps those permissions (`legacySeed`); the legacy nested `grantSources` and `revokedSources` are migrated by the module's migration, not by the projection.
- It no longer writes `registeredFirstName` (nothing reads it, and the provider cannot erase it after a delete).

