## 0.1.0-beta.5

- Rebuilt from the merged local beta (2026-11-28). Recent changes:
  - Add marketplace docs (overview + changelog); bump to 0.1.1 for republish
  - chore: bump version to 0.1.0-beta.5 [skip cicd]
  - fix(cicd): set contributions:root so generate --check stops false-flagging staleness
  - chore(dba-clickhouse): declare bootstrapScript for infra.compute.fleet.dba release binding
  - fix(security): stop leaking the ClickHouse password into SSM/CloudTrail logs
  - fix: drop the fleet.dba strategy from beta/dev (compose-host already provides it)
  - chore: publish dba-clickhouse 0.1.0-beta.2 with the marketplace-cicd split
  - chore: add generated CI workflows and lock the cicd-github-actions dependency

