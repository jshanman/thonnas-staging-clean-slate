// @intent FEAT-008 US-12: failed-login counters of tm-user (one row per account hash or client address and window).
// Unique key; a TTL index removes rows after expireAt. Safe to run twice.
db = db.getSiblingDB('thonnas');

try {
  db.createCollection('login_attempts');
} catch (e) {
  // already there (a running stack): the indexes below are all that is needed
}
db.login_attempts.createIndex({ key: 1 }, { name: 'login_attempts_key', unique: true });
db.login_attempts.createIndex({ expireAt: 1 }, { name: 'login_attempts_expire_at', expireAfterSeconds: 0 });

print('tm-user login attempts indexes completed');

