# syntax=docker/dockerfile:1
# Servicio Tasks (Go). Contexto de build: la RAÍZ del repo.
#   docker build -f infra/docker/tasks.Dockerfile -t tasks:local .
# Imagen final: binario estático sobre `scratch` (+ certificados CA para el JWKS por https), usuario no root.
# Cloud Run inyecta PORT; el servicio lo lee (config.Load) y por defecto escucha en 8080.

FROM golang:1.27-alpine AS build
WORKDIR /src/services/tasks
ENV CGO_ENABLED=0 GOWORK=off GOFLAGS=-mod=readonly
# Dependencias primero: esta capa solo se invalida si cambian go.mod/go.sum.
COPY services/tasks/go.mod services/tasks/go.sum ./
RUN go mod download
COPY services/tasks/ ./
RUN go build -trimpath -ldflags="-s -w" -o /out/tasks ./cmd/tasks

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /out/tasks /tasks
# UID numérico sin entrada en /etc/passwd: scratch no tiene ninguna y Cloud Run exige poder verificar no-root.
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/tasks"]
