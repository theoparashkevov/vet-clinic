# CI/CD — `IN PROGRESS` (2026-10-22)

Pipeline definition: [`.forgejo/workflows/ci.yml`](../.forgejo/workflows/ci.yml).
Kubernetes manifests: [`k8s/`](../k8s). This document explains the shape, records the
decisions, and lists the prerequisites that must hold before the first deploy works.
The workflow and this file are written to agree with each other — change them together.

Modeled on the company Forgejo Actions template as adapted by binary-rise-website
(`binary-rise-website/.docs/ci-cd.md`): kustomize overlays, image tags injected with
`sed`, Harbor pull secret and app Secret created by the pipeline from Forgejo repo
secrets, permission pre-check against `k8s/bootstrap/deployer-role.yaml`.

## Pipeline shape

```
push or PR to development / main
        │
        ├── test-web   npm ci → npm run build (tsc -b + vite build; no unit tests yet)
        ├── test-api   npm ci → prisma migrate deploy against a Postgres 16 service
        │              → tsc --noEmit → npm test (Jest + supertest on SQLite)
        │
        ▼  (both must pass)
   build-and-push
        docker build api      (context api/)      ─┐
        docker build web-new  (context web-new/)  ─┘ → harbor.internal.binary-rise/library/
        login + push (branch pushes only — PRs build as a gate, never touch the registry)
        │
        ├── push to development → deploy-development → namespace `development`
        └── push to main        → deploy-production  → namespace `production`
              permission pre-check (kubectl auth can-i) → sed IMAGE_TAG
              → harbor-registry pull secret → vet-clinic-secrets from Forgejo secrets
              → kubectl apply -k overlay → rollout status web (120s) + api (300s)
              → label-scoped verify
```

Branch flow (AGENTS.md "Branching strategy"): `feature/<topic>` (or `fix|docs|chore/<topic>`),
always branched from `development` →PR→ `development` →PR→ `main`. Merging a feature PR into `development` tests, builds and
deploys the **development** environment; the release PR `development → main` deploys
**production**. There is no manual deploy step.

| Event | test-web / test-api | build-and-push | deploy |
|---|---|---|---|
| PR into `development` or `main` | run | builds both images, **no** login, **no** push | none |
| push to `development` (incl. PR merge) | run | builds + pushes | `deploy-development` |
| push to `main` (incl. PR merge) | run | builds + pushes | `deploy-production` |

Pushes to any other branch trigger nothing. Every job runs on the `docker` runner in a
`node:lts-bookworm` container (the runner executes `actions/checkout` with `node`
inside the job container).

`test-api` notes: the Jest suite itself runs on SQLite (`api/test/global-setup.ts`
generates the client from `schema.sqlite.prisma` and resets `api/prisma/test.db`). The
`postgres:16-alpine` service (`vet`/`vet`, database `vet_test`) is there to prove that
the committed migrations in `api/prisma/migrations` apply cleanly to a fresh PostgreSQL
16 — the same `prisma migrate deploy` the api container runs on every start. A broken
migration fails here instead of crash-looping a pod. It does **not** prove a migration
applies to a database that already holds data.

## Images and tags

| Image | Built from | Base |
|---|---|---|
| `harbor.internal.binary-rise/library/vet-clinic-api:<sha>` | `docker build -f api/Dockerfile api` | `node:22-alpine` (single stage; keeps prisma CLI + ts-node for migrations and seed) |
| `harbor.internal.binary-rise/library/vet-clinic-web:<sha>` | `docker build -f web-new/Dockerfile web-new` | `node:20-alpine` build → `nginx:alpine` |
| `postgres:16-alpine` | public (Docker Hub), not built | — |

- Tag = the full commit sha (`github.sha`). No `latest`, no branch tags.
- Production images are **rebuilt** from the commit on `main` (normally the merge
  commit of the release PR), not promoted from development.
- The base manifests use placeholders `vet-clinic-api:IMAGE_TAG` /
  `vet-clinic-web:IMAGE_TAG`; each overlay's `images:` maps them to the Harbor names
  with the literal `newTag: IMAGE_TAG`, which the deploy job replaces with `sed` in its
  checkout only. Keep the literal string in the committed files.
