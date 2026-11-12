# Production image for the API.
#
# The build stage is also the runtime stage. pnpm's isolated node_modules and
# Prisma's generated client do not survive `pnpm deploy --prod` (the client is
# written into the store by `prisma generate` and a prod deploy re-creates the
# package without it), so a slimmer image would either crash on boot or need a
# second generate step with dev dependencies present anyway. Shipping the built
# workspace trades image size for a runtime that is exactly what was compiled.
#
# Size optimisation is tracked in docs/phase-reports/phase-6.md; the short
# version is `pnpm deploy` plus an explicit post-deploy `prisma generate`.

FROM node:24-bookworm-slim AS build
# Install pnpm at build time. `corepack enable` alone made the first `pnpm`
# invocation inside a container download the binary from the network — banned at
# runtime (and broken on an offline host). The runtime stage inherits this.
RUN npm install -g pnpm@12.18.0 && pnpm --version

WORKDIR /app

# Manifests first: the dependency layer is reused until a package.json changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json .npmrc ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/sdk/package.json packages/sdk/
COPY packages/templates/package.json packages/templates/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps/api ./apps/api
# Needed by the one-shot `stalwart-init` service (compose profile `tools`).
COPY infra/scripts/stalwart-configure.mjs ./infra/scripts/stalwart-configure.mjs

RUN pnpm --filter @samail/api db:generate \
 && pnpm exec turbo run build --filter=@samail/api...

FROM build AS runtime
ENV NODE_ENV=production

# No apt-get and no useradd: Debian mirrors are not guaranteed to be reachable
# from the build host, and the official Node image already ships a non-root
# `node` user (uid 1000) that owns nothing but can read the built tree.
# Prisma's engines are statically linked, so the openssl package is not needed.
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Schema migrations are applied by the `migrate` service, which runs this image
# with `pnpm --filter @samail/api db:deploy` (see infra/docker-compose.prod.yml).
CMD ["node", "apps/api/dist/main.js"]
