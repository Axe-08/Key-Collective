# Implementation Plan — Milestone 5 (M5): Interactions L2 Replay & ADR-006 Clustering

**Milestone Target:** Virtual Interactions (`kc_int_*`) HKDF-encrypted failover + ADR-006 Runtime Quota Co-Tripping Clustering (`FR-33`, `FR-39`, `IR-23`, `IR-24`, `AC-24`, `AC-29`)  
**Milestone Branch:** `m/M5` (branched off post-M2 `feat/v4.5`; merges cleanly after `M4` if leveraging `M4`'s Groq fallback adapter)  
**Golden Eval Cases:** `TC-V45-22`, `TC-V45-23` ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Dependencies:** `M2` merged `--no-ff` into `feat/v4.5` (and sync `feat/v4.5` post-`M4` before final `M5` merge if run concurrently).  
**Git Rule:** Strictly `--no-ff` merges (`wp/M5-*` → `m/M5` → `feat/v4.5`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart TD
    F["feat/v4.5 (post-M2)"] -->|"git switch -c m/M5"| M5["m/M5"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (3 share Agents)"]
        A1["wp/M5-A: Pure Pearson Co-Tripping Engine (T-M5.1.*)"]
        A2["wp/M5-B: Migration 0028 + ClusterRepository (T-M5.2.*)"]
        A3["wp/M5-C: HKDF Virtual History Codec (T-M5.3.*)"]
    end
    M5 --> A1 & A2 & A3
    A1 & A2 & A3 -->|"verify-tasks + git merge --no-ff + tsc"| B5_BARRIER["m/M5 (Wave 1 Merged)"]
    subgraph W2["Wave 2: Parallel Work-Package Branches (3 share Agents)"]
        B1["wp/M5-D: PoolCoordinatorDO Bitsets, Cluster Caps & 1/N Credit Split (T-M5.4.*)"]
        B2["wp/M5-E: Interactions L2 Virtual ID Replay kc_int_* (T-M5.5.*)"]
        B3["wp/M5-F: /api/admin/clusters + /api/keys Cluster Notice + UI (T-M5.6.*)"]
    end
    B5_BARRIER --> B1 & B2 & B3
    B1 & B2 & B3 -->|"verify-tasks + git merge --no-ff (+ post-M4 sync) + Gate"| G5["M5 Exit Gate -> git merge --no-ff m/M5"]
```

---

## 2. Sub-Agent Ownership Matrix

### Wave 1 (Off `m/M5`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M5-A`** | Distributed Math Engineer | `share` | `src/pool/co_tripping.ts` (new), `test/unit/pool/co_tripping.test.ts` (new) | `TC-V45-23` |
| **`wp/M5-B`** | Storage Engineer | `share` | `migrations/0028_quota_clusters.sql` (new), `src/storage/repositories/clusters/` (new), `test/storage/migration_0028.test.ts` (new SQL DDL test), `test/integration/storage/clusters_repo.test.ts` (new Miniflare D1 test) | `IR-23` |
| **`wp/M5-C`** | Crypto & Replay Codec Engineer | `share` | `src/worker/router/interactions/history_crypto.ts` (new), `test/unit/worker/history_crypto.test.ts` (new) | `TC-V45-22`, `AC-07` |

### Wave 2 (Off Post-Wave-1 `m/M5`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M5-D`** | Coordinator & Economics Engineer | `share` | `src/pool/coordinator_do.ts`, `src/router/leases/orchestrator.ts`, `test/do/coordinator_co_tripping.test.ts` (new) | `TC-V45-23` |
| **`wp/M5-E`** | Interactions Resilience Engineer | `share` | `src/worker/router/interactions/handler.ts`, `src/storage/repositories/interactions/repository.ts`, `test/integration/gateway/interactions_l2_replay.test.ts` (new) | `TC-V45-22` |
| **`wp/M5-F`** | Admin & Keys Surface Engineer | `share` | `src/worker/gateway/admin_handler.ts`, `src/worker/router/dashboard/keys/get_keys.ts`, `ui/src/lib/admin/AdminView.svelte`, `ui/src/lib/admin/AdminTabBar.svelte`, `ui/src/lib/admin/ClustersView.svelte` (new), `ui/src/lib/KeysView.svelte`, `ui/src/lib/KeysTable.svelte`, `test/integration/admin/clusters.test.ts` (new) | `FR-39`, `IR-28` |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M5-<Agent>` from `m/M5`, logs `WP_RED_LOG` before every `feat`/`fix` commit, runs `WP_BASE=m/M5 scripts/wp.sh check` before every atomic commit, never edits `docs/plans/v4_5/*.md`, and ends with `git switch --detach HEAD`.

### M5-A (`wp/M5-A` — `src/pool/co_tripping.ts`)
- [ ] T-M5.1.1 Write failing `test/unit/pool/co_tripping.test.ts` (`TC-V45-23`: identical bitsets `r = 1.0`, `r_ij >= 0.85` across `>= 3` 5-min windows, `>50%` pool trip outage suppression, unrelated keys unclustered) (`test(M5-A): ... (T-M5.1.1)`)
- [ ] T-M5.1.2 Run `red T-M5.1.2`, then implement 30-bucket × 10s bitset Pearson $r_{ij}$ engine in `src/pool/co_tripping.ts` (`feat(M5-A): ... (T-M5.1.2)`)

### M5-B (`wp/M5-B` — `0028_quota_clusters.sql` & `ClusterRepository`)
- [ ] T-M5.2.1 Write failing `test/storage/migration_0028.test.ts` (SQL DDL) and `test/integration/storage/clusters_repo.test.ts` (Miniflare D1 repository tests) (`test(M5-B): ... (T-M5.2.1)`)
- [ ] T-M5.2.2 Run `red T-M5.2.2`, then create `migrations/0028_quota_clusters.sql` and `ClusterRepository` (`upsertCluster`, `listClusters`, `getKeyClustersForTenant`) (`feat(M5-B): ... (T-M5.2.2)`)

### M5-C (`wp/M5-C` — `history_crypto.ts`)
- [ ] T-M5.3.1 Write failing `test/unit/worker/history_crypto.test.ts` covering `256 KB` payload cap and `AC-07` strict tenant HKDF subkey isolation (`test(M5-C): ... (T-M5.3.1)`)
- [ ] T-M5.3.2 Run `red T-M5.3.2`, then implement `encryptTurnHistory` and `decryptTurnHistory` via `deriveTenantKey` + AES-256-GCM (`src/crypto/encryption/`) (`feat(M5-C): ... (T-M5.3.2)`)

### M5-D (`wp/M5-D` — `PoolCoordinatorDO` & `LeaseOrchestrator` Clustering)
- [ ] T-M5.4.1 Write failing `test/do/coordinator_co_tripping.test.ts` (`TC-V45-23`) (`test(M5-D): ... (T-M5.4.1)`)
- [ ] T-M5.4.2 Run `red T-M5.4.2`, then record 429 trip bitsets, evaluate `co_tripping.ts` on 5-min alarm/settle, enforce shared cluster RPM caps, and sync `quota_clusters` to D1 in `PoolCoordinatorDO` (`feat(M5-D): ... (T-M5.4.2)`)
- [ ] T-M5.4.3 Run `red T-M5.4.3`, then divide lender CU credit by `BigInt(Math.max(1, lease.clusterSize ?? 1))` in `LeaseOrchestrator.settle()` (`feat(M5-D): ... (T-M5.4.3)`)

### M5-E (`wp/M5-E` — Interactions Layer 2 Replay)
- [ ] T-M5.5.1 Write failing `test/integration/gateway/interactions_l2_replay.test.ts` (`TC-V45-22`: `kc_int_*` normal pass, `429 RPD`/`REVOKED` failover to fresh key, `>256KB`/`store: false` exclusion) (`test(M5-E): ... (T-M5.5.1)`)
- [ ] T-M5.5.2 Run `red T-M5.5.2`, then implement `kc_int_*` encrypted history persistence and seamless inline turn replay in `interactions/handler.ts` and `interactions/repository.ts` (`feat(M5-E): ... (T-M5.5.2)`)

### M5-F (`wp/M5-F` — Admin Clusters & User Notice)
- [ ] T-M5.6.1 Write failing `test/integration/admin/clusters.test.ts` covering `GET /api/admin/clusters` and cluster notice flags on `handleGetKeys` (`test(M5-F): ... (T-M5.6.1)`)
- [ ] T-M5.6.2 Run `red T-M5.6.2`, then wire `GET /api/admin/clusters` (`admin_handler.ts`) and `quota_cluster_id` notices (`get_keys.ts`) (`feat(M5-F): ... (T-M5.6.2)`)
- [ ] T-M5.6.3 Render cluster notice banner cleanly in `KeysView.svelte`/`KeysTable.svelte` and add Admin cluster surveillance tab (`AdminView.svelte`, `AdminTabBar.svelte`, `ClustersView.svelte`) passing `check-ui-literals.mjs` (`feat(M5-F): ... (T-M5.6.3)`)

---

## 4. Wave Merge Barriers & Exit Gate
1. **Wave 1 Barrier (on `m/M5`):** Verify & `--no-ff` merge `wp/M5-A..C` onto `m/M5`, delete `wp/*`, run `npm run typecheck`, launch Wave 2 (`wp/M5-D..F`).
2. **Wave 2 Barrier (on `m/M5`):** If `m/M4` ran concurrently and landed on `feat/v4.5`, merge `feat/v4.5` `--no-ff` into `m/M5` first; verify & `--no-ff` merge `wp/M5-D..F`; tick M5 checklist (`docs(M5): complete M5 verification checklist (T-M5.0.1)`).
3. **Exit Gate & Merge:** Run `npm run gate && cd ui && npm run build`, then `git switch feat/v4.5 && git merge --no-ff m/M5 -m "Merge Milestone M5: Interactions L2 replay and ADR-006 clustering" && git branch -d m/M5`.
