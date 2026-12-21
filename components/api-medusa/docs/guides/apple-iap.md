# Apple in-app purchase credentials (`API_MEDUSA_APPLE_IAP_*`)

Four values for the App Store Server API: `API_MEDUSA_APPLE_IAP_ISSUER_ID`, `API_MEDUSA_APPLE_IAP_KEY_ID`, `API_MEDUSA_APPLE_IAP_PRIVATE_KEY`, `API_MEDUSA_APPLE_IAP_BUNDLE_ID`. All are optional: local development uses the fixture IAP flow.

## Steps

1. You need an [Apple Developer Program](https://developer.apple.com/programs/) account with access to App Store Connect.
2. App Store Connect → Users and Access → Integrations → In-App Purchase → generate a key. Copy the **Issuer ID** (a UUID) and the **Key ID** (10 characters). Download the `.p8` file once; Apple does not show it again. Use the minimum role that can create it.
3. The **bundle id** is your iOS app's identifier (`com.example.app`).
4. Store the values (stored by your project's active secret manager). The private key is multi-line, so read it from the file on stdin:

```
thonnas config set-secret API_MEDUSA_APPLE_IAP_ISSUER_ID --env development
thonnas config set-secret API_MEDUSA_APPLE_IAP_KEY_ID --env development
thonnas config set-secret API_MEDUSA_APPLE_IAP_BUNDLE_ID --env development
thonnas config set-secret API_MEDUSA_APPLE_IAP_PRIVATE_KEY --env development --stdin < AuthKey_XXXXXXXXXX.p8
```

Then delete the downloaded `.p8` from your machine. Never commit it or put it in `.env`.

## Which trigger and environment it serves

Read at service start; use sandbox-capable keys for non-production environments.

## Check it

`thonnas config doctor` runs `scripts/config/verify-apple-iap.js` once for all four values (all four must be set). It checks the shapes and that the key parses as an EC private key, locally. It never contacts Apple, so well-formed values report "could not verify". The key is never printed.

