# Implementation Plan — Milestone 1 (M1): Catalog, Per-Model RPD & Protocol Fixes

**Milestone Branch:** `m/M1` (branched off post-M0 `feat/v4.5`, merged back strictly with `--no-ff`)  
**Milestone Target:** Scarcity-weighted v4.5 Free-Tier catalog, TPM-aware `auto` routing, per-`(key, model)` RPD isolation, `AIza` `ACCESS_DENIED` registration, array error unwrapping, `RetryInfo`, header/URL split, audio token bounds, and `thought_signature` passthrough (`FR-27`–`FR-30`, `AC-17`–`AC-21`, `AC-28`)  
**Golden Eval Cases:** `TC-V45-02`–`TC-V45-10` ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Dependencies:** `M0` merged `--no-ff` into `feat/v4.5`.  
**Git Rule:** Strictly `--no-ff` merges (`wp/M1-*` → `m/M1` → `feat/v4.5`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart TD
    F["feat/v4.5 (post-M0)"] -->|"git switch -c m/M1"| M1["m/M1"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (4 share Agents)"]
        A1["wp/M1-A: Types, Scarcity Catalog, Seed & Verify Script (T-M1.1.*)"]
        A2["wp/M1-B: TPM Filter, Sorter & Audio Token Estimator (T-M1.2.*)"]
        A3["wp/M1-C: Upstream Headers, URLs, Classifier & Array/RetryInfo (T-M1.3.*)"]
        A4["wp/M1-D: Migration 0026 & Ingress Probe + post_key AIza Fix (T-M1.4.*)"]
    end
    M1 --> A1 & A2 & A3 & A4
    A1 & A2 & A3 & A4 -->|"verify-tasks + git merge --no-ff + tsc"| B1_BARRIER["m/M1 (Wave 1 Merged)"]
    subgraph W2["Wave 2: Parallel Work-Package Branches (2 share + 1 inherit Read-Only)"]
        B1["wp/M1-E: CoordinatorDO Per-Model RPD & Drain Fix + DO Tests (T-M1.5.*)"]
        B2["wp/M1-F: Chat Fallback, SSE & thought_signature + Tests (T-M1.6.*)"]
        B3["M1-G (inherit): Live .env Dry-Run Catalog & Probe Check (Read-Only)"]
    end
    B1_BARRIER --> B1 & B2
    B1 & B2 -->|"verify-tasks + git merge --no-ff"| B3
    B3 -->|"npm run gate + Research Review"| G1["m/M1 Exit Gate -> git merge --no-ff m/M1"]
```

---

## 2. Sub-Agent Ownership Matrix

### Wave 1 (Off `m/M1`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Forbidden Files |
|---|---|---|---|---|
| **`wp/M1-A`** | Catalog & CU Economist | `share` | `src/types/models.ts`, `src/router/registry/catalog.ts`, `src/router/registry/helpers.ts`, `src/router/registry/registry.ts`, `scripts/seed_local.mjs`, `scripts/verify_catalog.mjs`, `test/unit/pure/catalog_v4_5.test.ts` (new), `src/router/model_registry.test.ts` | `src/pool/**`, `src/proxy/**`, `docs/plans/**` |
| **`wp/M1-B`** | Capability & Token Engineer | `share` | `src/router/capability/token_estimator.ts`, `src/router/capability/auditor.ts`, `src/router/capability/filter.ts`, `src/router/capability/sorter.ts`, `src/router/capability/types.ts`, `test/unit/pure/tpm_routing.test.ts` (new), `test/unit/pure/token_estimator.test.ts` (new), `src/router/capability_filter.test.ts` | `src/router/registry/**`, `src/proxy/**`, `docs/plans/**` |
| **`wp/M1-C`** | Upstream Protocol Engineer | `share` | `src/proxy/upstream/headers.ts`, `src/proxy/upstream/urls.ts`, `src/proxy/upstream/classify.ts`, `src/proxy/upstream/types.ts`, `test/unit/proxy/classify_v4_5.test.ts` (new), `src/proxy/upstream_client.test.ts`, `src/proxy/upstream/urls.test.ts` | `src/ingress/**`, `src/pool/**`, `docs/plans/**` |
| **`wp/M1-D`** | Ingress & Storage Engineer | `share` | `migrations/0026_v4_5_model_quotas.sql` (new), `test/storage/migration_0026.test.ts` (new), `src/ingress/probe.ts`, `src/worker/router/dashboard/keys/post_key.ts`, `test/unit/pure/probe.test.ts`, `test/integration/keys/submit.test.ts`, `test/integration/keys/test_key.test.ts` | `src/pool/**`, `src/router/cascade/**`, `docs/plans/**` |

### Wave 2 (Off Post-Wave-1 `m/M1`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M1-E`** | Distributed State Engineer | `share` | `src/pool/coordinator_do.ts`, `src/router/leases/orchestrator.ts`, `test/do/coordinator_per_model_rpd.test.ts` (new), `test/do/coordinator.test.ts` | `TC-V45-03` |
| **`wp/M1-F`** | Chat & SSE Passthrough Engineer | `share` | `src/router/cascade/fallback.ts`, `src/worker/router/chat/handler.ts`, `src/worker/router/chat/non_streaming.ts`, `src/worker/router/chat/stream.ts`, `src/proxy/sse/transformer.ts`, `test/integration/commons/thought_signature.test.ts` (new), `src/router/cascade_router.test.ts` | `TC-V45-08` |
| **`M1-G`** | Live Catalog & Contract Verifier | `inherit` | Read-only verification (`node scripts/verify_catalog.mjs`, 1-token `.env` smoke check once `M1-A..F` land) | Live check |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M1-<Agent>` from `m/M1`, logs `WP_RED_LOG="$(git rev-parse --git-common-dir)/wp_red.log"` before each `feat`/`fix` commit while its targeted test still fails, runs `WP_BASE=m/M1 scripts/wp.sh check` before every commit, keeps `1 T-M1.* ID` per commit, never edits `docs/plans/v4_5/*.md`, and ends with `git switch --detach HEAD`.

### M1-A (`wp/M1-A` — Catalog & Scarcity CU)
- [ ] T-M1.1.1 Write failing `test/unit/pure/catalog_v4_5.test.ts` (`TC-V45-05` + v4.5 CU scarcity order + removal of `gemini-3.1-pro-preview` and deprecated Flash models) (`test(M1-A): ... (T-M1.1.1)`)
- [ ] T-M1.1.2 Extend `ModelDef` in `src/types/models.ts` (`rpmLimit`, `tpmLimit`, `rpdLimit`, `modality`, `cuPerAudioSec`, `cuPerQuestion`, `cuAudioOutPer1k`) (`refactor(M1-A): ... (T-M1.1.2)`)
- [ ] T-M1.1.3 Run `red T-M1.1.3`, then update `src/router/registry/{catalog,helpers,registry}.ts` with exact `FR-27` scarcity weights, Gemma 4 (`26b`/`31b`), `gemini-4-hydrogen`, `3.8/3.6-flash`, `3.5/3.1-flash-lite`, `antigravity-preview-latest` & `antigravity-preview-09-2026` (`modality: "agent"`, `60 RPM / 100K TPM / 100 RPD`, excluded from `auto`), Groq limits (`30 RPM / 8K TPM / 1K RPD`), and drop `0/0/0` models (`feat(M1-A): ... (T-M1.1.3)`)
- [ ] T-M1.1.4 Update `scripts/seed_local.mjs` and `scripts/verify_catalog.mjs` to match active Free Tier IDs (`chore(M1-A): ... (T-M1.1.4)`)

### M1-B (`wp/M1-B` — TPM Routing & Binary Token Estimator)
- [ ] T-M1.2.1 Write failing `test/unit/pure/tpm_routing.test.ts` (`TC-V45-04`) and `test/unit/pure/token_estimator.test.ts` (`TC-V45-09`) (`test(M1-B): ... (T-M1.2.1)`)
- [ ] T-M1.2.2 Run `red T-M1.2.2` on `token_estimator.test.ts`, then bound `input_audio`, `audio`, `inlineData`, and `file_data` estimates (`800`–`1200` nominal tokens) in `token_estimator.ts` (`fix(M1-B): ... (T-M1.2.2)`)
- [ ] T-M1.2.3 Run `red T-M1.2.3` on `tpm_routing.test.ts`, then enforce `Math.floor(model.tpmLimit * 0.85)` filtering in `auditor.ts`/`filter.ts` and scarcity `cuWeight` ordering in `sorter.ts` (`feat(M1-B): ... (T-M1.2.3)`)

### M1-C (`wp/M1-C` — Headers, URLs & Classifier)
- [ ] T-M1.3.1 Write failing `test/unit/proxy/classify_v4_5.test.ts` (`TC-V45-06`) and native header/URL tests in `src/proxy/upstream_client.test.ts` + `urls.test.ts` (`TC-V45-07`) (`test(M1-C): ... (T-M1.3.1)`)
- [ ] T-M1.3.2 Run `red T-M1.3.2` on URL/header tests, then split `rewriteHeaders` (`headers.ts`) and `buildProviderUrl` (`urls.ts`) so `/v1beta/openai/*` sets only `Authorization: Bearer` while native paths strip `/openai` and set only `x-goog-api-key` (`fix(M1-C): ... (T-M1.3.2)`)
- [ ] T-M1.3.3 Run `red T-M1.3.3` on `classify_v4_5.test.ts`, then unwrap array errors (`[{ "error": ... }]`), extract `google.rpc.RetryInfo.retryDelay`, and classify `503 UNAVAILABLE` high-demand as `upstream_error` (`shouldFallback: true`) (`fix(M1-C): ... (T-M1.3.3)`)

### M1-D (`wp/M1-D` — Migration 0026, Probe & `AIza` `ACCESS_DENIED`)
- [ ] T-M1.4.1 Write failing `test/storage/migration_0026.test.ts`, `test/unit/pure/probe.test.ts` (`TC-V45-10`), and `test/integration/keys/submit.test.ts` (`TC-V45-02`) (`test(M1-D): ... (T-M1.4.1)`)
- [ ] T-M1.4.2 Run `red T-M1.4.2` on `migration_0026.test.ts`, then add `migrations/0026_v4_5_model_quotas.sql` (`modality`, `audio_seconds`, `question_count` on `cost_ledger`) (`feat(M1-D): ... (T-M1.4.2)`)
- [ ] T-M1.4.3 Run `red T-M1.4.3` on `probe.test.ts`, then update `PROOF_MODELS_GOOGLE` in `probe.ts` to `["gemini-3.5-flash-lite", "gemma-4-26b-a4b-it"]` (`feat(M1-D): ... (T-M1.4.3)`)
- [ ] T-M1.4.4 Run `red T-M1.4.4` on `submit.test.ts`, then handle `{ unavailable: "no_project_in_response" }` in `post_key.ts` by logging `gcp_probe_unavailable_fallback` and accepting `projectHash = null` (while still enforcing `project_hash_registry` when disclosed) (`fix(M1-D): ... (T-M1.4.4)`)

### M1-E (`wp/M1-E` — Coordinator Per-Model RPD & Drain Classifier)
- [ ] T-M1.5.1 Write failing `test/do/coordinator_per_model_rpd.test.ts` (`TC-V45-03`) (`test(M1-E): ... (T-M1.5.1)`)
- [ ] T-M1.5.2 Run `red T-M1.5.2`, then isolate `cooldown_until` & `rpd_exhausted_until` per `(key_id, model)` in `PoolCoordinatorDO` SQLite `key_model_stats` and pass `model` through `LeaseOrchestrator` (`feat(M1-E): ... (T-M1.5.2)`)
- [ ] T-M1.5.3 Run `red T-M1.5.3`, then replace hardcoded `1500` in `evaluateKeyClassificationOnExhaustion` with per-model catalog `rpdLimit` (`fix(M1-E): ... (T-M1.5.3)`)
- [ ] T-M1.5.4 Set short `15s` `(key_id, model)` cooldown on `503 UNAVAILABLE` demand spikes cleanly without key quarantine (`feat(M1-E): ... (T-M1.5.4)`)

### M1-F (`wp/M1-F` — `thought_signature` & `reasoning_effort` Passthrough)
- [ ] T-M1.6.1 Write failing `test/integration/commons/thought_signature.test.ts` (`TC-V45-08`) (`test(M1-F): ... (T-M1.6.1)`)
- [ ] T-M1.6.2 Run `red T-M1.6.2`, then preserve `extra_content.google.thought_signature` across `SSEStreamTransformer`, `non_streaming.ts`, `handler.ts`, and `fallback.ts` (stripping on Google→Groq fallback and guarding `reasoning_effort: "none"`) (`fix(M1-F): ... (T-M1.6.2)`)

---

## 4. Wave Merge Barriers & M1 Exit Gate
1. **Wave 1 Barrier (on `m/M1`):** Coordinator ticks `[x]` on Wave 1 checklists, runs `verify-tasks` for `M1-A..D`, executes `git merge --no-ff wp/M1-A`..`D` onto `m/M1`, deletes `wp/*` branches, and verifies `npm run typecheck`.
2. **Wave 2 Barrier (on `m/M1`):** Coordinator ticks `[x]` on Wave 2 checklists, runs `verify-tasks` for `M1-E..F`, executes `git merge --no-ff wp/M1-E` and `wp/M1-F`, runs `M1-G` read-only live checks (`verify_catalog.mjs` + 1-token `.env` smoke) and `npm run gate`, and dispatches a `research` reviewer for `GEMINI.md` & `scripts/baselines.json` audit.
3. **Merge Milestone onto `feat/v4.5`:**
   ```bash
   git switch feat/v4.5
   git merge --no-ff m/M1 -m "Merge Milestone M1: v4.5 catalog, per-model RPD, and protocol fixes"
   git branch -d m/M1
   ```
