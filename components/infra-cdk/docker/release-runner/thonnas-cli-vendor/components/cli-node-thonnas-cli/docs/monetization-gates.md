# Monetization gates in the CLI

The marketplace decides which monetization paths are on for you (FEAT-005): the Thonnas subscriber path (`revenue_share`) and the four paid
paths (`pay_on_install`, `subscribe_on_install`, `pay_on_deploy`, `subscribe_on_deploy`). The CLI keeps what the marketplace decided and uses it to
refuse a switched-off path early, with one plain message. The marketplace enforces every gate itself; the CLI only saves you a failed order.

## Where it is kept

`~/.thonnas/params.json`, next to the login token. It holds the registry the params were decided for and named sections; the gates are the section
`monetization_gates`: the five on/off values, when they were decided and when the CLI read them, how long they stay fresh (`refreshAfterSeconds`, 5 minutes by default, never
below 1 or above 60 minutes) and where they came from. Nothing personal is stored: no email, name, token or param. Any future flag or param delivered at
login uses a new section of the same file.

The window runs from the time the CLI read the decision, not from the marketplace's clock, so a wrong clock on either side does not make every command ask again.

- `thonnas login` replaces its own section with the decisions the marketplace sends with the login answer (a marketplace that sends none: the previous account's section is removed).
- `thonnas logout` removes the whole file. A login as another account replaces it.
- A signed-out CLI stores nothing and uses the built-in defaults.

## When it refreshes

Before `thonnas install`, and before a production `thonnas release` or `thonnas infra apply` (not a rollback or a dry run, which never wait on it), when the stored decision is older than its window, the CLI reads
`GET /api/v1/dynamic-params/decisions` once (5 second timeout, your login token, no body). If that fails the last stored values are used, and with
none stored the built-in defaults: revenue share on, the four paid paths off. A refresh never prints anything and never fails a command.
So an operator who flips a gate reaches a signed-in CLI within the window, without signing in again.

## What a refusal looks like

```
[feature_unavailable] @vendor/paid-dep@1.0.0: Paying for a package at install is not available right now. Choose a free or included package, or ask the publisher for another option.
```

- Exit code 1. Printed once. Nothing is ordered or downloaded, and a set is refused as a whole when any package of it, a dependency included, is switched off.
- `--json` writes the one error block `{ "ok": false, "error": "...", "code": 1, "reason": "feature_unavailable", "feature": "pay_on_install", "packageId": "..." }`.
- A package the project already has installed is not refused by the CLI; the marketplace answers for it. A package you own but have never installed on this machine is
  refused by the CLI while its path is off; install it again when the path is on.
- When the marketplace refuses a switched-off path that the CLI's copy still said was on (the gate was flipped inside the window), the CLI reads the gates once more,
  keeps them, and prints the refusal.
- `thonnas release` and `thonnas infra apply --env production` never refuse on their own: they act only on what the project already holds and ask the marketplace as before;
  a `403 feature_unavailable` from it stops the command with the same message and exit code 1.

## What the CLI does not do

It does not talk to the decision provider, hold a provider key, read a param, or name a Thonnas plan or its price (the marketplace's own text is shown for plan problems).

