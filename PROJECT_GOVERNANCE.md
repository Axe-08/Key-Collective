# Key Collective Governance & Constraints

## 1. Active Workflows
- **Workflow 2: HIVE:** Active for autonomous hierarchical implementation.
- **Workflow 4: PR Gatekeeper:** Mandatory for security checks, invariants verification (no plaintext keys), and pre-merge reviews.
- **Workflow 5: Codebase Scribe:** Mandatory upon merging significant logic changes to update Codeflow CFGs and documentation.
- **Workflow 6: Continuous Evals:** Active for living evaluation, benchmark assertions, and regression testing.

## 2. Scope Boundaries (v4.6 Commons)
- **Scope:** Cloudflare-native multi-tenant AI capacity exchange & LLM router (`KeyPoolDO`, `PoolCoordinatorDO`, `TenantQuotaDO`, D1 SQLite, Svelte 5 Console/Admin).
- **Boundaries:** Strict per-tenant DO isolation, AES-256-GCM encryption at rest, integer `bigint` CU accounting, non-blocking `ctx.waitUntil()` telemetry, and per-model RPM/RPD controls.
- **Repository Governance:** Protected `master` and `develop` branches requiring `⚡ Fast Quality Gate (<10s)`, PR reviews, and `.github/CODEOWNERS` sign-off on security-critical paths.

## 3. Verification Rigor
- **Level:** Standard Production
- **Gates:** Strict Quality Gate — All changes must pass `npm run gate` before merge.
