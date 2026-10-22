# API image (NestJS + Prisma). Built by CI with `docker build -f api/Dockerfile api`,
# so the build context is the api/ package directory and every COPY source below is
# relative to api/, not to the repo root.
#
# Single stage on purpose: the running container needs the dev toolchain anyway.
# entrypoint.sh runs `prisma migrate deploy` (prisma CLI, a devDependency) and, on an
# empty database, the TypeScript seed through ts-node (also devDependencies, plus src/
# because the seed imports src/auth/*). A slim runtime stage would have to re-add all of
# that, so it would save little and add a second place where versions can drift.
FROM node:22-alpine
WORKDIR /app

# openssl: Prisma's query/schema engines link against it on Alpine (musl).
# tini:    PID 1 must forward SIGTERM. Node running as PID 1 has no default signal
#          handlers, so without an init the pod ignores SIGTERM and Kubernetes waits out
#          the whole grace period before SIGKILL on every rollout.
# su-exec: lets entrypoint.sh fix the uploads volume ownership as root and then drop to
#          the unprivileged `node` user for migrations, seed and the app itself.
RUN apk add --no-cache openssl tini su-exec

# Dependency install, cached on package.json alone.
#
# Why `npm install` and not `npm ci`: api/ is an npm workspace and has no lockfile of its
# own. The only package-lock.json lives at the repo root, which is outside this build
# context (CI builds with context = api/, and that command is part of the deploy
# contract). `npm ci` refuses to run without a lockfile, so the install resolves the
# semver ranges in api/package.json instead. The trade-off is that a new upstream minor
# or patch release can land in the image before it lands in the root lockfile; that is
# contained because (1) the build below fails on any TypeScript error, and (2) CI runs the
# API test suite before this image is built and pushed. Making the image byte-for-byte
# reproducible means either committing an api-only lockfile or switching the build
# context to the repo root and running `npm ci --workspace api`.
#
# --include=dev is explicit because the prisma CLI, ts-node and typescript are needed at
# build time AND at runtime, even when NODE_ENV=production is set in the environment.
COPY package.json ./
RUN npm install --include=dev --no-audit --no-fund \
    && npm cache clean --force

COPY tsconfig.json ./
COPY scripts ./scripts
COPY prisma ./prisma
# The repo keeps several schema variants; the image is PostgreSQL-only, so activate that
# variant before generating the client (entrypoint.sh re-activates it at startup too).
RUN node scripts/use-prisma-schema.js postgres && npx prisma generate

COPY src ./src
# No `|| true` / `; exit 0` here: a TypeScript error must fail the image build instead of
# shipping a half-compiled dist/ that crashes at runtime.
RUN npm run build

COPY entrypoint.sh ./entrypoint.sh
# uploads/ is where PhotosService writes (./uploads relative to /app) and what main.ts
# serves at /uploads. In Kubernetes a PVC is mounted over it; creating it here keeps the
# image usable without a volume. The node user must be able to rewrite
# prisma/schema.prisma (entrypoint activates the postgres variant) and write uploads/.
RUN chmod +x entrypoint.sh \
    && mkdir -p uploads \
    && chown -R node:node uploads prisma

ENV NODE_ENV=production
EXPOSE 3000
# The image starts as root only so entrypoint.sh can chown a freshly provisioned uploads
# volume (often root-owned); it then re-execs itself as `node`. If the pod already runs
# as a non-root UID, that step is skipped (the volume then needs an fsGroup).
ENTRYPOINT ["/sbin/tini", "--", "./entrypoint.sh"]
