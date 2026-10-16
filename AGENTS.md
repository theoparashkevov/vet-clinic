# AGENTS.md

Guidance for AI coding agents working in this repository.

## Repository overview

Monorepo for a veterinary clinic platform with two packages:

- `api/` — NestJS 10 + Prisma 5 + PostgreSQL REST API (CommonJS, `ts-node-dev` in dev)
- `web-new/` — Vite 8 + React 19 + TanStack Router (file-based routes) + TanStack Query + shadcn/ui (Tailwind CSS 4) frontend

## Commands

### Local development

```bash
# Start the database (PostgreSQL 16)
docker compose -f .docker/docker-compose.yml up -d db

# API (port 3000)
npm --workspace api run start:dev        # or: cd api && npm run start:dev

# Web (port 3001)
cd web-new && npm run dev
```

### Docker

```bash
docker compose -f .docker/docker-compose.yml up -d db    # PostgreSQL only
docker compose -f .docker/docker-compose.yml up api      # API + DB
docker compose -f .docker/docker-compose.prod.yml up     # Production stack
```

### Database (run from repo root or `api/`)

```bash
npm run api:prisma:generate        # Regenerate Prisma client after schema changes
npm run api:prisma:migrate         # Run pending migrations (dev)
npm run api:prisma:seed            # Seed the database
npm run api:prisma:use:sqlite      # Switch schema to SQLite variant (scripts/use-prisma-schema.js)
npm run api:prisma:use:postgres    # Switch back to PostgreSQL schema
```

Schema variants live in `api/prisma/`: `schema.postgres.prisma`, `schema.sqlite.prisma`, `schema.prisma` (active copy — keep it identical to the postgres variant). Baseline migration history lives in `api/prisma/migrations/` (`migrate deploy` is used in CI).

**Enum vocabulary** (Postgres enums; the app code must use exactly these values):
- `AppointmentStatus`: `scheduled | arrived | completed | cancelled | no_show | rescheduled`
- `InvoiceStatus`: `draft | sent | paid | overdue | cancelled | refunded | partially_paid`
- `PaymentMethod`: `cash | credit_card | debit_card | bank_transfer | check | insurance | online`
- `ServiceType`: `consultation | surgery | vaccination | laboratory | imaging | medication | grooming | boarding | emergency | other`

### Build

```bash
cd api && npm run build          # tsc → dist/
cd web-new && npm run build      # tsc -b && vite build
```

### Tests

```bash
npm test                       # API unit/integration tests (Jest + supertest, SQLite)
npm run test:e2e               # Playwright e2e (web-new/)
npm run playwright:install     # One-time browser install
```

The Jest suite manages its own SQLite database (`api/prisma/test.db`): global setup generates the client from `schema.sqlite.prisma` and resets the DB; global teardown regenerates the client for the active (PostgreSQL) schema. Root `lint` and `build` run the web lint and both package builds.

## Architecture

### API (`api/`)

NestJS app with:

- Global prefix `/v1` on all routes except `GET /health`
- Global `ValidationPipe` with `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`
- `PrismaModule` is global — inject `PrismaService` anywhere without re-importing
- Port from `PORT` env var, defaults to `3000`
- Auth: JWT (`@nestjs/jwt`), module at `src/auth/`; roles module at `src/roles/`
- AI integrations (Anthropic/OpenAI SDKs) under `src/ai/`
- Module layout follows NestJS conventions: each domain has its own module, controller, service, and DTOs

Domain modules under `api/src/`: `owners`, `patients`, `appointments`, `medical-records`, `medical-records`/`patient-clinical`, `lab-results`, `labs`, `prescriptions`, `vaccinations`, `weight`, `invoices`, `tasks`, `reminders`, `notifications`, `sms`, `users`, `roles`, `auth`, `settings`, `audit-log`, `analytics`, `photos`, `import`, `demo`, `client`, `bot`, `logger`.

### Web (`web-new/`)

Vite + React SPA. Routes are file-based via TanStack Router (`src/routes/`, tree generated in `src/routeTree.gen.ts` — do not edit by hand). Data fetching uses TanStack Query through `src/lib/api.ts` (`fetchWithAuth`).

- API calls proxied through the Vite dev server (`/v1` → `http://localhost:3000`); `VITE_API_URL` is used for production builds
- UI: shadcn/ui (Radix primitives + Tailwind 4). MCP server `shadcn` is configured in `.mcp.json` for adding components
- State: zustand stores in `src/stores/`
- Auth: JWT in `localStorage`; authenticated layout guard wraps protected routes
- Toasts via `sonner`; dates via `date-fns`; animations via `framer-motion`

### Database

PostgreSQL 16 via Prisma 5 (SQLite variant available for local dev). Schema at `api/prisma/schema.prisma`.

Foreign key deletes use `RESTRICT` (cannot delete a parent while children exist).

Connection string: `DATABASE_URL=postgresql://vet:vet@localhost:5432/vet?schema=public` (localhost for local dev, `db` hostname inside Docker).

## Branching strategy

```
feat|fix|docs/<topic> ──PR──▶ development ──PR──▶ main
```

- `main` is the production branch; `development` is the integration branch (set as default PR target).
- Every change reaches `main` only via a PR from `development`; feature work is never committed directly to either.
- Branch naming: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`.
- PRs to `development` and `main` both run CI (`ci.yml`, `e2e.yml`, `playwright.yml` trigger on both branches).

## CI

Forgejo Actions workflow at `.forgejo/workflows/ci.yml` (runner: `docker`):

- `test-web` — installs and builds `web-new/` (the build is the gate; no unit tests yet)
- `test-api` — Jest suite against a real Postgres 16 service (`vet_test` DB), after `prisma migrate deploy`
- `build-and-push` — builds the `api/` and `web-new/` Docker images, gated on both test jobs; pushes to `harbor.internal.binary-rise/library/vet-clinic-{api,web}:<sha>` on branch pushes only (PRs build as a gate, no registry access)

Triggers: pushes and PRs to `development` and `main`. Deploy jobs are intentionally absent until k8s manifests exist.

## Environment variables

| Variable | Where | Default |
|---|---|---|
| `DATABASE_URL` | `api/` | see `api/.env.example` |
| `PORT` | `api/` | `3000` |
| `NODE_ENV` | `api/` | — |
| `VITE_API_URL` | `web-new/` | `http://localhost:3000` |

Copy `api/.env.example` → `api/.env` before running locally.

## Conventions

- TypeScript strict; frontend uses `type: "module"`, API uses CommonJS
- Match existing NestJS module structure when adding API domains
- Run `npm run api:prisma:generate` after any schema change before running the API
