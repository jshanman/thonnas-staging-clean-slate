## 0.1.0-beta.7

- CI no longer runs `scripts/bootstrap-clickhouse.sh` as a deploy step. That script runs on the fleet host, where `infra apply` (the DbaFleet stack) creates the secret and injects `THONNAS_DBA_FLEET_SECRET_ARN` into the host's user-data; on a CI runner it could only fail. The bootstrap stays declared as `bootstrapScript` in `thonnas-infra.json`.
- Stage and role guidance moved from `docs/thonnas-prompts/` to the top-level `sdlc/` folder.

