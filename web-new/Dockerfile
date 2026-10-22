# Vet Clinic web image: Vite + React SPA served by nginx on port 80.
#
# Build context is web-new/ (CI: `docker build -f web-new/Dockerfile web-new`).
#
# No VITE_API_URL is passed on purpose. src/lib/api.ts falls back to an empty base,
# so the bundle calls same-origin /v1 and /uploads. That keeps ONE image valid for
# every environment: in Kubernetes the Ingress routes /v1 and /uploads to the api
# Service, and in docker compose the nginx.conf in this image proxies them to the
# `api` container (API_UPSTREAM below). Baking a URL in would tie the image to one
# host and need CORS.

FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# `vite build` only, not `npm run build` (= `tsc -b && vite build`). Type-checking
# is a CI gate: the test-web job runs the full `npm run build` before this image is
# ever built (build-and-push needs test-web), so repeating tsc here would only make
# every image build slower without catching anything new.
RUN npx vite build

FROM nginx:alpine AS production

# nginx.conf is a template: the stock entrypoint renders /etc/nginx/templates/*.template
# into /etc/nginx/conf.d/ with envsubst on every container start (see the header of
# nginx.conf). The stock default.conf is replaced by that rendered file.
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

# Upstream for the /v1 and /uploads proxies. `api:3000` is the docker compose service;
# Kubernetes overrides it with vet-clinic-api:3000 (k8s/base/web-deployment.yaml),
# because `api` in the shared namespaces is another app's Service.
ENV API_UPSTREAM=api:3000
# Restrict envsubst to API_UPSTREAM. Without a filter it substitutes every variable
# that happens to be defined in the environment, so an env var named like an nginx
# variable (host, uri, ...) would silently corrupt the config.
ENV NGINX_ENVSUBST_FILTER=^API_UPSTREAM$

# The stock nginx image already drops worker processes to the `nginx` user and
# handles SIGTERM/SIGQUIT itself, so no extra init process or user is needed.
# Kubernetes uses its own probes against /health; this one is for docker compose.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1/health || exit 1

EXPOSE 80
