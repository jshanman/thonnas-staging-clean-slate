# infra-docker 0.2.0-beta.37

## Fixed
- Republished to carry forward the FEAT-018 phase 4/5 secret-injection feature
  (`scripts/lib/secrets-compose.ts`, `scripts/lib/with-secrets.js`,
  `writeGeneratedSecretsCompose` in `scripts/e2e-build.ts`) that was committed
  to source at 0.2.0-beta.32 but was missing from every published version
  through 0.2.0-beta.36 — leaving local `thonnas start` unable to inject any
  OS-keychain-backed secret into the Docker Compose stack (containers that
  read `SECRET__*` env vars failed with "unbound variable").

