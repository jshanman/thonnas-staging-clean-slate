// @usecase Entitlements@1.0.0
// @intent Phase 13 migration: the legacy `attributes.commerce` bag of a user (ONE nested object written by the old tm-user entitlement consumer: permissionIds, grantSources, revokedSources,
// registeredFirstName) becomes the flat per-source keys the entitlement projection writes through UserAttributesPort: `grant-<id>-permissions|sku|subscription`, `revoked-<id>` and the derived
// `permissionIds`, where <id> is the source id encoded as base64url (the real store allows only [A-Za-z0-9_-] in a name). The nested objects and `registeredFirstName` are removed.
//
// Safe by construction: one conditional update per user document (matched on the bag exactly as it was read, so a concurrent write makes the update a no-op that the next run retries);
// idempotent (a migrated user has no nested bag, so a second run changes nothing); other keys of the bag are kept as they are. A soft-deleted user keeps its bag (the port cannot reach it) but
// loses `registeredFirstName`: the delete no longer scrubs that key, so the migration is its last scrub. A user with only `permissionIds` is left alone (the projection keeps those permissions
// as the synthetic source `legacy`); when the projection ran first and seeded that `legacy` source, the real per-source keys replace it (its permissions are a subset of the converted sources,
// and a revoke of a real source must be able to remove them). A user with a stored `permissionIds` but no grant source keeps the list.
// Parameters come from the environment: MIGRATION_DB (default thonnas), MIGRATION_DRY_RUN=1 (read and count, write nothing), MIGRATION_LIMIT=<n> (stop after n migrated users: an interrupted run).
// Prints one line `MIGRATION_RESULT {...}` with the counts.
const dbName = process.env.MIGRATION_DB || 'thonnas';
const dryRun = process.env.MIGRATION_DRY_RUN === '1';
const limit = process.env.MIGRATION_LIMIT ? Number(process.env.MIGRATION_LIMIT) : Infinity;
const target = db.getSiblingDB(dbName);

const encode = (id) => Buffer.from(String(id), 'utf8').toString('base64url');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const FLAT_GRANT = /^grant-([A-Za-z0-9_-]+)-permissions$/;
const NESTED_KEYS = ['permissionIds', 'grantSources', 'revokedSources', 'registeredFirstName'];
const LEGACY = encode('legacy');

const counts = {
  scanned: 0, migrated: 0, would_migrate: 0, skipped_deleted: 0, scrubbed_deleted: 0, would_scrub_deleted: 0, permissions_only: 0, already_flat: 0,
  skipped_empty_source_id: 0, changed_concurrently: 0, stopped_by_limit: false, dry_run: dryRun,
};

const cursor = target.users.find({ 'attributes.commerce': { $exists: true } });
while (cursor.hasNext()) {
  const user = cursor.next();
  counts.scanned += 1;
  const bag = user.attributes && user.attributes.commerce;
  if (!isObject(bag)) continue;
  if (user.deletedAt) {
    // the tombstone keeps its bag, but the first name must not outlive the delete
    counts.skipped_deleted += 1;
    if (bag.registeredFirstName !== undefined) {
      if (dryRun) {
        counts.would_scrub_deleted += 1;
      } else {
        const res = target.users.updateOne(
          { _id: user._id, 'attributes.commerce.registeredFirstName': bag.registeredFirstName },
          { $unset: { 'attributes.commerce.registeredFirstName': '' } },
        );
        if (res.modifiedCount === 1) counts.scrubbed_deleted += 1;
        else counts.changed_concurrently += 1;
      }
    }
    continue;
  }
  const hasNested = isObject(bag.grantSources) || isObject(bag.revokedSources) || bag.registeredFirstName !== undefined;
  if (!hasNested) {
    if (Array.isArray(bag.permissionIds) && !Object.keys(bag).some((k) => /^(grant|revoked)-/.test(k))) counts.permissions_only += 1;
    else counts.already_flat += 1;
    continue;
  }
  if (counts.migrated + counts.would_migrate >= limit) {
    counts.stopped_by_limit = true;
    break;
  }

  // every other key of the bag stays; the nested ones are converted below
  const next = {};
  for (const [key, value] of Object.entries(bag)) if (!NESTED_KEYS.includes(key)) next[key] = value;
  const sources = isObject(bag.grantSources) ? bag.grantSources : {};
  if (Object.keys(sources).length > 0) {
    // the synthetic `legacy` source (seeded by the projection from the stored list) is replaced by the real sources
    for (const key of Object.keys(next)) if (key.startsWith(`grant-${LEGACY}-`) || key === `revoked-${LEGACY}`) delete next[key];
  }
  for (const [id, source] of Object.entries(sources)) {
    if (id === '') {
      counts.skipped_empty_source_id += 1;
      continue;
    }
    const enc = encode(id);
    next[`grant-${enc}-permissions`] = Array.isArray(source.permissionIds) ? source.permissionIds : [];
    if (typeof source.sku === 'string') next[`grant-${enc}-sku`] = source.sku;
    if (typeof source.sourceSubscriptionId === 'string') next[`grant-${enc}-subscription`] = source.sourceSubscriptionId;
  }
  const revoked = isObject(bag.revokedSources) ? bag.revokedSources : {};
  for (const id of Object.keys(revoked)) if (id !== '' && revoked[id] === true) next[`revoked-${encode(id)}`] = true;

  // the derived union over the live, non-revoked grants; with no grant source at all the stored list stays (the projection seeds it as `legacy`)
  const ids = new Set();
  let grantKeys = 0;
  for (const [key, value] of Object.entries(next)) {
    const m = FLAT_GRANT.exec(key);
    if (!m) continue;
    grantKeys += 1;
    if (next[`revoked-${m[1]}`] === true || !Array.isArray(value)) continue;
    for (const p of value) ids.add(p);
  }
  next.permissionIds = grantKeys === 0 && Array.isArray(bag.permissionIds) ? bag.permissionIds : [...ids].sort((a, b) => a.localeCompare(b));

  if (dryRun) {
    counts.would_migrate += 1;
    continue;
  }
  const res = target.users.updateOne({ _id: user._id, deletedAt: { $in: [null, undefined] }, 'attributes.commerce': bag }, { $set: { 'attributes.commerce': next } });
  if (res.modifiedCount === 1) counts.migrated += 1;
  else counts.changed_concurrently += 1;
}

print(`MIGRATION_RESULT ${JSON.stringify(counts)}`);

