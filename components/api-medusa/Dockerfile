# syntax=docker/dockerfile:1
# @intent Run official Medusa v2 on Node 20 and expose 9000.
# Named context `contracts-lib` is the installed `@thonnas/arch-thonnas` tree.
FROM node:20-bookworm-slim

WORKDIR /server

# Copy package files and scripts, then merge module fragment deps into package.json BEFORE
# installing -- modules declare their npm deps in src/modules/<name>/package.json, not
# thonnas-package.json, and only need each other fragment's own package.json (not the rest of
# src/, copied below). This must run before install, not as a preinstall hook: a lockfile-based
# install computes its set from package.json up front and does not re-read it after preinstall
# mutates it. `npm install` (not `npm ci`) is required here too, since aggregate can add deps
# that aren't in package-lock.json yet -- `npm ci` hard-fails on any such mismatch.
COPY package.json package-lock.json* ./
COPY scripts ./scripts
COPY src/modules ./src/modules
RUN node scripts/aggregate-thonnas-npm-deps.cjs
RUN npm install

# @intent Bind `@thonnas/contracts` for tm-events-sns typecheck and runtime
# the version directory changes with every arch-thonnas upgrade; the installed lib must hold exactly one (a second one would be merged silently, so the build stops)
COPY --from=contracts-lib dist/node /tmp/contracts-versions
RUN set -e; n=$(ls /tmp/contracts-versions | wc -l); if [ "$n" != "1" ]; then echo "expected exactly one version directory in the contracts lib, found $n" >&2; exit 1; fi; rm -rf /server/node_modules/@thonnas/contracts; mkdir -p /server/node_modules/@thonnas/contracts; cp -r /tmp/contracts-versions/*/. /server/node_modules/@thonnas/contracts/; rm -rf /tmp/contracts-versions

COPY . .
# @intent Trust RDS CA so sslmode=require works against staging/production Postgres
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem \
      -o /etc/ssl/certs/rds-global-bundle.pem \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
# A Windows checkout (core.autocrlf=true) turns the entrypoint into CRLF, which makes the shebang unusable.
RUN sed -i 's/\r$//' docker-entrypoint.sh && chmod +x docker-entrypoint.sh && npx medusa build && node scripts/copy-compiled-js-to-src.cjs

EXPOSE 9000

ENTRYPOINT ["./docker-entrypoint.sh"]


