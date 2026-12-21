// @usecase Entitlements@1.0.0
// @intent Down migration for 0001_commerce_bag_to_source_keys.js: rebuild the legacy nested bag (permissionIds, grantSources, revokedSources) from the flat per-source keys and remove the flat keys.
// LOSSY by design: `registeredFirstName` was dropped (Phase 13 Q-2) and is not restored. `permissionIds` is recomputed from the live, non-revoked grants (the stored aggregate may lag).
// Other keys of the bag stay. Same parameters as the up script (MIGRATION_DB, MIGRATION_DRY_RUN, MIGRATION_LIMIT).
const dbName = process.env.MIGRATION_DB || 'thonnas';
const dryRun = process.env.MIGRATION_DRY_RUN === '1';
const limit = process.env.MIGRATION_LIMIT ? Number(process.env.MIGRATION_LIMIT) : Infinity;
const target = db.getSiblingDB(dbName);

const decode = (enc) => Buffer.from(enc, 'base64url').toString('utf8');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const counts = { scanned: 0, restored: 0, would_restore: 0, skipped_deleted: 0, nothing_to_do: 0, changed_concurrently: 0, stopped_by_limit: false, dry_run: dryRun };

const cursor = target.users.find({ 'attributes.commerce': { $exists: true } });
while (cursor.hasNext()) {
  const user = cursor.next();
  counts.scanned += 1;
  const bag = user.attributes && user.attributes.commerce;
  if (!isObject(bag)) continue;
  if (user.deletedAt) {
    counts.skipped_deleted += 1;
    continue;
  }
  const flat = Object.keys(bag).filter((k) => /^(grant|revoked)-/.test(k));
  if (flat.length === 0) {
    counts.nothing_to_do += 1;
    continue;
  }
  if (counts.restored + counts.would_restore >= limit) {
    counts.stopped_by_limit = true;
    break;
  }
  const grantSources = {};
  const revokedSources = {};
  for (const key of flat) {
    let m = /^grant-([A-Za-z0-9_-]+)-permissions$/.exec(key);
    if (m) {
      const id = decode(m[1]);
      grantSources[id] = { permissionIds: bag[key], sku: bag[`grant-${m[1]}-sku`] };
      if (bag[`grant-${m[1]}-subscription`] !== undefined) grantSources[id].sourceSubscriptionId = bag[`grant-${m[1]}-subscription`];
      continue;
    }
    m = /^revoked-([A-Za-z0-9_-]+)$/.exec(key);
    if (m) revokedSources[decode(m[1])] = true;
  }
  const union = new Set();
  for (const [id, source] of Object.entries(grantSources)) {
    if (revokedSources[id] === true || !Array.isArray(source.permissionIds)) continue;
    for (const p of source.permissionIds) union.add(p);
  }
  const next = { permissionIds: [...union].sort((a, b) => a.localeCompare(b)), grantSources, revokedSources };
  for (const [key, value] of Object.entries(bag)) if (key !== 'permissionIds' && !/^(grant|revoked)-/.test(key)) next[key] = value;
  if (dryRun) {
    counts.would_restore += 1;
    continue;
  }
  const res = target.users.updateOne({ _id: user._id, deletedAt: { $in: [null, undefined] }, 'attributes.commerce': bag }, { $set: { 'attributes.commerce': next } });
  if (res.modifiedCount === 1) counts.restored += 1;
  else counts.changed_concurrently += 1;
}

print(`MIGRATION_RESULT ${JSON.stringify(counts)}`);

