# One-command entry points. CI runs the same steps job by job.
.PHONY: generate check-generate check backend-check web-check api-lint scan

# Regenerate the Go server types and the web client types from api/openapi.yaml.
generate:
	$(MAKE) -C backend generate
	cd web && npm run gen:api

# Fails if either side's generated code is stale.
check-generate:
	$(MAKE) -C backend check-generate
	cd web && npm run check:api

api-lint:
	cd api && npx --yes @redocly/cli@2.75.0 lint

backend-check:
	cd backend && go vet ./... && go test ./...

web-check:
	cd web && npm run lint && npm run typecheck && npm test

# The PR checks, locally.
check: api-lint backend-check web-check check-generate

# Dependency scans (the go and npm jobs of .github/workflows/security.yml).
# Image scanning needs Trivy and runs in that workflow.
scan:
	cd backend && go run golang.org/x/vuln/cmd/govulncheck@latest ./...
	cd web && npm audit --audit-level=high
	cd e2e && npm audit --audit-level=high
