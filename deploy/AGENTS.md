# AGENTS.md — /deploy

Read the root `AGENTS.md` first. This folder holds what the Mac mini needs to serve the app; the app's Compose stack runs no proxy of its own (root §10).

- `plate-pusher.caddy` is the body of the app's site block for the **shared host reverse proxy**: security headers and CSP, HSTS, `no-store` on the API, a body-size backstop, a log format that drops tokens and query strings, and the reverse proxy to the web container's `127.0.0.1` port.
- The e2e stack imports this exact file, so a header change is tested by `e2e/tests/smoke.spec.ts` and must update `docs/security.md` in the same change.
- The CSP allows only `'self'`. Fonts are self-hosted; a new origin means changing the policy here in the same change.
- How to deploy with it (the host layout, `.env`, starting the stack, the host proxy, the first admin, upgrades) is in `docs/deploy.md`.
- **Open:** Tailscale Services vs a sidecar, and how the host proxy sits with Tailscale's TLS (root §10). Don't add Tailscale config until that is decided.
