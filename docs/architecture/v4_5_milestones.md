# Key Collective v4.5 — Comprehensive Milestone Roadmap

**Version:** `v4.5` (Runtime `0.3.0`)  
**Branching Policy:** All milestones are developed, tested, and EDD-verified strictly on **`feat/v4.5`**. **`develop` remains untouched** until all target milestones pass full `npm run gate` and pre-merge live checks, at which point `feat/v4.5` merges to `develop` for staging QA (`--env dev`).  
**Requirements Baseline:** [PRD_v4_5.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD_v4_5.md)  
**Testing Plan:** [v4_5_edd_testing_plan.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/QA/v4_5_edd_testing_plan.md)

---

## 1. Milestone Dependency Graph

```mermaid
flowchart LR
    M0["M0: Gate & Branch Hygiene"] --> M1["M1: Modern Catalog, Per-Model RPD & Protocol Fixes"]
    M1 --> M2["M2: Native generateContent & Interactions Layer 1"]
    M1 --> M3["M3: Embeddings, Decisions & Console UI Sync"]
    M2 --> M4["M4: Bidirectional STT/TTS & Compatibility Matrix"]
    M3 --> M4
    M2 --> M5["M5: Interactions Layer 2 Replay & ADR-006"]
    M4 --> M6["M6: Live WebSocket Proxy, Full QA & Merge to develop"]
    M5 --> M6
```

---

## 2. Milestone Breakdown & Exit Criteria

| Milestone | Name | Requirements Covered | Migrations / Infra | Primary Exit Gate |
|---|---|---|---|---|
| **M0** | **Gate & Repo Hygiene** | `AC-16`, `NFR-10` | Clean stale `docs/HANDOVER.md` & `docs/PROGRESS.md`; sync `develop` tracking strategy | `npm run gate` (`gate:fast` + `test:workers` + `test:ui` + `reachability`) exits `0` cleanly without hangs. |
| **M1** | **Core Gemini 4 / Gemma 4 Upgrade & Protocol Fixes** | `FR-27`, `FR-28`, `FR-29`, `FR-30`, `AC-17`–`AC-21`, `AC-28` | `0026_v4_5_model_quotas.sql`; `PoolCoordinatorDO` & `KeyPoolDO` per-`(key, model)` state; `catalog.ts`, `probe.ts`, `classify.ts`, `headers.ts`, `urls.ts`, `token_estimator.ts` | Golden evals `TC-V45-01`..`10` pass; live `AIza` keys probe cleanly (`201`); `verify_catalog.mjs` passes; zero false `EXTERNALLY_DRAINED`. |
| **M2** | **Native Gemini REST & Interactions Layer 1** | `FR-31`, `FR-32`, `IR-22`, `IR-26`, `AC-22`, `AC-23` | `0027_interactions_affinity.sql`; `v1_router.ts`, auth extractor (`x-goog-api-key` / `?key=`), `interactions` handler, `LeaseOrchestrator.acquirePinned` | Native `:generateContent`/`:streamGenerateContent` and `POST`/`GET`/`DELETE /v1beta/interactions` pass `TC-V45-11`..`15` on Miniflare + live key smoke. |
| **M3** | **High-RPD Utility APIs & Console/OpenAPI Sync** | `FR-34`, `FR-38`, `IR-27`, `IR-28`, `IR-29`, `AC-25` | `POST /v1/embeddings`, `:embedContent`, `POST /v1beta/decisions`; `openapi_spec.ts`; UI Playground/Docs/Model RPD hints | Embeddings (`1K RPD`), Decisions (`10K RPD`), integer CU accounting, and UI DOM tests pass (`TC-V45-16`..`17`). |
| **M4** | **Multimodal Audio (STT/TTS) & Bidirectional Fallback** | `FR-35`, `FR-36`, `FR-37`, `FR-38`, `IR-25`, `AC-26`, `AC-27` | `src/proxy/adapters/` (`compatibility.ts`, `stt.ts`, `tts.ts`, `chat_translate.ts`); `/v1/audio/transcriptions`, `/v1/audio/speech`; `413` size guard | Bidirectional Google ↔ Groq STT/TTS + chat translation pass `TC-V45-18`..`21`; incompatible fallbacks deterministically return `422`. |
| **M5** | **Interactions Layer 2 Replay & ADR-006 Co-Tripping** | `FR-33`, `FR-39`, `IR-23`, `IR-24`, `AC-24`, `AC-29` | `0028_quota_clusters.sql`; Virtual `kc_int_*` HKDF-encrypted history replay; `PoolCoordinatorDO` 30-bucket 429 bitsets & Pearson $r_{ij}$ clustering; `/api/admin/clusters` | `kc_int_*` survives mid-thread `429 RPD`/`REVOKED`; Pearson co-tripping ($r \ge 0.85$) clusters Sybil keys without false-tripping global outages (`TC-V45-22`..`23`). |
| **M6** | **Live API WebSocket Proxy & Release Readiness** | `FR-40`, `AC-30`, `NFR-08`–`NFR-12` | `GET /v1beta/live` WebSocket upgrade + session CU settlement; `package.json` → `0.3.0`; full live staging smoke checklist | WebSocket Live proxy verified (`TC-V45-24`); full EDD matrix + `npm run gate` + `ui/npm run build` green; ready to merge `feat/v4.5` → `develop`. |

