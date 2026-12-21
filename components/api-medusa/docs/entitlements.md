# Entitlements

Portable contract: **`ThonnasCommerce.getEntitlements`**. Another module reads `permissionIds` and `skuAccess` for a user id without knowing Stripe or IAP.

## Claim

1. Guest completes one-time or subscription checkout and a fixture webhook marks it paid (`payment_intent.succeeded` or `invoice.paid`).
2. The purchase is persisted on `thonnas_ecommerce` (`purchases` / `subscriptions`).
3. `GET /store/ecommerce/entitlements` with `Authorization: Bearer <tm-user JWT>` attaches guest rows whose **email** matches the JWT `email` and grants SKU `metadata.thonnasPermissionIds`.

JWT is HS256 (`sub` + `email`). Email is trimmed. Existing tm-user screens are enough — this API does not register users.

## Idempotent

A second GET or claim for the same purchase does not insert duplicate entitlement rows. UNIQUE is `(user_id, permission_id, source_purchase_id, source_subscription_id)`.

## Auth

| Caller | Result |
|--------|--------|
| No Bearer | **401** |
| Valid JWT | **200** with that subject’s `permissionIds` (empty if none) |
| Another user’s JWT | **200** that does **not** include the first user’s ids |

`GET /entitlements` is owner-self. It does not take a `userId` path. A 403 would only apply if a later phase adds a user-scoped read.

## Revoke

Fixture webhooks revoke unlocks:

- subscription `past_due` / `expired` (`customer.subscription.updated`)
- subscription `canceled` (`customer.subscription.deleted`)
- one-time `charge.refunded`

Unlock MVP is **`permissionIds` only**.

