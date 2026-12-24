# IAP (server)

Portable contract: **`ThonnasCommerce` IAP verify / restore**. Persist Apple/Play purchases on the existing `thonnas_ecommerce` ledger and grant via `GET /store/ecommerce/entitlements`. This phase is a **local fixture** — it does not call App Store Server API or Play Developer API.

## Routes

All under `/store/ecommerce` (no publishable key):

| Method | Path | Auth |
|--------|------|------|
| POST | `/iap/verify` | email in body **or** `Authorization: Bearer` |
| POST | `/iap/restore` | Bearer required (401 if missing) |
| POST | `/hooks/apple` | fixture type + `provider: "apple"` |
| POST | `/hooks/google` | fixture type + `provider: "google"` |

UseCase: `IapVerify@1.0.0 [9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b]`.

## Fixture contract

```json
{ "type": "iap.verified", "channel": "ios", "sku": "TM-STARTER", "providerRef": "txn_1", "kind": "one_time" }
```

```json
{ "type": "iap.rejected" }
```

```json
{ "type": "iap.notification", "provider": "apple", "providerRef": "txn_1", "status": "refunded" }
```

- `iap.rejected` → HTTP **402** (`IapUnverifiedError`). No purchase row. No grant.
- Replay of the same `(provider, provider_ref)` returns the existing `purchaseId`.
- Notification `status`: `canceled` | `expired` | `refunded` | `past_due`.
- Provider mismatch on a hook (apple payload on `/hooks/google`) → **401**.

## Persist

Purchases use `provider` `apple` | `google` and `provider_ref` = store transaction / purchase token.

`confirmation_secret_hash` is NOT NULL. IAP sets it to `hashConfirmationSecret(provider + ':' + providerRef)` so `revokeBySecret` can look the row up after a rebuild (no in-memory order required).

SKU resolve: body `sku` (`TM-STARTER` / `TM-PRO-MONTH`) or catalog store id (`appleProductId` / `googleProductId` on `thonnasStoreIds`). Public catalog DTO uses `name`, not `title`/`handle`.

## Restore

JWT required. Re-validates fixture payload(s), attaches `user_id` on claim, returns the same `CommerceEntitlement` body as `GET /entitlements`. Refunded / expired / canceled sources are not granted. Second restore does not duplicate `permissionIds`. Another user’s JWT is **200** without the first shopper’s ids.

## Revoke after rebuild

Apple/Google hooks look up the ledger by `(provider, provider_ref)` — not an in-memory checkout order. Stripe `applyWebhook` uses the same idea: if the memory order is gone, it falls back to `hashConfirmationSecret(confirmationSecret)` on the ledger.

## Unlock MVP

Grant/revoke is **`permissionIds` only** (`tm.starter`, `tm.pro`). Flutter OpenIAP and live store HTTP are later phases.

