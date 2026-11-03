# Vet Clinic

A web system for veterinary clinics — appointment booking, patient management, and medical history.

## Quick start (demo)

Requires **Node.js 18+**. No Docker needed — uses SQLite by default.

```bash
git clone https://github.com/theoparashkevov/vet-clinic.git
cd vet-clinic
./start.sh
```

| Service | URL |
|---------|-----|
| Web app | http://localhost:3001 |
| API     | http://localhost:3000 |

The script installs dependencies, creates a local SQLite database, seeds demo data, and starts both services.

Demo doctor login credentials:

- Email: `maria.ivanova@vetclinic.com`
- Password: `demo12345`

Additional seeded accounts:

- Admin: `admin@vetclinic.com` / `admin123`
- Staff: `staff@vetclinic.com` / `demo12345`
- Client: `client@vetclinic.com` / `demo12345`

**Reset demo data at any time:**

```bash
./start.sh --reset
```

## Demo data included

- **3 doctors** — Dr. Ivanova, Dr. Dimitrov, Dr. Georgieva
- **4 owners** with **6 patients** (dogs, cats, a rabbit)
- **5 appointments today** spread across doctors
- **18 past completed appointments** with full medical records
- **2 appointments tomorrow**

## What's in the app

| Feature | Description |
|---------|-------------|
| Dashboard | Today's appointments at a glance |
| Patients | Search, create, and view patient profiles |
| Patient detail | Medical history timeline + past appointments |
| Appointments | Filter by doctor and date, status tracking |
| Booking | 3-step flow: pick doctor → available slot → patient + reason |
| Medical records | Add visit summaries, diagnoses, treatments, prescriptions |

## Packages

| Package | Stack |
|---------|-------|
| `api/` | NestJS 10 · Prisma 5 · SQLite (demo) / PostgreSQL (prod) |
| `web-new/` | Vite · React 19 · TanStack Router · shadcn/ui (Tailwind CSS) |

## Production setup (PostgreSQL)

The company deployment is Kubernetes via CI (pushes to `development` / `main`) — see [docs/ci-cd.md](docs/ci-cd.md). For a self-hosted Docker Compose stack ([docs/DEPLOY.md](docs/DEPLOY.md)):

1. Start Postgres-backed services with `docker compose -f .docker/docker-compose.yml up -d --build` (variables go in `.docker/.env`)
2. On every start the API container activates the Postgres Prisma schema and applies pending migrations (`prisma migrate deploy`); it never resets the database
3. With `SEED_ON_STARTUP=true` (the compose default) it seeds demo data into an empty database only; set it to `false` to skip
4. Log in with the same demo doctor credentials shown above after seeding
5. The Postgres container is published on `192.168.0.91:5433` to avoid conflicts with an existing local Postgres install (adjust the address in the compose file)

Local demo mode stays SQLite-first via `./start.sh`.

## Development

```bash
# Run API + web together
npm run dev

# Individual services
cd api && npm run start:dev
cd web-new && npm run dev

# Database (demo/SQLite)
npm run api:prisma:use:sqlite  # activate SQLite schema
npm run api:prisma:push    # sync schema → dev.db
npm run api:prisma:seed    # seed demo data

# Database (production/PostgreSQL)
npm run api:prisma:use:postgres
npm run api:prisma:migrate
```

API prefix: all routes are under `/v1` except `GET /health`.
