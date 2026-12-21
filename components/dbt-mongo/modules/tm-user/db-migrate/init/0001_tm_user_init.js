// @intent Initialize tm-user collections/indexes in mongo (init stage)
db = db.getSiblingDB('thonnas');

db.createCollection('users');
db.users.createIndex({ email: 1 }, { unique: true });
db.users.createIndex({ createdAt: 1 });

print('tm-user mongo init completed');


