# Custom Changes — tm-user

Deviations from this module's upstream/standard shape, kept here so they aren't
mistaken for bugs or silently reverted later.

## `POST /auth/login` uses `username`/`access_token`, not `email`/`accessToken`

Every other tm-user auth endpoint (`register`, `refresh`, `forgot-password`, etc.) uses
`email` in requests and camelCase (`accessToken`, `refreshToken`, `expiresIn`) in
responses. `/auth/login` is the one exception:

- **Request:** `LoginDto` (`auth/dto/login.dto.ts`) takes `username` (still validated
  with `@IsEmail()` — it holds an email address, just under that field name).
- **Response:** `AuthController.login()` (`auth/auth.controller.ts`) maps the service's
  normal camelCase result into `{access_token, refresh_token, expires_in, user}` before
  returning it.

**Why:** the `thonnas` CLI's `login` command (`thonnas-cli/components/cli-node-thonnas-cli/src/commands/login/login-command.ts`)
sends `{username, password}` and reads `data.access_token` — a contract it shipped with
independently of this module. Rather than rewrite the CLI (a published, external
surface) to match tm-user's usual shape, `/auth/login` was changed to match the CLI
instead. `AuthService.login()`'s internal return type and every other endpoint are
untouched and still camelCase — the translation happens only in `AuthController.login()`.

**Blast-radius note:** `web-angular`'s `AuthService.login()`
(`components/web-angular/src/app/modules/tm-user/auth/services/auth.service.ts`)
compensates for this at its own HTTP boundary — it still sends the login form's email
under `username` and maps the `access_token`-shaped response back into the app's usual
`AuthResponse` (camelCase) before anything else in the app sees it. If `/auth/login`'s
wire shape changes again, that mapping is the only other place that needs to change.

**Do not** make `/auth/login` match the rest of tm-user's endpoints without also
updating the CLI's `login-command.ts` — that was the whole reason for this divergence.

**Related, separate bug (fixed on the CLI side, not this module):** `login-command.ts`
also built its request URL without the `/api/v1` prefix this controller actually lives
under (`${registryUrl}/auth/login` instead of `${registryUrl}/api/v1/auth/login`) —
confirmed live as a 404. Registry publish calls don't need that prefix since
`registry-proxy` isn't mounted under `/api/v1`, which is likely why it went unnoticed
alongside the shape mismatch above. Fixed in `thonnas-cli`, not here — noted for
context since it's the same `/auth/login` surface.

## Email verification (FEAT-003 Phase 7)

- **Routes:** `POST /auth/verify-email {token}` (public) and `POST /auth/resend-verification` (signed in, own address only, 3 per hour). A mail with the link is sent at registration, in the background; a failing mail never fails the registration.
- **Answers and codes** (the error code is `error.code` of the API envelope):

  | Route | Case | Status | Body |
  |-------|------|--------|------|
  | verify-email | first use | 200 | `{verified: true, alreadyVerified: false}` |
  | verify-email | repeat of a used link, or an already verified user | 200 | `{verified: true, alreadyVerified: true}` |
  | verify-email | unknown token | 400 | `invalid_token` |
  | verify-email | expired token (24 h) | 400 | `token_expired` |
  | verify-email | not 43 base64url characters | 400 | validation message |
  | resend-verification | sent | 200 | `{sent: true}` |
  | resend-verification | already verified | 200 | `{alreadyVerified: true}` |
  | resend-verification | over 3 in the window | 429 | `too_many_requests`, `details.retryAfterSeconds` |
  | resend-verification | mail cannot be sent | 503 | `email_unavailable` |
  | resend-verification | no sign-in | 401 | |

- **JWT claim:** every access and refresh token carries `emailVerified` (true or false) read from the user at the mint; a token issued before verifying stays unverified until its next refresh or sign-in. `request.user.emailVerified` is false for an old token without the claim.
- **Token rules:** one live token per user (a new one replaces the old at once), 24 hours (`tm-user.emailVerification.tokenExpirationHours`), the link is `{web host}{tm-user.emailVerification.urlPath}?token=...`. 32 random bytes, only the SHA-256 hash is stored (`emailVerificationTokenHash`, unique partial index created by `dbt-mongo/modules/tm-user/db-migrate/init/0002_email_verification_index.js`; on a running stack run `components/dbt-mongo/scripts/ensure-tm-user-indexes.sh`). The hash is kept after use, so a second click on the same link answers `alreadyVerified` instead of an error.
- **Event:** `user.email_verified {userId, email}` is published once, by the one request that flips `isEmailVerified` from false to true (a conditional update decides). It is declared in `thonnas-events.json` with the other user events this module publishes.
- **A lost publish is covered:** the event is not the only path to the claim of guest orders. The shop's access read is built to check the verified state itself (the `emailVerified` JWT claim; added in later Phase 7 tasks, so this holds once they land), so an order is claimed on the next read even if the event never arrived. Nothing needs replaying.
- **Known limits (accepted, from the Phase 7 code review):** the register mail is not counted against the 3 per hour (a new user can get 1 + 3 mails in the first hour); a resend replaces the old link before the mail is sent, so a failed send (503) still burns the old link and a slot; the admin `isEmailVerified` update sets the flag directly (no `emailVerifiedAt`, no `user.email_verified` event, the token hash stays): the verified read of the shop covers the claim; the 429 carries `retryAfterSeconds` in the body but no `Retry-After` header; the public verify route is not throttled (a token is 256 bits, so guessing is not practical).
- **Existing accounts** stay unverified (no migration, no mail); they verify once through the resend route.

## Managed credentials, token invalidation and login limit (FEAT-008 US-12)

- **Managed credential:** a user with `credentialManaged: true` cannot be reset (forgot-password answers like an unknown email and writes nothing; reset-password answers `Invalid or expired token`), cannot change the password, cannot be deleted and cannot have its roles replaced. The checks are in `UsersService` and `AuthService`, not in controllers. A host that has its own role-removal path calls `assertNotCredentialManaged(user, 'action')` from the barrel.
- **tokensValidAfter:** a refresh token issued before it is refused (whole-second comparison, so a token minted in the same second as the instant stays valid). Set by every password reset and change, and by `UsersService.setTokensValidAfter(userId, date?)`. Access tokens are not rechecked (up to `tm-user.jwt.expiresIn` of life remains).
- **Login limit:** `tm-user.loginThrottle.maxFailuresPerAccount`, `maxFailuresPerAddress`, `windowMinutes` (10, 10, 15). Counters in the `login_attempts` collection (TTL index, migration `0003`). 429 with `Retry-After`. The client address is `req.ip`; set `trust proxy` behind a proxy.

