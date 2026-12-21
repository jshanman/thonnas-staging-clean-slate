// @intent First real, permanent dbt-mongo migration (FEAT-013 Phase 4) -- proves the
// migration_command/state_* mechanism end-to-end with a generically useful, non-business
// collection (a liveness heartbeat), same role as dbt-postgres's "enable pgcrypto" migration:
// infra-level setup any consumer can rely on, not application schema this component has no
// authority to invent.
// @intent mongosh's `db.<name>` dot-notation shorthand does not resolve underscore-prefixed
// collection names (resolves to undefined) -- use db.getCollection() explicitly.
var health = db.getCollection('_thonnas_health');
health.createIndex({ _id: 1 });
health.updateOne(
  { _id: 'heartbeat' },
  { $set: { value: 1, lastMigratedAt: new Date() } },
  { upsert: true },
);

