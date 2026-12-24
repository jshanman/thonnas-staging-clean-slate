# @intent Generic release-runner image: thonnas CLI (baked in at a pinned version, not
# installed fresh on every dispatch -- the first live re-proof measured ~4 minutes of real,
# wasted latency on a fresh install per RunTask invocation) + git (to clone the deploying
# project at its own ref) + psql for Postgres-shaped releaseCommand/seedCommand/
# rollbackCommand dispatch, and mongosh for Mongo-shaped dispatch (FEAT-013 Phase 4's live
# DocumentDB proof found `mongosh: not found` -- Alpine has no `apk` package for it, so it's
# installed via npm instead, same as the thonnas CLI itself below). Generalizes
# dbt-postgres/Dockerfile.init so any binding type can reuse this one image rather than each
# component shipping its own init image (FEAT-013 Phase 3.5, Section 26.7's 1st open question;
# CLI baking and git clone added in Phase 3.6, Section 26.8; mongosh added in Phase 4).
FROM node:22-alpine
RUN apk add --no-cache postgresql-client bash curl git
# @intent `npm install -g` leaves mongosh's own `tar` dependency (needed by its nested
# @mongosh/snippet-manager) unresolved -- confirmed live: without this, `mongosh --version`
# fails with "Cannot find module 'tar'" even though snippet-manager declares it correctly;
# installing `tar` alongside, in the same global install, is what actually makes npm place it
# where node's module resolution finds it.
RUN npm install -g tar@^8 mongosh && mongosh --version
# @intent DocumentDB enforces TLS by default; mongosh needs the real AWS CA bundle to verify
# the server cert (FEAT-013 Phase 4's live proof hit a silent 30s connection timeout without
# this -- no TLS handshake, no clear error, just MongoServerSelectionError). Baked into the
# image at a fixed path so dbt-mongo's own thonnas-db.json commands can reference it directly
# via a plain env var (DBT_MONGO_TLS_ARGS) without the project needing to distribute the cert.
RUN curl -fsSL -o /etc/ssl/certs/rds-combined-ca-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
# @intent STOPGAP (FEAT-013 Phase 3.6): thonnas-cli's own install-beta/S3 distribution has been
# unable to publish a new version since ~2026-10-13 -- its CI pipeline's artifact-upload step
# hits "Artifact storage quota has been hit" on every run, and deleting the old artifacts did
# not take effect immediately (GitHub recalculates usage on a 6-12h cycle, confirmed live: a
# fresh CI dispatch after the delete still failed the same way). 0.3.1 (the last version
# confirmed actually downloadable) predates two real fixes this phase's live re-proof needed:
# `thonnas lib ci` itself (0.3.1) and the managed-connection secret-export fallback this phase
# added to thonnas-cli (committed to thonnas-cli's `beta` branch at the pinned commit below,
# tagged 0.6.0-beta.3, but not yet downloadable). Building directly from a vendored source
# snapshot sidesteps the broken distribution channel entirely for this image.
# @intent REVERT once install-beta/S3 is confirmed working again for a version >= this pin:
# replace this block with `ARG THONNAS_CLI_VERSION=<version>` + the curl|bash install (see git
# history for the exact prior form) and delete thonnas-cli-vendor/.
ARG THONNAS_CLI_GIT_REF=76075cb72f0cdbe5cb6fb1f8744919a39da57110
# @intent Keep the source tree in place -- `npm install -g .` on a local path installs a
# SYMLINK back to it (confirmed live), not a copy; deleting it afterward breaks `thonnas`
# entirely. This matches how install-beta.sh's own Linux/macOS path behaves too (extracts to
# a kept directory, never deletes it after npm link).
COPY thonnas-cli-vendor/components/cli-node-thonnas-cli /opt/thonnas-cli
# @intent `npm install`, not `npm ci` -- infra-cdk's own component build drops any nested
# package-lock.json not declared in ITS OWN thonnas.lock_files (confirmed live: "Skipping
# lockfile not declared..."), so the vendored tree's lockfile never survives install. The
# vendored source is already an exact pinned snapshot; `npm install` resolving from
# package.json alone loses nothing meaningful here.
RUN cd /opt/thonnas-cli \
  && npm install \
  && npm run build \
  && npm install -g . \
  && thonnas --version
ENV PATH="/usr/bin:/usr/local/bin:${PATH}"
WORKDIR /workspace
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
ENTRYPOINT ["/entrypoint.sh"]
# @intent Never actually runs -- RunTask always overrides the container command with the real
# releaseCommand/seedCommand/rollbackCommand string.
CMD ["true"]

