## Summary
<!-- Briefly describe what this PR does and why. Link the related issue: Closes #123 -->

## Area
- [ ] Edge Proxy / Router (`src/worker/`, `src/proxy/`, `src/router/`)
- [ ] Durable Objects / Pool (`src/durable_objects/`, `src/pool/`, `src/quota/`)
- [ ] Auth / Crypto / Security (`src/auth/`, `src/crypto/`)
- [ ] D1 Storage / Migrations (`migrations/`, `src/storage/`)
- [ ] Console / Admin UI (`ui/`)
- [ ] Docs / CI / Tooling

## Architectural Invariants Checklist
- [ ] **Strict TypeScript:** Zero `any` and zero unjustified `@ts-ignore` / `@ts-expect-error`.
- [ ] **Zero Plaintext Keys:** Keys remain AES-256-GCM encrypted at rest with 12-byte CSPRNG nonces; never logged or returned in API responses.
- [ ] **Per-Tenant DO Isolation:** No cross-tenant state leakage (`KEY_POOL.idFromName(tenantId)` / `TENANT_QUOTA.idFromName(tenantId)`).
- [ ] **Integer Credit Units (`bigint` CU):** Zero floating-point math or currency arithmetic in capacity/quota accounting.
- [ ] **Non-Blocking Hot Path:** Telemetry and ledger writes run via `ctx.waitUntil()`, never blocking proxy responses.
- [ ] **No Secrets Committed:** No real API keys, tokens, or `.dev.vars` files included.

## Verification
- [ ] `npm run gate` passes locally (`gate:fast`, `test:workers`, `test:ui`, `scripts/reachability.mjs`)
- [ ] `cd ui && npm run build` passes (if `ui/` was modified)
- [ ] Added or updated unit / DO / DOM tests covering the change

## Blast Radius & Notes for Reviewers
<!-- Call out any D1 migrations, DO storage schema changes, or breaking API/UI changes. -->
