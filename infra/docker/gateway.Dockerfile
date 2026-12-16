# syntax=docker/dockerfile:1
# Gateway (Node + Express). Contexto de build: la RAÍZ del repo.
#   docker build -f infra/docker/gateway.Dockerfile -t gateway:local .
# Mantiene la disposición del monorepo (/app/apps/gateway, /app/contracts/openapi) para que la ruta
# por defecto de los contratos (src/contract/spec.ts) funcione sin variables OPENAPI_*_PATH.
# Cloud Run inyecta PORT; el gateway lo lee (config.ts) y por defecto escucha en 3000.

ARG NODE_IMAGE=node:24-alpine

# --- Dependencias completas + build ------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
RUN npm install --global pnpm@12.8.1 && pnpm --version
WORKDIR /app
# Manifiestos primero (capa cacheable). apps/web/package.json hace falta para que el lockfile
# del workspace sea coherente con --frozen-lockfile; sus dependencias no se instalan (--filter).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/gateway/package.json apps/gateway/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @todo/gateway...
COPY apps/gateway/ apps/gateway/
RUN pnpm --filter @todo/gateway build

# --- Solo dependencias de producción --------------------------------------------------------------
FROM ${NODE_IMAGE} AS prod-deps
RUN npm install --global pnpm@12.8.1
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/gateway/package.json apps/gateway/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --prod --filter @todo/gateway...

# --- Imagen de ejecución ----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/gateway/node_modules ./apps/gateway/node_modules
COPY apps/gateway/package.json ./apps/gateway/package.json
COPY --from=build /app/apps/gateway/dist ./apps/gateway/dist
COPY contracts/openapi ./contracts/openapi
# UID numérico distinto de root (la imagen de node trae `node` con 1000; se usa el numérico explícito).
USER 10001:10001
WORKDIR /app/apps/gateway
EXPOSE 3000
CMD ["node", "dist/server.js"]
