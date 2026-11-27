# Implementation Plan — Milestone 2 (M2): Native Gemini & Interactions L1

**Milestone Branch:** `m/M2` (branched off post-M1 `feat/v4.5`; may execute concurrently with `m/M3` Waves 1–2)  
**Milestone Target:** Native `:generateContent`/`:streamGenerateContent` + Interactions API Layer 1 pinning (`FR-31`, `FR-32`, `IR-22`, `IR-26`, `AC-22`, `AC-23`)  
**Golden Eval Cases:** `TC-V45-11` through `TC-V45-15` ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Dependencies:** `M1` merged `--no-ff` into `feat/v4.5`.  
**Git Rule:** Strictly `--no-ff` merges (`wp/M2-*` → `m/M2` → `feat/v4.5`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart TD
    F["feat/v4.5 (post-M1)"] -->|"git switch -c m/M2"| M2["m/M2"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (3 share Agents)"]
        A1["wp/M2-A: Migration 0027 + InteractionAffinityRepository (T-M2.1.*)"]
        A2["wp/M2-B: Multi-Scheme Auth Extractor x-goog-api-key / ?key= (T-M2.2.*)"]
        A3["wp/M2-C: LeaseOrchestrator.acquirePinned + DO Pinning (T-M2.3.*)"]
    end
    M2 --> A1 & A2 & A3
    A1 & A2 & A3 -->|"verify-tasks + git merge --no-ff + tsc"| B2_BARRIER["m/M2 (Wave 1 Merged)"]
    subgraph W2["Wave 2: Parallel Work-Package Branches (2 share Agents)"]
        B1["wp/M2-D: Native generateContent / streamGenerateContent Handler (T-M2.4.*)"]
        B2["wp/M2-E: Interactions L1 Handler POST/GET/DELETE (T-M2.5.*)"]
    end
    B2_BARRIER --> B1 & B2
    B1 & B2 -->|"verify-tasks + git merge --no-ff + Coordinator Wiring (T-M2.0.1)"| G2["M2 Exit Gate -> git merge --no-ff m/M2"]
```

---

## 2. Sub-Agent Ownership Matrix

### Wave 1 (Off `m/M2`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Forbidden Files |
|---|---|---|---|---|
| **`wp/M2-A`** | D1 Repository Engineer | `share` | `migrations/0027_interactions_affinity.sql` (new), `src/storage/repositories/interactions/` (new `types.ts`, `repository.ts`, `index.ts`), `test/storage/migration_0027.test.ts` (new SQL DDL test), `test/integration/storage/interactions_repo.test.ts` (new Miniflare D1 test) | `src/worker/auth/**`, `src/pool/**`, `docs/plans/**` |
| **`wp/M2-B`** | Edge Auth Engineer | `share` | `src/worker/auth/token_extractor.ts`, `src/worker/auth/middleware.ts`, `src/worker/auth/types.ts`, `test/unit/worker/auth_v1beta_keys.test.ts` (new) | `migrations/**`, `src/pool/**`, `docs/plans/**` |
| **`wp/M2-C`** | Distributed Leasing Engineer | `share` | `src/pool/coordinator_do.ts`, `src/durable_objects/key_pool/key_pool_do.ts`, `src/router/leases/orchestrator.ts`, `src/errors/routing_errors.ts`, `test/integration/commons/pinned_lease.test.ts` (new) | `src/worker/auth/**`, `migrations/**`, `docs/plans/**` |

### Wave 2 (Off Post-Wave-1 `m/M2`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M2-D`** | Native Gemini Handler Engineer | `share` | `src/worker/router/native_gemini/handler.ts` (new), `src/worker/router/native_gemini/index.ts` (new), `test/integration/gateway/native_gemini.test.ts` (new) | `TC-V45-11`, `TC-V45-12` |
| **`wp/M2-E`** | Interactions API Engineer | `share` | `src/worker/router/interactions/handler.ts` (new), `src/worker/router/interactions/index.ts` (new), `test/integration/gateway/interactions_l1.test.ts` (new) | `TC-V45-13`, `TC-V45-14`, `TC-V45-15` |
| **Coordinator** | Route Table Integrator | `inherit` | Merges Wave 2 `--no-ff`, wires `src/worker/api/v1_router.ts` & `src/worker/router/core/dispatcher.ts` (`T-M2.0.1`), runs `npm run gate` | `AC-22`, `AC-23` |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M2-<Agent>` from `m/M2`, logs `WP_RED_LOG="$(git rev-parse --git-common-dir)/wp_red.log"` before each `feat`/`fix` commit, runs `WP_BASE=m/M2 scripts/wp.sh check` before committing `1 T-M2.* ID` per commit, never edits `docs/plans/v4_5/*.md`, and ends with `git switch --detach HEAD`.

### M2-A (`wp/M2-A` — `0027_interactions_affinity.sql` & Repository)
- [ ] T-M2.1.1 Write failing `test/storage/migration_0027.test.ts` (SQLite DDL) and `test/integration/storage/interactions_repo.test.ts` (Miniflare D1 `vitest.workers.config.ts`) (`test(M2-A): ... (T-M2.1.1)`)
- [ ] T-M2.1.2 Run `red T-M2.1.2` on `migration_0027.test.ts`, then write `migrations/0027_interactions_affinity.sql` (`interaction_affinity` table incl. `settled INTEGER NOT NULL DEFAULT 0` for poll-safe terminal agent billing + tenant/virtual/expiry indexes) (`feat(M2-A): ... (T-M2.1.2)`)
- [ ] T-M2.1.3 Run `red T-M2.1.3` on `interactions_repo.test.ts`, then implement `InteractionAffinityRepository` (`putAffinity`, `getByInteractionId`, `getByVirtualId`, `markSettledOnce`, `deleteByInteractionId`, `purgeExpired`) with prepared D1 statements (`feat(M2-A): ... (T-M2.1.3)`)

### M2-B (`wp/M2-B` — Multi-Scheme `/v1beta/*` Auth Extractor)
- [ ] T-M2.2.1 Write failing `test/unit/worker/auth_v1beta_keys.test.ts` proving `/v1/*` rejects `x-goog-api-key`/`?key=` while `/v1beta/*` accepts `Bearer`, `x-goog-api-key`, and `?key=` and sanitizes `?key=` from logs (`test(M2-B): ... (T-M2.2.1)`)
- [ ] T-M2.2.2 Run `red T-M2.2.2`, then extend `token_extractor.ts`, `middleware.ts`, and `types.ts` with `allowV1BetaHeaders` and query redaction (`feat(M2-B): ... (T-M2.2.2)`)

### M2-C (`wp/M2-C` — Pinned Key Leasing)
- [ ] T-M2.3.1 Write failing `test/integration/commons/pinned_lease.test.ts` (`409 interaction_key_unavailable`, jail check, and borrower/lender settlement) (`test(M2-C): ... (T-M2.3.1)`)
- [ ] T-M2.3.2 Run `red T-M2.3.2`, then add `PinnedKeyUnavailableError` (`src/errors/routing_errors.ts`) + `leaseSpecific` (`PoolCoordinatorDO`) + `leasePrivateById` (`KeyPoolDO`) (`feat(M2-C): ... (T-M2.3.2)`)
- [ ] T-M2.3.3 Run `red T-M2.3.3`, then wire `LeaseOrchestrator.acquirePinned(keyId, provider, ctx)` with `TenantQuotaDO` standing & CU settlement (`feat(M2-C): ... (T-M2.3.3)`)

### M2-D (`wp/M2-D` — Native `:generateContent` & `:streamGenerateContent`)
- [ ] T-M2.4.1 Write failing `test/integration/gateway/native_gemini.test.ts` (`TC-V45-11`, `TC-V45-12`) (`test(M2-D): ... (T-M2.4.1)`)
- [ ] T-M2.4.2 Run `red T-M2.4.2`, then implement `NativeGeminiHandler` (`src/worker/router/native_gemini/`) estimating `contents[]`/`systemInstruction` tokens, setting `x-goog-api-key` only, falling back across Google keys, and settling `usageMetadata` CU via `ctx.waitUntil()` (`feat(M2-D): ... (T-M2.4.2)`)

### M2-E (`wp/M2-E` — Interactions API Layer 1 & Managed Agents)
- [ ] T-M2.5.1 Write failing `test/integration/gateway/interactions_l1.test.ts` (`TC-V45-13`, `TC-V45-14`, `TC-V45-15`, and `TC-V45-25` Antigravity `environment: "remote"`, `background: true` single-settlement poll test) (`test(M2-E): ... (T-M2.5.1)`)
- [ ] T-M2.5.2 Run `red T-M2.5.2`, then implement `InteractionsHandler` (`POST`, `GET`, `DELETE /v1beta/interactions`) with tenant-scoped `interaction_affinity` lookup (`404` cross-tenant), `acquirePinned` on `previous_interaction_id`/polls/deletes, strict Layer-1 lock + idempotent `markSettledOnce` terminal billing for `antigravity-*` background agents, and `usage` CU settlement (`feat(M2-E): ... (T-M2.5.2)`)

---

## 4. Wave Merge Barriers, Route Wiring & Exit Gate
1. **Wave 1 Barrier (on `m/M2`):** Verify `M2-A..C` via `scripts/wp.sh verify-tasks`, `git merge --no-ff wp/M2-*`, delete `wp/*`, run `npm run typecheck`, launch Wave 2 (`wp/M2-D`, `wp/M2-E`).
2. **Wave 2 Barrier & Router Wiring (on `m/M2`):** Verify & `--no-ff` merge `wp/M2-D` and `wp/M2-E`; Coordinator wires `:generateContent`, `:streamGenerateContent`, and `/v1beta/interactions*` into `v1_router.ts` & `dispatcher.ts` (`feat(M2): wire native Gemini and interactions routes (T-M2.0.1)`) and ticks M2 checklist.
3. **Exit Gate & Merge:** Run `npm run gate`, then:
   ```bash
   git switch feat/v4.5
   git merge --no-ff m/M2 -m "Merge Milestone M2: Native Gemini REST and Interactions L1 pinning"
   git branch -d m/M2
   ```