---

## 3. Detailed Scope per Milestone

### Milestone 0 — Gate & Repo Hygiene
* Fix `test/integration/keys/get_keys_degraded.test.ts` (align degraded test with `0b0f4ac`'s `tenantId === "admin"` contract or test the remaining D1/coordinator degraded paths without expecting the removed `users` role query).
* Diagnose and eliminate the Miniflare `singleWorker: true` hang at `test/integration/gateway/no_capacity.test.ts` (inspect unclosed streams/fetchMock persistence/DO alarms across worker test files).
* Remove or archive stale untracked `docs/HANDOVER.md` (empty) and `docs/PROGRESS.md` (duplicate of `docs/research/PROGRESS_PHASE3_PHASEF.md`).
* Keep `develop` clean and untracked-free until `feat/v4.5` is fully certified.

### Milestone 1 — Core Gemini 4 / Gemma 4 Upgrade & Protocol Fixes
* **Catalog & Seed (`catalog.ts`, `seed_local.mjs`, `verify_catalog.mjs`):**
  * Add `gemma-4-26b-a4b-it`, `gemma-4-31b-it`, `gemini-4-hydrogen`, and Groq/Google metadata (`rpmLimit`, `tpmLimit`, `rpdLimit`, `modality`).
  * Deactivate/remove `0/0/0` `gemini-3.1-pro-preview` and deprecated `gemini-3.5-flash` / `gemini-3.7-flash` / `gemini-2.0-flash` / `gemini-2.5-flash`; calibrate scarcity-based CU weights.
* **Per-Model RPD & Drain Classifier (`coordinator_do.ts`, `key_pool_do.ts`, `post_key.ts`):**
  * Isolate `429 rpd_exhausted` and transient `503` cooldowns per `(key_id, model)`.
  * Replace hardcoded `1500` RPD comparison in `evaluateKeyClassificationOnExhaustion` with per-model `rpdLimit`.
* **Ingress & Protocol Fixes (`probe.ts`, `post_key.ts`, `headers.ts`, `urls.ts`, `classify.ts`, `token_estimator.ts`, `transformer.ts`):**
  * Allow `AIza` keys returning `403 ACCESS_DENIED` (`no_project_in_response`) to register with `provider_project_hash = NULL`.
  * Switch Google `checkProofOfLife` to `gemini-3.5-flash-lite` + `gemma-4-26b-a4b-it`.
  * Split `Authorization: Bearer` (OpenAI-compat) vs `x-goog-api-key` (native) and fix `buildProviderUrl` for `:generateContent`.
  * Unwrap `[{ "error": ... }]` JSON arrays and parse `google.rpc.RetryInfo.retryDelay`.
  * Fix `token_estimator.ts` binary/audio overcounting, enforce TPM-aware `CapabilityFilter` / `Sorter` routing, and verify `thought_signature` passthrough across streaming & non-streaming tool calls.

### Milestone 2 — Native Gemini REST & Interactions Layer 1
* Add downstream auth extraction from `x-goog-api-key` and `?key=` on `/v1beta/*` (strictly stripping client key before upstream dispatch).
* Add `POST /v1beta/models/:modelAction` (`:generateContent`, `:streamGenerateContent`) preserving native `candidates`, `usageMetadata`, and SSE frames.
* Add `POST /v1beta/interactions`, `GET /v1beta/interactions/:id`, and `DELETE /v1beta/interactions/:id`.
* Implement `0027_interactions_affinity.sql` + `LeaseOrchestrator.acquirePinned(keyId)` so every returned `interaction.id` pins follow-up turns, branches, `GET` polls, and `DELETE` calls to its owning `keyId` while preserving tenant ownership and `TenantQuotaDO` / `KeyPoolDO` enforcement.

### Milestone 3 — High-RPD Utility APIs & Console/OpenAPI Sync
* Add `POST /v1/embeddings` + `POST /v1beta/models/:model:embedContent` (`gemini-embedding-001`, `gemini-embedding-2` — 1,000 RPD).
* Add `POST /v1beta/decisions` (`gemini-decision-1` — 10,000 RPD, 256K ctx, up to 1,000 questions/req, 0 output tokens).
* Extend `ModelDef` and `calculateCu` with integer `cuPerQuestion` and `cost_ledger` modality columns (`0026_v4_5_model_quotas.sql`).
* Sync `openapi_spec.ts` and `ui/src/` (API Docs, Playground model pickers, Keys table per-model RPD/TPM badges).

### Milestone 4 — Multimodal Audio (STT/TTS) & Bidirectional Cross-Provider Adapter
* Build `src/proxy/adapters/` Canonical IR and `compatibility.ts`:
  * Enforce strict pre-fallback checks (`>131K` ctx, PDF/video, Google-only tools, strict mode) returning `422 unsupported_fallback_capability` instead of silent degradation.
  * Implement `POST /v1/audio/transcriptions` (Groq `whisper-large-v3-turbo` / `whisper-large-v3` ↔ Google `gemini-3.5-transcribe` / `gemini-3.5-flash-lite`) with `413` payload bounds.
  * Implement `POST /v1/audio/speech` (Groq `canopylabs/orpheus-*` ↔ Google `gemini-3.8-flash-lite-tts` / `3.8-flash-tts` / `3.1-flash-tts-preview` via native `:generateContent` / `interactions` `AUDIO` modality).
  * Settle integer `bigint` CU from `audio_seconds` and `output_tokens_by_modality`.

### Milestone 5 — Interactions Layer 2 Replay & ADR-006 Runtime Co-Tripping
* **Interactions Layer 2 (`kc_int_*`):**
  * Issue `kc_int_<uuid>` virtual IDs for eligible text/tool interactions; store encrypted turn history in D1/DO (`deriveTenantKey`, 24h TTL, excluding `store: false` or payloads `> 256 KB`).
  * Automatically replay saved turns onto a fresh Google key (or Groq chat adapter if compatible) when the pinned key hits `429 RPD`, `REVOKED`, or `QUARANTINED`.
* **ADR-006 Co-Tripping Clustering:**
  * Track 30 × 10s 429 bitsets per key in `PoolCoordinatorDO`; compute Pearson $r_{ij}$ with `<50%` global-outage guard; group $r_{ij} \ge 0.85$ ($\ge 3$ windows) into `quota_clusters` (`0028_quota_clusters.sql`), throttle combined cluster RPM, split credit by $1/|\text{Cluster}|$, and expose notices in `/api/keys` + `/api/admin/clusters`.

### Milestone 6 — Live API WebSocket Proxy & Release Cutover
* Add `GET /v1beta/live` WebSocket upgrade proxy to Google `BidiGenerateContent` (`gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `gemini-3.1-flash-live-preview`, `gemini-3.5-transcribe-live`, `gemini-2.5-flash-native-audio-latest`), metering session tokens/audio seconds and settling CU on close.
* Bump runtime version to `0.3.0` across `package.json`, `console_handler.ts`, and `openapi_spec.ts`.
* Execute full EDD suite, `npm run gate`, `ui/npm run build`, and pre-merge live smoke verification against `.env` credentials before merging `feat/v4.5` → `develop`.

---

## 4. Parallel Sub-Agent Execution & Branchy Git Architecture

Each milestone (`M0`–`M6`) is structured for **parallel sub-agent execution** (`invoke_subagent`) paired with a strict **3-tier `--no-ff` git tree** and **atomic 1-task-per-commit** discipline:

```text
develop  (untouched until M0–M6 certified)
  └── feat/v4.5
        ├── wp/v4.5-docs  ──(--no-ff)──▶ feat/v4.5   (granular doc commits once reviewed)
        ├── m/M0          ◀──(--no-ff)── wp/M0-A, wp/M0-B, wp/M0-C
        ├── m/M1          ◀──(--no-ff)── Wave 1: wp/M1-A..D │ Wave 2: wp/M1-E..F
        ├── m/M2          ◀──(--no-ff)── Wave 1: wp/M2-A..C │ Wave 2: wp/M2-D..E   (║ m/M3)
        ├── m/M3          ◀──(--no-ff)── Wave 1: wp/M3-A..C │ Wave 2: wp/M3-D..E   (║ m/M2)
        ├── m/M4          ◀──(--no-ff)── Wave 1: wp/M4-A..C │ Wave 2: wp/M4-D..F
        ├── m/M5          ◀──(--no-ff)── Wave 1: wp/M5-A..C │ Wave 2: wp/M5-D..F   (║ m/M4)
        └── m/M6          ◀──(--no-ff)── Wave 1: wp/M6-A..B │ Cert: T-M6.3.1
              └──(--no-ff)──▶ feat/v4.5 ──(certified --no-ff)──▶ develop
```

1. **Strict `--no-ff` Only (Never Cherry-Pick / Squash / Fast-Forward):**
   * **Forbidden:** `git cherry-pick`, `git merge --squash`, or fast-forward (`--ff`) merges on work-package, milestone, or release branches.
   * **Mandatory:** Every wave merge into `m/M<x>`, every milestone merge into `feat/v4.5`, and final promotion into `develop` uses `git merge --no-ff <branch>` so branch bubbles remain inspectable in `git log --graph`.
2. **Disjoint File Ownership & Worktree Branching:**
   * Before spawning a wave, the Coordinator creates/switches to the milestone branch `m/M<x>` off `feat/v4.5`.
   * Each writer sub-agent runs in an isolated **`Workspace: "share"`** worktree with explicitly disjoint **Owned Files** and immediately creates its own work-package branch (`git switch -c wp/M<x>-<Agent>`).
   * No two active writers in a wave may modify the same file, and **no sub-agent may edit `docs/plans/v4_5/*.md`** during execution (preventing parallel markdown conflicts; Coordinator ticks `- [x]` checkboxes on `m/M<x>` at the merge barrier).
   * At handoff, after verifying clean `git status`, each writer detaches its share worktree (`git switch --detach HEAD`) so the Coordinator on `m/M<x>` can `git merge --no-ff wp/M<x>-<Agent>` and `git branch -d wp/M<x>-<Agent>` cleanly without worktree lock errors. Coordinator merges `wp/M<x>-<Agent>` BEFORE calling `manage_subagents kill`.
3. **Granular 1-Task-Per-Commit Discipline (`T-M*` + `scripts/wp.sh`):**
   * Every commit subject matches `<type>(<scope>): <imperative summary> (T-M<milestone>.<agentNum>.<step>)` matching [scripts/wp.sh](file:///home/akshit/Projects/Key%20Collective/scripts/wp.sh) pattern `T-[0-9A-Z]+\.[0-9]+\.[0-9]+`.
   * **Zero multi-task commits:** Each commit names **exactly one** task ID.
   * **Mandatory EDD Red Log (`M0-C` adds `WP_PROGRESS_FILE` + `WP_RED_LOG`):** Sub-agents commit their failing golden test first (`test(M1-A): ... (T-M1.1.1)`). Then, **before implementing each `feat` or `fix` task ID** (which `scripts/wp.sh` checks per task), run:
     ```bash
     WP_BASE=m/M<x> WP_RED_LOG="$(git rev-parse --git-common-dir)/wp_red.log" scripts/wp.sh red T-M<x>.<n>.<step> <still-failing-test-files>
     ```
     Using `--git-common-dir` lets all parallel `Workspace: "share"` worktrees record RED proofs into the single shared repository `.git/wp_red.log`.
   * **Pre-Commit Guard:** Before every commit, sub-agents run `WP_BASE=m/M<x> scripts/wp.sh check <targeted-test-files>` (runs `forbid`, `typecheck`, targeted Vitest suites).
   * Note on `tests/storage/` vs `test/integration/`: [vitest.workers.config.ts](file:///home/akshit/Projects/Key%20Collective/vitest.workers.config.ts) runs `test/integration/**/*.test.ts` and `test/do/**/*.test.ts` in Miniflare Workers, whereas `test/storage/migration_*.test.ts` runs pure SQLite CLI DDL checks in Node; keep D1 repository tests under `test/integration/storage/`.
4. **Wave Barriers & Cross-Milestone Parallelism:**
   * **Wave 1 -> Barrier -> Wave 2 -> Wave 3 Gate:** Coordinator ticks `[x]` on `m/M<x>`, verifies each branch via `WP_PROGRESS_FILE=docs/plans/v4_5/M<x>_*.md WP_BASE=m/M<x> WP_RED_LOG="$(git rev-parse --git-common-dir)/wp_red.log" bash scripts/wp.sh verify-tasks M<x>-<Agent>`, merges each `--no-ff` onto `m/M<x>`, deletes the `wp/*` branch, and verifies `npm run typecheck`.
   * **Wave 2 & Wave 3:** Merges Wave 2 `--no-ff`, runs `npm run gate` + `cd ui && npm run build`, dispatches a read-only `research` reviewer (`Workspace: "inherit"`), and merges `m/M<x>` `--no-ff` into `feat/v4.5`.
5. **Cross-Milestone Parallelism (`M2` ║ `M3` / `M4` ║ `M5`):** After `m/M1` merges `--no-ff` into `feat/v4.5`, `m/M2` and `m/M3` touch disjoint implementation files in Waves 1–2. Merge `m/M2` `--no-ff` into `feat/v4.5` first, then run `git merge --no-ff feat/v4.5` on `m/M3` before Coordinator router wiring (`v1_router.ts`, `dispatcher.ts`) so zero route-table conflicts occur. Likewise merge `m/M4` `--no-ff` into `feat/v4.5` before `m/M5` completes final compatibility wiring & exit gate.

---

## 5. Merge & Promotion Protocol (`feat/v4.5` → `develop` → `master`)

1. **Documentation Baseline:** Once the user approves the v4.5 documentation suite, commit the planning/spec files granularly on `wp/v4.5-docs` and merge `--no-ff` into `feat/v4.5` before branching `m/M0`.
2. **Per-Milestone Rule:** Every milestone `m/M0`..`m/M6` merges `--no-ff` into `feat/v4.5` only after `WP_BASE=feat/v4.5 scripts/wp.sh forbid`, `npm run gate`, UI build (when touched), and all milestone EDD cases pass.
3. **Pre-Merge Gate to `develop`:** Only after `m/M6` lands `--no-ff` onto `feat/v4.5` with full automated + live `.env` smoke certification does `feat/v4.5` merge `--no-ff` into `develop` (triggering `.github/workflows/ci-dev.yml` `--env dev` rollout).
4. **Production Gate (`master`):** `develop` promotes to `master` via `--no-ff` only after live Dev QA sign-off passes with zero unhandled Worker/DO exceptions.
