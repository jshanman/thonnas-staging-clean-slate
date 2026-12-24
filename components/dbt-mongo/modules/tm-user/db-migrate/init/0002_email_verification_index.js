// @usecase EmailVerification@1.0.0
// @intent Phase 7 (US-62): the public verify route finds a user by the hash of the emailed token, so the hash needs an index.
// Unique among string values only, so users without a token (missing or null) never collide. The filter is `$gt: ''` and not
// `$type: 'string'` on purpose: with $type the query planner cannot use the index for `{hash: 'x'}` (measured: COLLSCAN),
// with $gt it does (IXSCAN). Safe to run twice; an index of the same name with another definition is replaced.
db = db.getSiblingDB('thonnas');

try {
  db.createCollection('users');
} catch (e) {
  // already there (a running stack): the index below is all that is needed
}
const wanted = { emailVerificationTokenHash: { $gt: '' } };
const existing = db.users.getIndexes().find((i) => i.name === 'users_email_verification_token_hash');
if (existing && JSON.stringify(existing.partialFilterExpression) !== JSON.stringify(wanted)) {
  db.users.dropIndex('users_email_verification_token_hash');
}
db.users.createIndex(
  { emailVerificationTokenHash: 1 },
  { name: 'users_email_verification_token_hash', unique: true, partialFilterExpression: wanted },
);

print('tm-user email verification index completed');

