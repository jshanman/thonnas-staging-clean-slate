## 0.1.34

- Fixed `docker-entrypoint.sh` hanging forever on a fresh database: `npx medusa db:migrate` was
  prompting interactively ("Select the tables to DELETE... Select tables to act upon") whenever
  Medusa's own bundled default modules (subscription/renewal/cancellation, not used by this
  component) declared links this project's `medusa-config.ts` never enables -- even on a
  brand-new database that never had them. With no TTY attached (every container start, local or
  ECS) that prompt hung forever and the service never became healthy. Added
  `--execute-safe-links`, which auto-approves only the non-destructive sync actions, all an
  unused-module fresh database ever needs here.

