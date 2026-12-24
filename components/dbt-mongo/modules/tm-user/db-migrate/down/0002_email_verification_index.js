// @usecase EmailVerification@1.0.0
// @intent Down migration for 0002_email_verification_index.js: drop the token hash index.
db = db.getSiblingDB('thonnas');

try {
  db.users.dropIndex('users_email_verification_token_hash');
} catch (e) {
  // already gone
}

print('tm-user email verification index down completed');

