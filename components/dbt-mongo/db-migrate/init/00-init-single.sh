#!/usr/bin/env bash

# @intent Bootstrap a single-node Mongo replica set. A one-node replica set (mongod started with
# --replSet, then rs.initiate() run once here) is required for MikroORM/driver transactions
# ("Transaction numbers are only allowed on a replica set member or mongos") even with only one
# node; see docs/replica-set-setup.md for the multi-node production topology this can graduate to.
set -euo pipefail

# @intent This script's entire job -- bootstrapping replica-set initiation and creating the
# admin user on a fresh, unconfigured local Mongo instance -- is meaningless (and mostly
# forbidden) against an already-provisioned managed cluster like DocumentDB, whose replica set
# and master user AWS already fully manages. It also only ever knew how to connect with plain
# --host/--username/--password flags, never DocumentDB's required TLS -- running it there
# failed outright with "Command failed: bash 00-init-single.sh" (FEAT-013 Phase 4's live
# proof). required_env's DBT_MONGO_TLS_ARGS is already the established signal for "this is a
# managed/TLS-requiring environment" (empty for local/compose); skip entirely when set rather
# than trying to retrofit this local-only bootstrap logic for a cluster AWS already manages.
if [ -n "${DBT_MONGO_TLS_ARGS:-}" ]; then
  echo "[mongo-init] DBT_MONGO_TLS_ARGS is set -- managed cluster (e.g. DocumentDB) already provisions its own replica set and master user; nothing to bootstrap here."
  exit 0
fi

MONGO_HOST="${MONGO_HOST:-dbt-mongo}"
AUTH_DB="${DBT_MONGO_AUTH_DB:-admin}"
MONGO_USER="${DBT_MONGO_USERNAME:-admin}"
MONGO_PASS="${DBT_MONGO_PASSWORD:-local-dev-password}"

MONGOSH_AUTH_ARGS=(
  --host "${MONGO_HOST}"
  --username "${MONGO_USER}"
  --password "${MONGO_PASS}"
  --authenticationDatabase "${AUTH_DB}"
)
MONGOSH_NOAUTH_ARGS=(--host "${MONGO_HOST}")

use_auth=0
attempt=0
MAX_ATTEMPTS=120

echo "[mongo-init] Waiting for ${MONGO_HOST} to accept connections..."
while [ $attempt -lt $MAX_ATTEMPTS ]; do
  attempt=$((attempt + 1))
  if mongosh "${MONGOSH_AUTH_ARGS[@]}" --quiet --eval "db.runCommand({ ping: 1 })" >/dev/null 2>&1; then
    use_auth=1
    echo "[mongo-init] Ping succeeded with auth after ${attempt} attempts"
    break
  fi
  if mongosh "${MONGOSH_NOAUTH_ARGS[@]}" --quiet --eval "db.runCommand({ ping: 1 })" >/dev/null 2>&1; then
    use_auth=0
    echo "[mongo-init] Ping succeeded without auth after ${attempt} attempts"
    break
  fi
  sleep 2
done
if [ $attempt -ge $MAX_ATTEMPTS ]; then
  echo "[mongo-init] ERROR: Mongo did not respond to ping after ${MAX_ATTEMPTS} attempts"
  exit 1
fi

# @intent rs.initiate() is a one-time, idempotent bootstrap: rs.status() throws NotYetInitialized
# (code 94) on a fresh --replSet node, so treat that specific error as "needs initiate" and any
# other outcome (already initiated, or a real connectivity error) as "leave it alone."
#
# @intent Auth can flip from disabled to enabled in the narrow window between the ping check above
# and this call (mongod finishes engaging --auth after the port opens), so re-detect the working
# auth mode immediately before each attempt instead of trusting the mode picked during the ping
# loop; retry a few times rather than failing on the first "requires authentication" surprise.
REPLICA_SET="${DBT_MONGO_REPLICA_SET:-rs0}"
echo "[mongo-init] Checking replica set status"
rs_attempt=0
RS_MAX_ATTEMPTS=10
while :; do
  rs_attempt=$((rs_attempt + 1))
  if mongosh "${MONGOSH_AUTH_ARGS[@]}" --quiet --eval "db.runCommand({ ping: 1 })" >/dev/null 2>&1; then
    PING_ARGS=("${MONGOSH_AUTH_ARGS[@]}")
  else
    PING_ARGS=("${MONGOSH_NOAUTH_ARGS[@]}")
  fi
  if mongosh "${PING_ARGS[@]}" --quiet --eval "
try {
  const status = rs.status();
  print('[mongo-init] Replica set already initiated: ' + status.set);
} catch (e) {
  if (e.codeName === 'NotYetInitialized' || (e.message && e.message.includes('no replset config'))) {
    print('[mongo-init] Initiating replica set ${REPLICA_SET}');
    rs.initiate({ _id: '${REPLICA_SET}', members: [{ _id: 0, host: '${MONGO_HOST}:27017' }] });
  } else {
    print('[mongo-init] Unexpected rs.status() error: ' + e.message);
    throw e;
  }
}
"; then
    break
  fi
  if [ $rs_attempt -ge $RS_MAX_ATTEMPTS ]; then
    echo "[mongo-init] ERROR: replica set status check failed after ${RS_MAX_ATTEMPTS} attempts"
    exit 1
  fi
  echo "[mongo-init] Retrying replica set status check (attempt ${rs_attempt}/${RS_MAX_ATTEMPTS})"
  sleep 2
done

# @intent Create admin user; tolerate existing user
echo "[mongo-init] Creating admin user if missing"
mongosh "${PING_ARGS[@]}" --quiet <<EOF
const user = "${MONGO_USER}";
const pass = "${MONGO_PASS}";
const authDb = "${AUTH_DB}";
const admin = db.getSiblingDB(authDb);
if (!admin.getUser(user)) {
  admin.createUser({ user, pwd: pass, roles: ["root"] });
}
EOF

echo "[mongo-init] Mongo initialization complete"


