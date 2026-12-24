# Multi-stage build for Angular application
FROM node:20-alpine AS base

# @intent Disable Husky prepare hooks in containerized npm installs
ENV HUSKY=0 \
    HUSKY_SKIP_INSTALL=1

# Set working directory
WORKDIR /app

# @intent Pin npm: npm 10.8.x (shipped in node:20-alpine) stalls forever in the reify step on this dependency tree; 10.9.2 installs it in ~25 s.
# The cache mount id is host-wide and not project-specific on purpose: the npm cache is content-addressed, so every thonnas project on this host reuses the
# same downloaded packages without any way to see or overwrite another project's files.
RUN --mount=type=cache,id=thonnas-npm-cache,target=/root/.npm,sharing=shared npm install -g npm@10.9.2

# Development stage
FROM base AS development

# @intent Provide curl for health checks and dev diagnostics inside container
RUN apk add --no-cache curl

# Copy package files first (layer caching optimization)
COPY package.json package-lock.json ./

# Install dependencies
# Use --legacy-peer-deps to handle peer dependency issues
# Use npm ci for clean install from lock file
RUN --mount=type=cache,id=thonnas-npm-cache,target=/root/.npm,sharing=shared npm ci --legacy-peer-deps

# Workaround for npm bug with optional dependencies in Alpine
# Explicitly install the rollup binary for Alpine Linux (musl)
RUN --mount=type=cache,id=thonnas-npm-cache,target=/root/.npm,sharing=shared npm install --save-optional @rollup/rollup-linux-x64-musl || true

# Copy application files
COPY ./angular.json ./angular.json
COPY ./karma.conf.js ./karma.conf.js
COPY ./playwright.config.ts ./playwright.config.ts
COPY ./tsconfig.json ./tsconfig.json
COPY ./tsconfig.app.json ./tsconfig.app.json
COPY ./tsconfig.spec.json ./tsconfig.spec.json
COPY ./e2e ./e2e
COPY ./scripts ./scripts
COPY ./src ./src

# Copy .env files for config generation at container startup
COPY .env.* ./

EXPOSE 4200

# Start development server
# npm start runs prestart hook (config:generate) automatically
CMD ["npm", "start", "--", "--host", "0.0.0.0", "--poll", "2000"]

# Build stage
FROM base AS build

# @intent BUILD_ENV drives which .env file the generator reads and which Angular configuration is used
ARG BUILD_ENV=development
ENV THONNAS_ENV=$BUILD_ENV

# Copy package files
COPY package.json package-lock.json ./

# Install dependencies (including devDependencies for build)
RUN --mount=type=cache,id=thonnas-npm-cache,target=/root/.npm,sharing=shared npm ci --legacy-peer-deps

# Copy scripts for build-time config generation
COPY ./scripts ./scripts

# Copy application files
COPY ./angular.json ./angular.json
COPY ./karma.conf.js ./karma.conf.js
COPY ./playwright.config.ts ./playwright.config.ts
COPY ./tsconfig.json ./tsconfig.json
COPY ./tsconfig.app.json ./tsconfig.app.json
COPY ./tsconfig.spec.json ./tsconfig.spec.json
COPY ./e2e ./e2e
COPY ./src ./src
COPY ./.env.* ./

# Generate module-configs.ts inside the build (same Node engine, reads .env.${THONNAS_ENV} from copied files), then build Angular.
RUN node scripts/generate-module-configs.js && \
    npx ng build --configuration="${THONNAS_ENV}"

# Production stage
FROM nginx:alpine AS production
COPY --from=build /app/dist/web-app/browser /usr/share/nginx/html
COPY nginx.conf /etc/nginx/nginx.conf
# @intent Align exposed port with nginx.conf (serves Angular bundle on 4200)
EXPOSE 4200
CMD ["nginx", "-g", "daemon off;"]

FROM production AS beta
FROM production AS release
