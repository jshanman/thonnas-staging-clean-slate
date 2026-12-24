# syntax=docker/dockerfile:1
# Build context: this component. Named context `contracts-lib` is the installed
# `@thonnas/arch-thonnas` tree (`.thonnas/libs/arch-thonnas`) so package.json
# `file:../../.thonnas/libs/arch-thonnas/dist/node/0.2.2` resolves in the image.

# Development stage - Using Debian-based image for better native module compatibility
FROM node:20-slim AS development

WORKDIR /work/components/api-nest

# @intent Disable husky prepare hooks during image npm ci
ENV HUSKY=0 \
    HUSKY_SKIP_INSTALL=1 \
    NODE_OPTIONS="--max-old-space-size=768"

# @intent Installed arch lib (CJS contracts pack already shipped at dist/node/0.2.2)
COPY --from=contracts-lib . /work/.thonnas/libs/arch-thonnas

# Install build dependencies for native modules
# @intent Add curl so healthcheck commands are available in development image
RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy package files and scripts, then merge module/common fragment deps into package.json
# BEFORE installing -- modules declare their npm deps in src/modules/<name>/package.json, not
# thonnas-package.json, and only need each other fragment's own package.json (not the rest of
# src/, copied below). This must run before npm install, not as a preinstall hook: npm ci
# computes its install set from package.json up front and does not re-read it after preinstall
# mutates it. `npm install` (not `npm ci`) is required here too, since aggregate can add deps
# that aren't in package-lock.json yet -- `npm ci` hard-fails on any such mismatch.
COPY package*.json ./
COPY scripts ./scripts
COPY src/modules ./src/modules
COPY src/common/package.json ./src/common/package.json
RUN node scripts/aggregate-thonnas-npm-deps.cjs

# Install all dependencies (including dev dependencies and optional dependencies)
# @intent host-wide npm cache mount (content-addressed; shared by every thonnas project on this host)
RUN --mount=type=cache,id=thonnas-npm-cache,target=/root/.npm,sharing=shared npm install --include=optional

# Copy source code and configuration files
COPY tsconfig.json tsconfig.build.json nest-cli.json jest.config.js jest.setup.ts ./
COPY thonnas-config.json thonnas-secrets.json ./
COPY config ./config
COPY src ./src

# Build the application (this copies assets via nest-cli.json)
RUN npm run build

# Expose ports
EXPOSE 3000 9229

# Start in debug mode with file watching
WORKDIR /work/components/api-nest
CMD ["npm", "run", "start:debug"]

# Build stage for production
FROM node:20-slim AS build

WORKDIR /work/components/api-nest

ENV HUSKY=0 \
    HUSKY_SKIP_INSTALL=1

COPY --from=contracts-lib . /work/.thonnas/libs/arch-thonnas

# Install build dependencies for native modules
RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Copy package files and scripts, then merge module/common fragment deps before installing --
# see the development stage's comment for why this must run before install and why `npm install`
# (not `npm ci`) is required here.
COPY package*.json ./
COPY scripts ./scripts
COPY src/modules ./src/modules
COPY src/common/package.json ./src/common/package.json
RUN node scripts/aggregate-thonnas-npm-deps.cjs
# @intent Work around ERR_SSL_CIPHER_OPERATION_FAILED in corporate networks
RUN --mount=type=cache,id=thonnas-npm-cache,target=/root/.npm,sharing=shared npm config set strict-ssl false && \
    npm config set fetch-retries 5 && \
    npm config set fetch-retry-mintimeout 20000 && \
    npm config set fetch-timeout 120000 && \
    npm install

# Copy source code and configuration files
COPY thonnas-config.json thonnas-secrets.json ./
COPY config ./config
COPY src ./src
COPY tsconfig.json tsconfig.build.json nest-cli.json ./

# Build, prune, then materialize the thonnas-installed contracts pack into node_modules
RUN npm run build && npm prune --omit=dev && node scripts/materialize-thonnas-contracts.cjs

# Production stage
FROM node:20-slim AS production

WORKDIR /work/components/api-nest

# @intent Skip husky prepare hook when npm ci runs with --only=production
ENV HUSKY=0 \
    HUSKY_SKIP_INSTALL=1

# @intent Install curl + AWS RDS global CA for DocumentDB TLS (THONNAS_DOCUMENT_TLS)
RUN apt-get update && apt-get install -y curl ca-certificates \
    && curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem \
      -o /etc/ssl/certs/rds-global-bundle.pem \
    && rm -rf /var/lib/apt/lists/*

# @intent Trust RDS CA for Node TLS handshakes when DocumentToEcs sets TLS=true
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem

# @intent Reuse pruned node_modules and build output from the build stage
COPY --from=build /work/components/api-nest/package.json ./
COPY --from=build /work/components/api-nest/node_modules ./node_modules
COPY --from=build /work/components/api-nest/dist ./dist
COPY --from=build /work/components/api-nest/config ./config

# Create non-root user
RUN groupadd -g 1001 nodejs && \
    useradd -u 1001 -g nodejs -s /bin/bash nestjs

# Change ownership of the app directory
RUN chown -R nestjs:nodejs /work
USER nestjs

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:3000/api/v1/health || exit 1

# Start the application
CMD ["node", "dist/main.js"]

# @intent Mirror runtime environments (beta/release/prod) to the hardened production image
FROM production AS beta
FROM production AS release
FROM production AS prod

