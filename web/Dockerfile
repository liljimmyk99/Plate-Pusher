# syntax=docker/dockerfile:1
FROM node:26.13-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
WORKDIR /src
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
# "/" unless the stack serves the app under a sub-path (BASE_PATH in compose).
ARG BASE_PATH=/
RUN BASE_PATH="$BASE_PATH" npm run build

# shortcut: the same Caddy, rebuilt because the official image ships one built
# with a vulnerable Go. Drop this stage (and its COPY) once a newer image passes the scan.
FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS caddy
WORKDIR /src
RUN go mod init caddy \
    && go get github.com/caddyserver/caddy/v2/cmd/caddy@v2.11.9 golang.org/x/net@v0.64.0 github.com/klauspost/compress@v1.20.2 \
    && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/caddy github.com/caddyserver/caddy/v2/cmd/caddy

# Static files served by a tiny Caddy, which also forwards /v1 and /healthz to
# the API container so the app is one origin.
FROM caddy:2.11-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
# Alpine's security fixes since the image was built.
RUN apk upgrade --no-cache
COPY --from=caddy /out/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/dist /srv
# Runs as a non-root user. Caddy's /config and /data are its own, so it also
# works without the tmpfs mounts docker-compose.yml puts there.
RUN addgroup -S -g 10001 web && adduser -S -D -H -u 10001 -G web web \
    && chown -R web:web /config /data
USER web
EXPOSE 8080
