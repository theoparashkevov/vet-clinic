# AGENTS.md

Guidance for AI coding agents working in this repository.

## Repository overview

Monorepo (npm workspaces) for a veterinary clinic platform:

| Path | What |
|---|---|
| `api/` | NestJS 10 + Prisma 5 + PostgreSQL REST API (CommonJS, `ts-node-dev` in dev) |
| `web-new/` | Vite 8 + React 19 + TanStack Router (file-based routes) + TanStack Query + shadcn/ui (Tailwind CSS 4) SPA |
| `k8s/` | Kustomize manifests: `base/`, `overlays/{development,production}/`, `bootstrap/deployer-role.yaml` |
| `.forgejo/workflows/ci.yml` | The only CI/CD workflow (test → build/push → deploy) |
| `.docker/` | Docker Compose stacks (`docker-compose.yml`, `docker-compose.prod.yml`) |
| `docs/` | `ci-cd.md` (pipeline + deployment process), `DEPLOY.md` (Compose), ADRs, tech specs |

## Branching strategy

```
development ──branch──▶ feature/<topic> ──PR──▶ development ──PR──▶ main
```

- `main` is production; `development` is the integration branch and the default PR target.
- Every new branch is created from the latest `development`, never from `main`:
  ```bash
  git fetch origin
  git switch -c feature/<topic> origin/development
  ```
- Branch names: `feature/<topic>` for features. Non-feature work uses `fix/<topic>`, `docs/<topic>` or `chore/<topic>` and follows exactly the same flow.
- Each step is a PR: `feature/<topic>` → `development`, then a release PR `development` → `main`. Never commit or push directly to `development` or `main`, never open a PR from a work branch into `main`, and there is no hotfix shortcut — fixes go through `development` too.
- Merging into `development` deploys the development environment; merging the release PR into `main` deploys production (see CI/CD below). PRs themselves only test and build.
- Keep a work branch current by rebasing on or merging `origin/development`, not `main`.

## Commands

### Local development

```bash
docker compose -f .docker/docker-compose.yml up -d db   # PostgreSQL 16
npm run dev                                              # api (3000) + web (3001) via concurrently
# or separately:
npm --workspace api run start:dev
cd web-new && npm run dev                                # Vite proxies /v1 → http://localhost:3000
```