- The web image is built **without** `VITE_API_URL`: `web-new/src/lib/api.ts` falls back
  to an empty base, so the SPA calls same-origin `/v1` and `/uploads`. One image is
  valid for every environment; `test-web` builds the same configuration.
- The api image installs with `npm install` from `api/package.json` ranges — see
  [Open items](#open-items).

## Environment facts

| | development | production |
|---|---|---|
| namespace (shared) | `development` | `production` |
| hostname | `vet-clinic.development.binary-rise` | `vet-clinic.parashkevov.me` |
| scheme / TLS | plain HTTP end to end | TLS terminates at edge-01 (nginx + certbot); cluster traffic is HTTP |
| DNS | internal wildcard `*.development.binary-rise` (LAN only) | Cloudflare CNAME `vet-clinic.parashkevov.me` → edge-01 |
| kubeconfig (runner volume) | `/home/developer/forgejo-runners/kubeconfig` | `/home/developer/forgejo-runners/kubeconfig-production` |
| kustomize overlay | `k8s/overlays/development` | `k8s/overlays/production` |
| `SEED_ON_STARTUP` | `true` (demo data, empty DB only) | `false` |
| `CORS_ORIGIN` | `http://vet-clinic.development.binary-rise` | `https://vet-clinic.parashkevov.me` |

No `spec.tls` and no `cert-manager.io/*` annotations anywhere — do not add them.

## Shared namespaces and naming

The `development` and `production` namespaces are **shared**. binary-rise-website
already owns Deployments `api`/`web`, StatefulSet `db`, Services `api`/`db`/`web`, PVC
`db-pvc`, and selects its pods with `app=api|web|db`. A bare `api` or `db` from this
repo would overwrite that app's objects or route to its pods.

Convention (company k8s-app-template): every resource is prefixed with the app name.

- `k8s/base/kustomization.yaml` sets `namePrefix: vet-clinic-`. The base files use short
  names (`api`, `web`, `db`, `db-pvc`, `api-uploads`, `ingress`) and render as
  `vet-clinic-api`, `vet-clinic-web`, `vet-clinic-db`, `vet-clinic-db-pvc`,
  `vet-clinic-api-uploads`, `vet-clinic-ingress`. kustomize rewrites references it
  knows (Ingress backends, `claimName`, StatefulSet `serviceName`, the ConfigMap ref).
- Strings kustomize cannot know are written with the final name: pod labels/selectors
  `app: vet-clinic-api|web|db`, the web container's `API_UPSTREAM=vet-clinic-api:3000`,
  and the db host `vet-clinic-db` in `DATABASE_URL` (built in `ci.yml`).
- Every object and pod template also carries `app.kubernetes.io/part-of: vet-clinic`
  (not added to selectors: they are immutable, and `app: vet-clinic-*` is already
  unique). Use it to filter: `kubectl get … -n <ns> -l app.kubernetes.io/part-of=vet-clinic`.
- Not prefixed by the base: the overlay-generated ConfigMap is named `vet-clinic-config`
  (renders `vet-clinic-config-<hash>`); `vet-clinic-secrets` and `harbor-registry` are
  created by the pipeline, outside kustomize.
- One Ingress per hostname: the NGINX Inc. controller rejects (does not merge) a second
  Ingress claiming a host. All paths live in `k8s/base/ingress.yaml`.

**Never refer to plain `api`/`web`/`db` in kubectl commands, manifests or URLs.**

## Runtime topology

```
browser ──HTTP──▶ Ingress vet-clinic-ingress (class nginx, client-max-body-size 15m)
                    ├── /v1      ─▶ Service vet-clinic-api:3000 ─▶ Deployment vet-clinic-api
                    ├── /uploads ─▶ Service vet-clinic-api:3000      (PVC vet-clinic-api-uploads at /app/uploads)
                    └── /        ─▶ Service vet-clinic-web:80  ─▶ Deployment vet-clinic-web (nginx + SPA)
                                                                        │ API_UPSTREAM (fallback proxy)
                    vet-clinic-api ── DATABASE_URL ─▶ Service vet-clinic-db:5432
                                                     ─▶ StatefulSet vet-clinic-db (PVC vet-clinic-db-pvc)
```

| Object | Notes |
|---|---|
| Ingress `vet-clinic-ingress` | No rewrites: the api serves `/v1/*` and `/uploads/*` at exactly those paths. Everything else is the SPA (nginx falls back to `index.html`). `nginx.org/client-max-body-size: "15m"` because uploads are capped at 10 MB by the api (multer) and the controller default is 1m. |
| Deployment `vet-clinic-api` | 1 replica, `strategy: Recreate` (RWO uploads volume; also guarantees two pods never run `migrate deploy` at once — a few seconds of api downtime per deploy). Probes on `GET /health` port 3000: startupProbe 10s delay + 30 × 10s, then readiness/liveness. |
| Deployment `vet-clinic-web` | 1 replica, default rolling update. Probes on `/health` port 80, answered by nginx itself (independent of the api). |
| StatefulSet `vet-clinic-db` | 1 replica `postgres:16-alpine`, `PGDATA=/var/lib/postgresql/data/pgdata` (subdirectory: initdb refuses a volume root containing `lost+found`). `pg_isready` probes. No `imagePullSecrets` (public image) and no db-init ConfigMap. |
| Services | `vet-clinic-web:80`, `vet-clinic-api:3000`, `vet-clinic-db:5432`, all ClusterIP. |
| PVC `vet-clinic-db-pvc` | 2Gi, ReadWriteOnce, default storage class. |
| PVC `vet-clinic-api-uploads` | 1Gi, ReadWriteOnce. Patient photos and lab files; without it every redeploy would delete them while their DB rows survive. |

**ConfigMap vs Secret.**

- ConfigMap `vet-clinic-config-<hash>` — generated per overlay (`configMapGenerator`),
  consumed by the api via `envFrom`: `NODE_ENV=production`, `PORT=3000`,
  `JWT_EXPIRES_IN=8h`, `CORS_ORIGIN`, `CLINIC_NAME=Vet Clinic`, `CLINIC_PHONE=` (empty),
  `DEMO_MODE=false`, `SEED_ON_STARTUP`. The hash suffix is kept on purpose: editing a
  value changes the pod template and rolls the api on the next deploy.
- Secret `vet-clinic-secrets` — created by the deploy job, never committed. Keys:
  `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET`,
  `SETTINGS_ENCRYPTION_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
  `TWILIO_FROM_NUMBER`. The api reads `DATABASE_URL`, `JWT_SECRET`,
  `SETTINGS_ENCRYPTION_KEY` and the `TWILIO_*` keys (`optional: true`); the db reads
  the `POSTGRES_*` keys. `DATABASE_URL` is composed by the job as
  `postgresql://<user>:<password>@vet-clinic-db:5432/<db>?schema=public` with each part
  percent-encoded, so it can never drift from the `POSTGRES_*` values.
- Secret `harbor-registry` — `docker-registry` pull secret for the two Harbor images.
  It already exists in both namespaces (shared, same credentials); the job's
  `create --dry-run=client | apply` re-apply is effectively a no-op.

**`API_UPSTREAM`.** The web image's nginx proxies `/v1/` and `/uploads/` to
`$API_UPSTREAM` (rendered into `default.conf` by the stock nginx entrypoint, envsubst
restricted to that one variable). Image default `api:3000` is the compose service; in
Kubernetes `k8s/base/web-deployment.yaml` sets `vet-clinic-api:3000`, because `api` in
these namespaces is binary-rise-website's Service. With the Ingress in front this proxy
is only a fallback (e.g. `kubectl port-forward` to the web Service). nginx resolves the
host once at startup and **refuses to start** if it does not resolve. If the api Service
name or port ever changes, update `API_UPSTREAM` by hand.

Note: `http://<host>/health` through the Ingress is answered by the **web** nginx
(`healthy`), not the api — the Ingress only sends `/v1` and `/uploads` to the api.

## Prerequisites

Check before the first deploy. Status as of 2026-10-22.

1. **Forgejo repository secrets — NOT SET YET.** Repo → Settings → Actions → Secrets.
   The workflow reads exactly these ten:

   | Secret | Required | Used for |
   |---|---|---|
   | `HARBOR_USERNAME`, `HARBOR_PASSWORD` | yes | `docker login` + push in build-and-push; the `harbor-registry` pull secret |
   | `POSTGRES_USER` | yes | db init + `DATABASE_URL`. A plain identifier, e.g. `vet_clinic` |
   | `POSTGRES_PASSWORD` | yes | db init + `DATABASE_URL` |
   | `POSTGRES_DB` | yes | db init + `DATABASE_URL`. A plain identifier, e.g. `vet_clinic` |
   | `JWT_SECRET` | yes | signs login tokens (`api/src/auth/auth.module.ts` throws at boot if unset with `NODE_ENV=production`) |
   | `SETTINGS_ENCRYPTION_KEY` | yes | AES-256-GCM key material for non-public platform settings stored in the DB (`api/src/settings/settings.service.ts`) |
   | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | no | real SMS. Unset secrets evaluate to `""` and the api logs SMS to the console instead (`api/src/sms/sms.module.ts` needs all three) |

   The "Sync application secrets" step fails before touching the cluster if any of
   `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET`,
   `SETTINGS_ENCRYPTION_KEY` is empty. The Harbor pair is not pre-checked: missing
   values fail `docker login` in build-and-push.

   Generate strong values (hex output needs no URL-encoding, although the job encodes
   anyway):

   ```bash
   openssl rand -hex 32   # POSTGRES_PASSWORD
   openssl rand -hex 32   # JWT_SECRET
   openssl rand -hex 32   # SETTINGS_ENCRYPTION_KEY
   ```

   These are **repository** secrets, so development and production receive the same
   values.

   > **Never change `SETTINGS_ENCRYPTION_KEY` or any `POSTGRES_*` value after the first
   > deploy.**
   > - `SETTINGS_ENCRYPTION_KEY` derives the key that encrypts stored settings; a new key
   >   makes every previously stored encrypted setting undecryptable.
   > - Postgres reads `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB` **only** when it
   >   initialises an empty volume. Changing the Forgejo secret later changes
   >   `DATABASE_URL` but not the existing database, and the api then fails to
   >   authenticate. If a password rotation is unavoidable: `ALTER USER` inside
   >   `vet-clinic-db` first, then update the Forgejo secret, then redeploy.
   >
   > `JWT_SECRET` can be rotated; it only logs everyone out.

2. **Runner kubeconfig mounts.** The deploy jobs mount
   `/home/developer/forgejo-runners/kubeconfig` (development) and
   `/home/developer/forgejo-runners/kubeconfig-production` (production) read-only to
   `/root/.kube/config`. Each authenticates as
   `system:serviceaccount:<ns>:forgejo-deployer`. Same paths binary-rise-website deploys
   with; not independently checked from this repo.

3. **RBAC for the deployer — PRESENT, verified 2026-10-22 in both namespaces.**
   binary-rise-website applied a `forgejo-deployer` Role + RoleBinding to `development`
   and `production` (2026-09-28). `k8s/bootstrap/deployer-role.yaml` is kept identical
   to that live Role (rules match; only comments differ) and already covers everything
   this pipeline does: `get/list/watch/create/update/patch` on configmaps, secrets,
   services, persistentvolumeclaims, deployments, statefulsets, ingresses; `get/list` on
   pods. **No `delete`, no wildcard.** Apply it **only if the Role is missing** (or lacks
   a rule) — the Role is shared, so any change affects every app's pipeline in that
   namespace:

   ```bash
   kubectl get role forgejo-deployer -n development -o yaml   # check first
   sed 's/NAMESPACE/development/g' k8s/bootstrap/deployer-role.yaml | kubectl apply -f -
   sed 's/NAMESPACE/production/g' k8s/bootstrap/deployer-role.yaml | kubectl apply -f -
   ```

   Verify with an admin kubeconfig:

   ```bash
   kubectl auth can-i create configmaps -n development \
     --as=system:serviceaccount:development:forgejo-deployer
   ```

   The deploy job's "Check Kubernetes access" step runs the same checks (`get
   deployments`, `get statefulsets`, `list pods`, `create services|configmaps|secrets|
   persistentvolumeclaims|ingresses`) and fails with a pointer to this section instead
   of an opaque Forbidden mid-deploy.

4. **DNS for `harbor.internal.binary-rise` — handled cluster-wide.** Image pulls need it
   on the nodes (`/etc/hosts` / resolver) and pods need it via CoreDNS. Both were fixed
   by binary-rise-website (`k8s/bootstrap/coredns-internal-zone.yaml` in that repo,
   `coredns-custom` ConfigMap in `kube-system`). Do not apply a copy from here.

5. **DNS for `vet-clinic.development.binary-rise` — nothing to add, verified
   2026-10-22.** `*.development.binary-rise` is a wildcard on the internal DNS server:
   any name under it, including unregistered ones, resolves to the same address as
   `binary-rise-website.development.binary-rise` (192.168.30.253).
   It resolves on the LAN only. The host is not claimed by another Ingress in
   `development` (taken: `binary-rise-website`, `k8s-app-template`, `test`,
   `theoparashkevov-blog`). Check from a workstation:

   ```bash
   getent hosts vet-clinic.development.binary-rise
   ```

6. **Production hostname — `vet-clinic.parashkevov.me`.** Set in the production
   Ingress patch and `CORS_ORIGIN` (`k8s/overlays/production/kustomization.yaml`).
   Public DNS is a Cloudflare CNAME pointing at edge-01; the edge-01 nginx vhost +
   certbot certificate must cover this name before traffic flows.

7. **Storage class — verified.** `local-path` (`rancher.io/local-path`) is the cluster
   default, with `volumeBindingMode: WaitForFirstConsumer`, so both PVCs provision with
   no overlay patch. The overlays keep commented `storageClassName` patches for a
   cluster without a default class.

8. **Ingress controller — verified.** `kubectl get ingressclass` shows `nginx` backed by
   `nginx.org/ingress-controller` (NGINX **Inc.**), so only `nginx.org/*` annotations
   work; snippets are disabled.

## Database lifecycle

There is no schema step in the pipeline and no db-init ConfigMap. On an empty volume the
postgres entrypoint creates the empty `POSTGRES_DB`; the api owns the schema.

`api/entrypoint.sh` runs on **every** api start (first deploy, redeploys, pod restarts):

1. activate the PostgreSQL schema variant (`scripts/use-prisma-schema.js postgres`);
2. wait for the database: up to 30 attempts, 2s apart, then exit 1 (the pod restarts);
3. `prisma migrate deploy` — applies only migrations not yet recorded in
   `_prisma_migrations`. Never `db push` / `--force-reset`, which wipe data;
4. if `SEED_ON_STARTUP=true` **and** the `User` table is empty, run
   `prisma/seed.ts` (ts-node). Users exist → skip. The check itself fails → abort
   (the seed is not idempotent, so it never guesses);
5. `exec node dist/main.js` (tini is PID 1).

**Development** (`SEED_ON_STARTUP=true`) gets the demo data on its first start. Accounts
from `api/prisma/seed.ts`:

| Account | Password |
|---|---|
| `superadmin@vetclinic.com` | `superadmin123` |
| `admin@vetclinic.com` | `admin123` |
| `maria.ivanova@vetclinic.com`, `petar.dimitrov@vetclinic.com`, `elena.georgieva@vetclinic.com` (doctors) | `demo12345` |
| `staff@vetclinic.com` (registrar), `client@vetclinic.com` (client) | `demo12345` |

These passwords are public (they are in the repo). The development host is LAN-only.

**Production** (`SEED_ON_STARTUP=false`) never seeds, even on an empty database — and
the seed is also what creates the roles and the first accounts. See
[Open items](#open-items).

To re-seed development from scratch the volume must be emptied, which the deployer
cannot do (no `delete`): a cluster admin deletes `statefulset/vet-clinic-db` and
`pvc/vet-clinic-db-pvc` in `development`, then re-runs the pipeline.

**Adding a migration.** `prisma/schema.postgres.prisma` is the source of truth;
`schema.prisma` is the active copy.

```bash
cd api
# 1. edit prisma/schema.postgres.prisma (mirror the change in schema.sqlite.prisma —
#    the Jest suite runs on SQLite)
npm run prisma:use:postgres
# 2. against a local PostgreSQL (e.g. the compose db service), DATABASE_URL set:
npx prisma migrate dev --name <short_description>
# 3. commit prisma/migrations/<timestamp>_<short_description>/ plus the schema files
```

Use `npx prisma migrate dev --name …` directly: `npm run prisma:migrate` hard-codes
`--name init`. Never edit a migration that has been deployed. `test-api` then proves
the migration applies to a fresh Postgres, and the next deploy applies it on start.
Prefer additive changes — a rollback runs older code against the newer schema.

## First deploy

1. Prerequisites 1–5 and 7 hold (production additionally needs 6 and the first-user
   open item resolved).
2. Merge to `development`. Watch the run: `build-and-push` must push both images, then
   `deploy-development` creates every object in one apply.
3. `vet-clinic-db` and `vet-clinic-api` start in parallel; the api waits up to 60s for
   Postgres, may restart once or twice while it initialises, then migrates and seeds.
   The job waits 120s for web and 300s for api (matching the api startupProbe budget).
4. The job does not await the StatefulSet. Check it once by hand:

   ```bash
   kubectl rollout status statefulset/vet-clinic-db -n development
   kubectl logs deployment/vet-clinic-api -n development | grep entrypoint
   ```

   Expect `Applying migrations`, `Database has no users: seeding demo data...`, then
   `Starting API...`.

## Verifying a deploy

The job's last step lists deployments, statefulsets, pods, services, ingress and PVCs
with `-l app.kubernetes.io/part-of=vet-clinic`. By hand:

```bash
kubectl get all,pvc,ingress -n development -l app.kubernetes.io/part-of=vet-clinic
kubectl get deployment vet-clinic-api -n development \
  -o jsonpath='{.spec.template.spec.containers[0].image}'      # expect …:<sha>

curl -i http://vet-clinic.development.binary-rise/              # SPA index.html
curl -i -X POST http://vet-clinic.development.binary-rise/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@vetclinic.com","password":"admin123"}'   # 200 + {"token": …}
```

The login call exercises Ingress → api → database. `/health` through the hostname only
proves the web nginx is up.

## Rollback

- **Redeploy an older sha:** re-run that commit's pipeline in Forgejo (Actions → the
  run → re-run). Its deploy job re-applies that commit's manifests and image tag; the
  sha-tagged images stay in Harbor. It also re-syncs `vet-clinic-secrets` from the
  **current** Forgejo secrets.
- **Or revert the commit** on `development` / `main` (via the normal PR flow); the new
  push builds and deploys the reverted code.
- Migrations are **not** rolled back. The older code runs against the newer schema.
- The deployer has no `delete` permission, so the pipeline cannot remove objects that a
  later commit dropped from `k8s/`; a cluster admin must delete them. A manual
  `kubectl rollout undo deployment/vet-clinic-api -n <ns>` with an admin kubeconfig
  works in an emergency but is overwritten by the next pipeline run.

## Troubleshooting

- **`ImagePullBackOff` / `ErrImagePull`** (`kubectl describe pod -n <ns> -l
  app=vet-clinic-api`): the tag was never pushed (PR runs do not push; check that
  build-and-push pushed this sha); `harbor-registry` is missing or has stale
  credentials in the namespace; or a node cannot resolve `harbor.internal.binary-rise`
  (prerequisite 4). `postgres:16-alpine` comes from Docker Hub without a pull secret.
- **"MISSING PERMISSIONS in namespace …"** in "Check Kubernetes access": the
  `forgejo-deployer` Role/RoleBinding is missing or lacks a rule, or the runner
  kubeconfig points at the wrong namespace/account. Prerequisite 3 — check the live Role
  before applying anything.
- **"Forgejo repo secrets not set: …"**: prerequisite 1.
- **api `CrashLoopBackOff`** — read `kubectl logs deployment/vet-clinic-api -n <ns>`
  (add `--previous` after a restart); the `[entrypoint]` lines show the stage:
  - `Database still unreachable after 30 attempts`: the db pod is not ready (first
    deploy: give it time; otherwise `kubectl describe pod -l app=vet-clinic-db`), or
    `DATABASE_URL` credentials do not match the initialised volume (a `POSTGRES_*`
    secret changed after first deploy — see the warning in prerequisite 1). The
    reachability check hides Prisma's error; a credentials mismatch looks the same.
  - fails during `prisma migrate deploy`: a migration does not apply to the existing
    data (CI only tests a fresh DB). A failed migration is recorded in
    `_prisma_migrations` and blocks every later start until resolved
    (`prisma migrate resolve`), which needs an admin with `kubectl exec` — the deployer
    cannot exec.
  - `Could not check for existing users`: the seed guard failed; the error is printed
    above it.
- **`CreateContainerConfigError`** on api or db: `vet-clinic-secrets` (or one of its
  non-optional keys) does not exist in the namespace — the "Sync application secrets"
  step did not run or failed. Only the `TWILIO_*` refs are `optional: true`.
- **PVC `Pending`**: normal until a pod that uses it is scheduled — `local-path` is
  `WaitForFirstConsumer`. Only a problem if it stays Pending after the pod is scheduled
  (`kubectl describe pvc vet-clinic-db-pvc -n <ns>`).
- **Old `vet-clinic-config-<hash>` ConfigMaps pile up**: every config change creates a
  new hashed ConfigMap and the deployer cannot delete the old ones. Harmless; to clean
  up, with an admin kubeconfig, keep the one the api references:

  ```bash
  kubectl get deployment vet-clinic-api -n <ns> \
    -o jsonpath='{.spec.template.spec.containers[0].envFrom[0].configMapRef.name}'
  kubectl get configmaps -n <ns> -l app.kubernetes.io/part-of=vet-clinic
  kubectl delete configmap <old-name> -n <ns>
  ```

- **413 on photo upload**: the Ingress allows 15m and the web nginx 12m; the api caps
  files at 10 MB. Keep all three in step if the api limit changes.

## Open items

- **Production edge needs the new vhost.** `vet-clinic.parashkevov.me` is set in the
  production Ingress patch and `CORS_ORIGIN`, and the Cloudflare CNAME points at
  edge-01. Before traffic flows, edge-01 needs an nginx vhost proxying to the
  cluster Ingress controller with a certbot certificate for the new name.
- **Production has no first user.** With `SEED_ON_STARTUP=false` the database starts
  with no users and no roles (both are created only by `prisma/seed.ts`), and every
  user-management endpoint requires a login. A bootstrap path for the first admin must
  exist before production is usable. Running the demo seed there is not one: it creates
  accounts with the public passwords above.
- **The api image installs without a lockfile.** `api/` is an npm workspace with no
  lockfile of its own; the root `package-lock.json` is outside the build context
  (`api/`), so the Dockerfile runs `npm install` against the ranges in
  `api/package.json`. A new upstream release can reach the image before the lockfile;
  the TypeScript build and the CI test suite contain it. Fix: commit an api-only
  lockfile, or build from the repo root with `npm ci --workspace api`.
- **`/health` does not check the database.** It is process-only, so a database outage
  does not restart the api (Prisma reconnects), but readiness also stays green while
  the api cannot serve data.
- Development and production share one set of repository secrets (same database
  password, JWT secret and settings key in both).
- 1-replica deployments and request sizes are untuned; revisit once real traffic exists.
