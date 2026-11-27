# Key Collective v4.5 (Runtime `0.3.0`) — Pre-`develop` Certification Report

**Branch:** `feat/v4.5` (3-tier `--no-ff` milestone merges `m/M0`–`m/M6`)  
**Runtime Version:** `0.3.0` (`package.json`, `console_handler.ts`, `openapi_spec.ts`)  
**Status:** **CERTIFIED READY FOR `develop` PROMOTION** (pending explicit user sign-off)

---

## 1. Automated Gate Summary (`npm run gate`)

Executed on `m/M6` after all `M0`–`M6` work packages merged `--no-ff`:

| Check | Result | Scope / Notes |
|---|---|---|
| `npm run gate:fast` | **PASSED** | `tsc --noEmit`, guardrails (`no_float_finance`, `no_legacy_routes`, `check_ui_literals`, `check-baselines`), and Node unit/pure suites |
| `npm run test:workers` | **PASSED** | Miniflare / `vitest-pool-workers` DO & gateway integration suites (`PoolCoordinatorDO`, `KeyPoolDO`, `TenantQuotaDO`, `NativeGeminiHandler`, `InteractionsHandler` L1/L2, `EmbeddingsHandler`, `DecisionsHandler`, `SttHandler`, `TtsHandler`, `/api/admin/clusters`, `/v1beta/live`) |
| `npm run test:ui` | **PASSED** | `18` Vitest unit files (`115` tests) + `13` DOM test files (`41` tests) |
| `node scripts/reachability.mjs` | **PASSED** | `201` source files transitively reachable from `src/worker/index.ts` |
| `node scripts/verify_catalog.mjs` | **SKIPPED IN SHELL** | Requires `GROQ_STAGING_KEY` and `GOOGLE_STAGING_KEY` in environment (previously verified 24/24 Google + 10/11 Groq in M1) |

---

## 2. Milestone Delivery Ledger (`M0`–`M6`)

- **M0:** Test harness stabilization, Miniflare `singleWorker` fix, `scripts/wp.sh` 3-tier `--no-ff` workflow.
- **M1:** 35 Free Tier models, scarcity-weighted `bigint` CU, binary/audio token estimation, 85% TPM filter, OpenAI vs Google header split, `0026_v4_5_model_quotas.sql`, per-`(key_id, model)` RPD/cooldown isolation.
- **M2:** `0027_interactions_affinity.sql`, `/v1beta/*` multi-scheme auth, `PinnedKeyUnavailableError` (`409`), `:generateContent` / `:streamGenerateContent`, Interactions L1 pinning + `antigravity-preview-latest` `environment: "remote"` single settlement.
- **M3:** Multimodal CU ledger (`0025`–`0027` 20-col `cost_ledger`), OpenAPI 3.1.0 & UI docs/snippets sync, `/v1/embeddings`, `:embedContent`, `/v1beta/decisions`.
- **M4:** `422 unsupported_fallback_capability` compatibility matrix, `/v1/audio/transcriptions` (25 MiB cap, Groq→Google), `/v1/audio/speech` (Groq→Google WAV), cross-provider fallback guard.
- **M5:** ADR-006 Pearson co-tripping correlation (`r >= 0.85`), `0028_quota_clusters.sql`, `PoolCoordinatorDO` shared cluster RPM cap + `1 / clusterSize` lender CU credit division, HKDF tenant-isolated L2 `kc_int_*` turn-history replay, `GET /api/admin/clusters`, `ClustersView.svelte`, and `KeysView.svelte` shared-project badge.
- **M6:** `GET /v1beta/live` WebSocket proxy (`426` guard, `BidiGenerateContent` / `BidiGenerateMusic`, hidden `x-goog-api-key`, disconnect CU settlement), `0.3.0` version bump, `CONTEXT.md` & `README.md` sync.

---

## 3. Constitutional Invariants Verified

- Zero `any` in strict TypeScript (`tsc --noEmit` clean).
- Zero plaintext API keys in logs, URLs, or D1 (`AES-256-GCM` + HKDF per-tenant subkeys).
- Integer `bigint` CU accounting across all modalities (`chat`, `embed`, `decision`, `stt`, `tts`, `live`, `interactions`).
- `develop` branch untouched; ready for `git merge --no-ff feat/v4.5` upon user sign-off.
