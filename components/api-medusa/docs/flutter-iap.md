# Flutter IAP (Phase 7)

Client for the Phase 6 IAP server. No live App Store Server API or Play Developer API from Dart. No Stripe SDK on Flutter digital.

## Routes (no publishable key)

- `POST /store/ecommerce/iap/verify` — email in body **or** `Authorization: Bearer`
- `POST /store/ecommerce/iap/restore` — Bearer required (401 if missing)
- `GET /store/ecommerce/entitlements` — Bearer; isolation is HTTP **200** (empty list is OK, not 403)

Do **not** send an IAP confirmation secret. The server hashes `provider:providerRef`.

## Local fixture

After OpenIAP (or instead of a live store) POST:

```json
{ "type": "iap.verified", "channel": "ios", "sku": "TM-STARTER", "providerRef": "txn-1", "kind": "one_time" }
```

Rejected:

```json
{ "type": "iap.rejected" }
```

HTTP **402**, no persist, no grant.

Store ids: `ios.starter`, `android.starter`, `ios.pro.month`, `android.pro.month`. Pin SKUs by catalog `name` or `TM-STARTER` / `TM-PRO-MONTH`.

## Identity

Restore and entitlements use a tm-user access token (`sub` + `email`). The example UI does not paste JWTs. Guest email on verify is not a grant.

## Restore

Server `permissionIds` are source of truth. Refunded or expired `providerRef` must not re-unlock. Offline store-complete stays pending — no local grant until verify succeeds.

Widget tests mock `IapStorePort`. Live `:9000` smokes own grant/revoke.

