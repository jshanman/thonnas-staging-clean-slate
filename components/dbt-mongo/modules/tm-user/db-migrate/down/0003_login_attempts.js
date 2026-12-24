// @intent Undo 0003: drop the failed-login counters.
db = db.getSiblingDB('thonnas');
db.login_attempts.drop();
print('tm-user login attempts removed');

