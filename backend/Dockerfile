# syntax=docker/dockerfile:1
FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG VERSION=2.6.0
RUN CGO_ENABLED=0 go build -trimpath \
    -ldflags "-s -w -X github.com/liljimmyk99/plate-pusher/backend/internal/config.Version=${VERSION}" \
    -o /out/api ./cmd/api
# distroless has no shell, so create the data and backup dirs here and copy them across.
RUN mkdir /data /backups

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
COPY --from=build /out/api /api
# Owned by the nonroot user so a fresh api-data volume mounted here is writable.
COPY --from=build --chown=65532:65532 /data /data
COPY --from=build --chown=65532:65532 /backups /backups
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/api"]
