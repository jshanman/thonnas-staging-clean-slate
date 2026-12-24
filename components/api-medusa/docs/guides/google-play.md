# Google Play purchase credentials (`API_MEDUSA_GOOGLE_PLAY_*`)

`API_MEDUSA_GOOGLE_PLAY_PACKAGE_NAME` and `API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` let api-medusa verify Google Play purchases. Both are optional: local development uses the fixture IAP flow.

## Steps

1. Use a [Google Play Console](https://play.google.com/console) developer account that owns the app.
2. The **package name** is the app's application id (`com.example.app`).
3. In Google Cloud (a project linked to Play Console), create a service account, then in Play Console → Users and permissions invite its email with the least permission that allows reading purchases. Create a JSON key for the service account and download it once.
4. Store the values (stored by your project's active secret manager). The JSON is multi-line, so read it from the file on stdin:

```
thonnas config set-secret API_MEDUSA_GOOGLE_PLAY_PACKAGE_NAME --env development
thonnas config set-secret API_MEDUSA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON --env development --stdin < play-service-account.json
```

Then delete the downloaded key file. Never commit it or put it in `.env`.

## Which trigger and environment it serves

Read at service start for the environment. Use a separate service account per environment where you can.

## Check it

`thonnas config doctor` runs `scripts/config/verify-google-play.js` once for both values (both must be set). It checks the package name shape and that the JSON is a service-account key, locally. It never contacts Google, so well-formed values report "could not verify". The private key is never printed.