Copy `api/.env.example` → `api/.env` and point `DATABASE_URL` at Postgres (the active Prisma schema is PostgreSQL; the example's SQLite URL only works after `npm run api:prisma:use:sqlite`).

### Database (repo root)

```bash
npm run api:prisma:generate        # Regenerate the client after schema changes
npm run api:prisma:migrate:deploy  # Apply committed migrations
npm run api:prisma:seed            # Seed demo data (NOT idempotent — empty DB only)
npm run api:prisma:use:sqlite      # Switch the active schema to SQLite (api/scripts/use-prisma-schema.js)
npm run api:prisma:use:postgres    # Switch back to PostgreSQL
```

- Schema variants in `api/prisma/`: `schema.postgres.prisma`, `schema.sqlite.prisma`, and `schema.prisma` (active copy — keep it identical to the postgres variant). Mirror every change in the SQLite variant; the Jest suite runs on it.
- Schema changes ship as committed migrations in `api/prisma/migrations/`: `cd api && npx prisma migrate dev --name <change>` against a local Postgres, then commit the migration directory with the schema files. Never rely on `db push` (`npm run api:prisma:migrate` always names the migration `init` — prefer the explicit command).

**Enum vocabulary** (Postgres enums; app code must use exactly these values):
- `AppointmentStatus`: `scheduled | arrived | completed | cancelled | no_show | rescheduled`
- `AppointmentRequestStatus`: `pending | approved | declined | cancelled`
- `InvoiceStatus`: `draft | sent | paid | overdue | cancelled | refunded | partially_paid`
- `PaymentMethod`: `cash | credit_card | debit_card | bank_transfer | check | insurance | online`
- `ServiceType`: `consultation | surgery | vaccination | laboratory | imaging | medication | grooming | boarding | emergency | other`

### Build, lint, test

```bash
npm run build                  # api (tsc → dist/) + web-new (tsc -b && vite build)
npm run lint                   # web-new ESLint
npm test                       # API Jest + supertest suite (SQLite)
npm run test:e2e               # Playwright e2e (web-new/e2e)
npm run playwright:install     # One-time browser install
```

The Jest suite manages its own SQLite database (`api/prisma/test.db`): global setup generates the client from `schema.sqlite.prisma` and resets the DB; global teardown regenerates the client for the active (PostgreSQL) schema.

### Docker

```bash
docker compose -f .docker/docker-compose.yml up -d db    # PostgreSQL only
docker compose -f .docker/docker-compose.yml up api      # API + DB
docker compose -f .docker/docker-compose.yml up          # Full stack (service web-new)
docker compose -f .docker/docker-compose.prod.yml up -d  # Production-style stack (service web)
```

- Compose reads `.docker/.env`, not the repo root. Ports are published on `192.168.0.91`: db `5433` (prod `5432`), api `3000`, web `8089` (prod `3001`).
- Images: `api/Dockerfile` (context `api/`) and `web-new/Dockerfile` (context `web-new/`, nginx). The web nginx proxies `/v1` and `/uploads` to `$API_UPSTREAM` (default `api:3000`).
- The api container's `entrypoint.sh` waits for Postgres, runs `prisma migrate deploy`, and — only when `SEED_ON_STARTUP=true` and the database has no users — runs the seed. It never resets data. Both compose files default `SEED_ON_STARTUP` to `true`; set it to `false` for real data.

## Architecture

### API (`api/`)

- Global prefix `/v1` on all routes except `GET /health` (process-only; does not check the DB)
- Global `ValidationPipe` with `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`
- `PrismaModule` is global — inject `PrismaService` anywhere without re-importing
- Auth: JWT (`@nestjs/jwt`) in `src/auth/`; roles in `src/roles/`
- Photo uploads are written to `./uploads` (`/app/uploads` in the container, a PVC in Kubernetes) and served at `/uploads`
- AI integrations (Anthropic/OpenAI SDKs) under `src/ai/`
- NestJS conventions: each domain has its own module, controller, service, and DTOs

Domain modules under `api/src/`: `owners`, `patients`, `appointments`, `medical-records`, `patient-alerts` (per-patient alerts/vaccinations/weight history under `/patients/:patientId`), `lab-results` (lab results under `/lab-results`, `/lab-panels`, `/patients`), `lab-catalog` (lab panels/tests catalog under `/labs`), `prescriptions`, `vaccinations`, `weight-records` (weight records under `/weight-records`), `invoices`, `tasks`, `reminders`, `notifications`, `sms`, `users`, `roles`, `auth`, `settings`, `audit-log`, `analytics`, `photos`, `import`, `demo`, `client-portal` (pet-owner self-service under `/client`: pets, appointments, and persisted `AppointmentRequest` rows staff review), `bot`, `logger`.

### Web (`web-new/`)

- File-based routes in `src/routes/`; `src/routeTree.gen.ts` is generated — do not edit by hand
- Two authenticated areas: staff routes under `_authenticated` (dashboard shell) and the client portal under `_portal` (`/portal`: pets, pet detail, appointments, appointment requests). `src/lib/roles.ts` decides the home route — client-only users land on `/portal` and are redirected away from staff routes, staff are redirected away from `/portal`
- Data fetching via TanStack Query through `src/lib/api.ts` (`fetchWithAuth`); API base is `VITE_API_URL` (build time), empty = same-origin `/v1`, which is how the images are built
- UI: shadcn/ui (Radix + Tailwind 4); the `shadcn` MCP server in `.mcp.json` adds components
- State: zustand stores in `src/stores/`; auth JWT in `localStorage` behind an authenticated layout guard
- Toasts via `sonner`; dates via native `toLocaleDateString`/`toLocaleString` (`date-fns` is not installed); animations via `framer-motion`

### Database

PostgreSQL 16 via Prisma 5. Foreign key deletes use `RESTRICT` (a parent cannot be deleted while children exist). Connection string host: `localhost` locally, `db` in Compose, `vet-clinic-db` in Kubernetes.

## CI/CD

`.forgejo/workflows/ci.yml` (runner `docker`) and its process doc `docs/ci-cd.md` are written to agree — change them together. Triggers: pushes and PRs to `development` and `main`.

| Job | Runs on | What |
|---|---|---|
| `test-web` | PRs + pushes | `npm ci` + `npm run build` in `web-new/` (the build is the gate; no unit tests yet) |
| `test-api` | PRs + pushes | `prisma migrate deploy` on a Postgres 16 service (proves migrations apply), `tsc --noEmit`, Jest (SQLite) |
| `build-and-push` | PRs + pushes | Builds both images; on pushes only, pushes `harbor.internal.binary-rise/library/vet-clinic-{api,web}:<sha>` |
| `deploy-development` | push to `development` | `kubectl apply -k k8s/overlays/development` → namespace `development`, host `vet-clinic.development.binary-rise` |
| `deploy-production` | push to `main` | `kubectl apply -k k8s/overlays/production` → namespace `production` (host is still a placeholder) |

## Deployment (Kubernetes)

Details — prerequisites, Forgejo secrets, first deploy, rollback, troubleshooting — are in `docs/ci-cd.md`.

- The `development` and `production` namespaces are shared with other apps (binary-rise-website owns `api`, `web`, `db`, `db-pvc` and the `app=api|web|db` labels there). `k8s/base` sets `namePrefix: vet-clinic-` and labels everything `app.kubernetes.io/part-of: vet-clinic`. Never use bare `api`/`web`/`db` names in manifests, kubectl commands or URLs; strings kustomize cannot rewrite (pod labels, `API_UPSTREAM`, the `vet-clinic-db` host in `DATABASE_URL`, rollout targets in `ci.yml`) are written with the prefixed name.
- Objects: Deployments `vet-clinic-api` (Recreate, uploads PVC) and `vet-clinic-web`, StatefulSet `vet-clinic-db`, PVCs `vet-clinic-db-pvc` / `vet-clinic-api-uploads`, Ingress `vet-clinic-ingress` (`/v1`, `/uploads` → api:3000; `/` → web:80; no TLS in-cluster).
- Image tags: overlays carry the literal `newTag: IMAGE_TAG`, which the deploy job replaces with the commit sha — keep it.
- `vet-clinic-secrets` and `harbor-registry` are created by the pipeline from Forgejo repo secrets and are never committed. Non-secret settings come from each overlay's `vet-clinic-config` ConfigMap generator (`SEED_ON_STARTUP` is `true` in development, `false` in production).
- The deployer service account has no delete permission; removing objects is a manual admin task.

## Environment variables

| Variable | Where | Default / notes |
|---|---|---|
| `DATABASE_URL` | api | see `api/.env.example`; built by CI in Kubernetes |
| `PORT` | api | `3000` |
| `NODE_ENV` | api | `production` in the image |
| `JWT_SECRET` | api | dev fallback; required when `NODE_ENV=production` |
| `JWT_EXPIRES_IN` | api | `8h` |
| `SETTINGS_ENCRYPTION_KEY` | api | dev fallback; never change after first deploy (encrypts stored settings) |
| `CORS_ORIGIN` | api | `http://localhost:3001,http://localhost:3000` (comma-separated) |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER` | api | optional; empty = SMS logged to console |
| `CLINIC_NAME` / `CLINIC_PHONE` | api | used in SMS and notifications |
| `DEMO_MODE` (+ `DEMO_*` limits) | api | `false` |
| `SEED_ON_STARTUP` | api container (`entrypoint.sh`) | `false` in the image; Compose and k8s development `true` |
| `API_UPSTREAM` | web container (nginx) | `api:3000`; `vet-clinic-api:3000` in Kubernetes |
| `VITE_API_URL` | web-new (build time) | empty = same-origin `/v1`; unset in the images |

## Conventions

- TypeScript strict; `web-new` is ESM (`type: "module"`), `api` is CommonJS
- Match the existing NestJS module structure when adding API domains
- Run `npm run api:prisma:generate` after any schema change before running the API
- If you change something this file, `docs/ci-cd.md`, `ci.yml` or `k8s/` documents, update the others to match
