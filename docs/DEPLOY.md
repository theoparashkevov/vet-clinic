# Vet Clinic Deployment Guide

> **The primary deployment path is now Kubernetes via CI**: pushes to `development` /
> `main` build the images and deploy them to the company cluster. See
> [ci-cd.md](ci-cd.md). This guide covers the self-hosted Docker Compose alternative.

Deploy your vet clinic application to any server using Docker Compose.

On every start the api container applies pending migrations (`prisma migrate deploy`) and,
when `SEED_ON_STARTUP=true` (the compose default), seeds demo data **only into an empty
database** (no users yet). Data on the `postgres_data` and `api_uploads` volumes survives
restarts and rebuilds.

## Quick Start

```bash
# 1. Clone and enter the repository
cd vet-clinic

# 2. Create the environment file. Compose reads .env from the compose file's
#    directory (.docker/), not the repo root. Variables: the ${VAR:-default}
#    entries in the compose file.
nano .docker/.env

# 3. Set at least POSTGRES_PASSWORD, JWT_SECRET and SETTINGS_ENCRYPTION_KEY
#    (e.g. `openssl rand -hex 32`)

# 4. Start the application
docker compose -f .docker/docker-compose.yml up -d
```

## Demo Mode Configuration

Enable demo mode to limit operations (seeding is controlled separately by `SEED_ON_STARTUP`):

```bash
# In .docker/.env:
DEMO_MODE=true
DEMO_MAX_OPERATIONS_PER_HOUR=100
DEMO_RATE_LIMIT_WINDOW_MS=60000
DEMO_RATE_LIMIT_MAX_REQUESTS=30
SEED_ON_STARTUP=true
```

### Demo Mode Features

- **Seeding** (`SEED_ON_STARTUP=true`, independent of `DEMO_MODE`): an empty database is populated with demo data on startup
- **Rate limiting**: 30 requests per minute per user
- **Operation quotas**: 100 write operations per hour per user

### Demo Mode Limitations

When `DEMO_MODE=true`:
- Users cannot perform more than 100 write operations per hour
- API requests are limited to 30 per minute
- Data is **not** reset on restart: the volumes persist it, and the seed only runs on an empty database (see Reset Demo Data)

## Production Deployment

### 1. Server Requirements

- Docker 20.10+
- Docker Compose 2.0+
- 2GB RAM minimum
- 10GB disk space

### 2. Domain Setup

For `vetclinic.yourdomain.xyz`:

```bash
# Point DNS A record to your server IP
# vetclinic.yourdomain.xyz -> YOUR_SERVER_IP
```

### 3. SSL with Let's Encrypt

```bash
# Install certbot
sudo apt install certbot

# Generate certificates
sudo certbot certonly --standalone -d vetclinic.yourdomain.xyz

# Copy certificates
cp /etc/letsencrypt/live/vetclinic.yourdomain.xyz/fullchain.pem ./nginx/ssl/
cp /etc/letsencrypt/live/vetclinic.yourdomain.xyz/privkey.pem ./nginx/ssl/
```

### 4. Environment Variables

Required production variables:

```env
POSTGRES_PASSWORD=your-secure-password
JWT_SECRET=your-super-secret-jwt-key-min-32-chars
SETTINGS_ENCRYPTION_KEY=your-secure-key   # never change after first start
CORS_ORIGIN=https://vetclinic.yourdomain.xyz
DEMO_MODE=false
SEED_ON_STARTUP=false   # the seed creates accounts with public demo passwords
```

The web image is built without `VITE_API_URL`: the SPA calls same-origin `/v1`, which
its nginx proxies to the api. `POSTGRES_*` values are only read when the database volume
is first initialised. With `SEED_ON_STARTUP=false` the database starts with no users or
roles and there is no other bootstrap path yet (see [ci-cd.md](ci-cd.md), Open items).

### 5. Deploy

```bash
# Build images and start services (the compose files build locally; there are no
# published images to pull)
docker compose -f .docker/docker-compose.prod.yml up -d --build

# View logs
docker compose -f .docker/docker-compose.prod.yml logs -f

# Check health (ports are published on 192.168.0.91 — adjust in the compose file)
curl http://192.168.0.91:3000/health
curl http://192.168.0.91:3001/health
```

## Demo Deployment Example

Perfect for showcasing to clients:

```bash
# Set up demo environment
nano .env.demo

# Edit .env.demo with demo settings
# DEMO_MODE=true
# DEMO_MAX_OPERATIONS_PER_HOUR=50
# SEED_ON_STARTUP=true

# Deploy demo
docker compose -f .docker/docker-compose.prod.yml --env-file .env.demo up -d

# Access at: http://192.168.0.91:3001
# Demo credentials (api/prisma/seed.ts): admin@vetclinic.com / admin123,
# superadmin@vetclinic.com / superadmin123, maria.ivanova@vetclinic.com / demo12345
```

## Maintenance

### Update Application

```bash
# Pull updates
git pull origin main

# Rebuild and restart
docker compose -f .docker/docker-compose.prod.yml down
docker compose -f .docker/docker-compose.prod.yml up -d --build
```

### Backup Database

```bash
# Create backup
docker exec vet-clinic-db pg_dump -U vet vet > backup_$(date +%Y%m%d).sql

# Restore backup
cat backup_20240101.sql | docker exec -i vet-clinic-db psql -U vet vet
```

### View Logs

```bash
# All services
docker compose -f .docker/docker-compose.prod.yml logs -f

# Specific service
docker compose -f .docker/docker-compose.prod.yml logs -f api
docker compose -f .docker/docker-compose.prod.yml logs -f web   # `web-new` in docker-compose.yml
```

### Reset Demo Data

```bash
# Stop services
docker compose -f .docker/docker-compose.prod.yml down

# Remove database volume (WARNING: deletes all data). The compose project is named
# after the .docker/ directory, so volumes are prefixed `docker_`.
docker volume rm docker_postgres_data

# Restart (re-seeds the now empty database if SEED_ON_STARTUP=true)
docker compose -f .docker/docker-compose.prod.yml up -d
```

## Troubleshooting

### Services not starting

```bash
# Check logs
docker compose -f .docker/docker-compose.prod.yml logs

# Check disk space
df -h

# Check memory
free -m
```

### Database connection issues

```bash
# Check if database is healthy
docker compose -f .docker/docker-compose.prod.yml ps

# Connect to database
docker exec -it vet-clinic-db psql -U vet vet
```

### Port conflicts

```bash
# Change ports in .docker/docker-compose.prod.yml
# Or stop services using ports 3000, 3001, 5432
sudo lsof -i :3000
sudo lsof -i :3001
```
