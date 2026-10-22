#!/bin/sh
# Container startup for the API: prepare the database, then hand over to the app.
#
# Runs on EVERY start (first deploy, redeploys, pod restarts), so each step must be
# safe to repeat and must never destroy data:
#   1. activate the PostgreSQL Prisma schema variant
#   2. wait until the database accepts connections
#   3. `prisma migrate deploy` - applies only migrations not yet recorded in
#      _prisma_migrations. Never `db push` / `--force-reset`: those rebuild the schema
#      from scratch and wipe every row.
#   4. if SEED_ON_STARTUP=true, run the demo seed ONLY when the User table is empty,
#      i.e. on a brand-new database. The seed is not idempotent (most of it is plain
#      create()), so re-running it on every restart would duplicate the demo data.
#   5. exec the app so it receives signals directly (tini is PID 1, see Dockerfile).
set -eu

cd /app

# Started as root: make sure the uploads directory is writable by `node` (a freshly
# provisioned volume mounted over /app/uploads is usually root-owned), then re-run this
# script unprivileged. Not recursive on purpose: files the app wrote are already owned by
# node, and walking a large photo volume on every start would slow down every rollout.
if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/uploads
  chown node:node /app/uploads
  exec su-exec node "$0" "$@"
fi

# su-exec keeps root's HOME; give npm/prisma a writable one. Call the locally installed
# CLIs directly rather than through npx so nothing is ever fetched from the network.
export HOME=/home/node
export PATH="/app/node_modules/.bin:$PATH"

echo "[entrypoint] Activating postgres schema..."
node scripts/use-prisma-schema.js postgres

# The database may still be starting (in Kubernetes the db StatefulSet and the api
# Deployment come up in parallel). Waiting here gives a clear log line instead of a
# CrashLoopBackOff with an opaque Prisma P1001 error.
echo "[entrypoint] Waiting for the database..."
attempt=0
until node -e '
  const { PrismaClient } = require("@prisma/client");
  const prisma = new PrismaClient();
  prisma.$queryRaw`SELECT 1`
    .then(() => prisma.$disconnect())
    .catch(() => prisma.$disconnect().finally(() => process.exit(1)));
' 2>/dev/null; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "[entrypoint] Database still unreachable after $attempt attempts, giving up." >&2
    exit 1
  fi
  echo "[entrypoint] Database not ready yet (attempt $attempt/30), retrying in 2s..."
  sleep 2
done

echo "[entrypoint] Applying migrations (prisma migrate deploy)..."
prisma migrate deploy

if [ "${SEED_ON_STARTUP:-false}" = "true" ]; then
  # Exit codes, not stdout parsing, carry the answer: 0 = no users (seed),
  # 10 = users exist (skip), anything else = the check itself failed, in which case we
  # stop rather than guess - seeding blindly could duplicate data.
  set +e
  node -e '
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();
    prisma.user.count()
      .then(async (count) => { await prisma.$disconnect(); process.exit(count === 0 ? 0 : 10); })
      .catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
  '
  status=$?
  set -e
  case "$status" in
    0)
      echo "[entrypoint] Database has no users: seeding demo data..."
      ts-node --transpile-only --project tsconfig.json prisma/seed.ts
      ;;
    10)
      echo "[entrypoint] Database already has users: skipping seed."
      ;;
    *)
      echo "[entrypoint] Could not check for existing users (exit $status), aborting." >&2
      exit "$status"
      ;;
  esac
else
  echo "[entrypoint] SEED_ON_STARTUP is not 'true': skipping seed."
fi

echo "[entrypoint] Starting API..."
exec node dist/main.js
