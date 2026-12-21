# Checkout UI states (Phase 8 Angular)

Phase 4 is API-only. Example shopper UI must treat these states:

## Cart (AC-4.6)

- Loading: disable add/remove until the cart `id` response returns.
- Error: show retry if create/get/add/remove fails (network).
- Empty: cart with no lines; checkout disabled.
- Mixed kind: HTTP 409 — tell the shopper to remove the other payment kind.
- Keyboard: add/remove and quantity must be operable without a pointer.

## Checkout (AC-6.7, AC-6.8)

- Loading: spinner while `POST /checkout/one-time` is in flight (distinct from a declined payment).
- Error / retry: request failure (5xx / network) is retryable. Invalid email is a field error (400), not a payment decline.
- Payment Element: card numbers are entered only in Stripe’s Payment Element. The Thonnas app never posts PAN/CVC to `/store/ecommerce`.
- Viewport: cart and checkout usable at a mobile-width browser and completable with the keyboard.

## Subscription checkout (AC-7.2)

- Loading: spinner while `POST /checkout/subscription` is in flight (distinct from a declined invoice).
- Error / retry: request failure (5xx / network) is retryable. Invalid email is a field error (400). Replay on the same cart is 409 — do not start a second payment.
- First charge failed (`invoice.payment_failed`): subscription is **not** active. Offer retry after a new cart, not a second checkout on the same cart.
- Status: `GET /status` `subscriptions[].status` is `active` | `past_due` | `canceled` | `expired` (and `incomplete` before `invoice.paid`).
- Payment Element: card numbers stay in Stripe’s element. The Thonnas app never posts PAN/CVC to `/store/ecommerce`.

## Confirmation / status (AC-10.1)

- After checkout, persist `confirmationSecret` for the session and use `GET /status` with `x-confirmation-secret`.
- Missing secret: treat as unauthorized, not an empty order list for another guest.
- Trim the status email the same way checkout stores it.

