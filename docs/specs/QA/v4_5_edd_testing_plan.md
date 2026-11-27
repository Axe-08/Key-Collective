# Key Collective v4.5 — Eval-Driven Development (EDD) & Testing Plan

**Date:** 2026-11-27  
**Branch:** `feat/v4.5`  
**Golden Benchmark Fixture:** [v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml)  
**Requirements Covered:** [PRD_v4_5.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD_v4_5.md) (`FR-27`–`FR-40`, `AC-16`–`AC-30`)

---

## 1. EDD Methodology & Non-Negotiable Rules

Per the project's **Eval-Driven Development** discipline and [qa_defense_plan.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/QA/qa_defense_plan.md):
1. **Golden Cases First:** Every heuristic, routing rule, adapter, and state machine starts with deterministic failing golden test assertions derived from [v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml) **before** writing implementation code.
2. **Zero SQL Mocks:** All D1 storage and DO integration tests run against real Miniflare SQLite (`vitest.workers.config.ts`) enforced by `scripts/check-no-sql-mocks.mjs`.
3. **Zero Baselines Regression:** `scripts/check-baselines.mjs`, `scripts/check-ui-literals.mjs`, and `scripts/reachability.mjs` must remain strictly within or below [baselines.json](file:///home/akshit/Projects/Key%20Collective/scripts/baselines.json).
4. **Live Provider Contract Fixtures:** Upstream error/response fixtures must match real captured payloads (`403 ACCESS_DENIED`, `[{ "error": ... }]`, `RetryInfo.retryDelay`, `thought_signature`, `usageMetadata`, `output_tokens_by_modality`).

---

## 2. Multi-Layer Test Pyramid

| Layer | Runner / Config | Scope & Invariants Verified | Target Threshold |
|---|---|---|---|
| **L1: Static & Guard Checks** | `npm run typecheck`, `check-no-sql-mocks.mjs`, `check-ui-literals.mjs`, `check-baselines.mjs`, `reachability.mjs` | Zero `any`, zero SQL mocks, zero invented UI strings, zero dead source modules, baseline swallow/console caps respected | 0 errors |
| **L2: Pure & Unit Suite** | `vitest run` (`vitest.config.ts`) | Catalog scarcity weights, TPM-aware `CapabilityFilter`/`Sorter`, `parseErrorBody` array unwrap, `RetryInfo` parser, `token_estimator` audio/binary bounds, compatibility matrix, `bigint` CU math, Pearson $r_{ij}$ correlation math | 100% deterministic pass; $\ge 90\%$ branch coverage on new pure modules |
| **L3: Workers / DO / D1 Integration** | `vitest run -c vitest.workers.config.ts` | Real Miniflare D1 migrations (`0001`–`0028`), `PoolCoordinatorDO` per-model cooldowns & co-tripping bitsets, `KeyPoolDO`, `TenantQuotaDO`, `LeaseOrchestrator` pinned leases, native `:generateContent`, Interactions L1/L2, Embeddings/Decisions, STT/TTS adapters (`fetchMock`), Live WS handshake | 100% AC-16..AC-30 coverage; zero hangs under `singleWorker: true` |
| **L4: UI Node & DOM Suite** | `npm run test:ui` (`ui/vitest.config.ts`, `ui/vitest.dom.config.ts`) | Svelte 5 API Docs / Playground / Keys RPD badges / Admin Clusters rendering, zero polling regressions, no invented literals | 100% pass |
| **L5: Live Provider Smoke (Non-CI Manual/Staging)** | `scripts/verify_catalog.mjs` + targeted `.env` smoke script | Live `AIza` + Groq keys against real `ai.google.dev` and `api.groq.com` endpoints (1-token / minimal probes, secret-redacted logs) | 0 missing catalog IDs; all active endpoints return 200 or typed 503 fallback |

---

## 3. Golden Eval Matrix (Mapped to Milestones & Acceptance Criteria)

| Golden ID | Milestone | AC | Scenario & Deterministic Assertion |
|---|---|---|---|
| **TC-V45-01** | M0 | AC-16 | Full `npm run gate` (`gate:fast`, `test:workers`, `test:ui`, `reachability`) exits `0` with no hang in `no_capacity.test.ts` and passing `get_keys_degraded.test.ts`. |
| **TC-V45-02** | M1 | AC-17 | `AIza` key whose GCP probe returns `403 ACCESS_DENIED` (no `consumer`) submits as `COMMUNITY` (`201`, `provider_project_hash = NULL`); `AIza` key disclosing `projects/<NUM>` still enforces `project_hash_registry` (`409`). |
| **TC-V45-03** | M1 | AC-18 | Key receives `429 rpd_exhausted` on `gemini-3.8-flash` after 20 dispatches: `(key, gemini-3.8-flash)` enters cooldown, `(key, gemini-3.5-flash-lite)` & `(key, gemma-4-31b-it)` remain leaseable, and `drain_state` stays `OK`. |
| **TC-V45-04** | M1 | AC-19 | `auto` with `estimatedPromptTokens = 2_000` picks `gemma-4-26b-a4b-it` / `31b-it` / Groq ahead of `20 RPD` Flash/Hydrogen; `estimatedPromptTokens = 25_000` skips `8K`/`16K TPM` models and selects `gemini-3.5-flash-lite`. |
| **TC-V45-05** | M1 | AC-19 | `coder-high` resolves to `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemma-4-31b-it` → `openai/gpt-oss-120b`; `gemini-3.1-pro-preview` is never selected. |
| **TC-V45-06** | M1 | AC-20 | Array-wrapped upstream error `[{ "error": { "code": 503, "status": "UNAVAILABLE" } }]` classifies as transient fallback; `429` with `RetryInfo.retryDelay: "16s"` (no `retry-after` header) sets `cooldownUntilMs = now + 16_000`. |
| **TC-V45-07** | M1 | AC-20 | `headers.ts` injects **only** `Authorization: Bearer` on `/v1beta/openai/*` and **only** `x-goog-api-key` on native endpoints; `buildProviderUrl("google", ":generateContent", "gemini-3.5-flash-lite")` produces `.../v1beta/models/gemini-3.5-flash-lite:generateContent`. |
| **TC-V45-08** | M1 | AC-21 | Streaming & non-streaming tool calls preserve `extra_content.google.thought_signature` on `choices[0].message` / SSE `delta` and forward Turn 2 signatures cleanly to Google (while stripping them on Google→Groq fallback). |
| **TC-V45-09** | M1 | AC-28 | Message containing 500 KB base64 `input_audio` estimates bounded nominal tokens instead of `length / 4` (`~125K` tokens), avoiding false `400` context-window failure. |
| **TC-V45-10** | M1 | FR-29 | Google `checkProofOfLife` hits `gemini-3.5-flash-lite` (fallback `gemma-4-26b-a4b-it`), burning `0` RPD of `gemini-3.8-flash` / `gemini-4-hydrogen`. |
| **TC-V45-11** | M2 | AC-22 | `POST /v1beta/models/gemini-3.5-flash-lite:generateContent` with KC token in `x-goog-api-key` or `?key=` proxies using leased upstream key, strips KC token, returns native `candidates`, and settles `usageMetadata` `bigint` CU. |
| **TC-V45-12** | M2 | AC-22 | `:streamGenerateContent?alt=sse` relays native SSE chunks and settles `usageMetadata` via `ctx.waitUntil()`. |
| **TC-V45-13** | M2 | AC-23 | `POST /v1beta/interactions` (no `previous_interaction_id`) distributes across pool keys; `previous_interaction_id` Turn 2, branching `int_1 → int_2A/2B`, `GET /v1beta/interactions/:id`, and `DELETE` all pin to creating `keyId`. |
| **TC-V45-14** | M2 | AC-23 | Cross-tenant `GET /v1beta/interactions/:id` or `previous_interaction_id` returns `404` (strict tenant isolation); pinned turn still checks `TenantQuotaDO` jail & accrues borrower debt. |
| **TC-V45-15** | M2 | AC-23 | Layer 1 pinned turn when `keyId` is `RPD`-exhausted or `REVOKED` returns deterministic `409 interaction_key_unavailable`. |
| **TC-V45-16** | M3 | AC-25 | `POST /v1/embeddings` (`gemini-embedding-001`) and `:embedContent` (`gemini-embedding-2`) return embeddings and settle token-based `bigint` CU. |
| **TC-V45-17** | M3 | AC-25 | `POST /v1beta/decisions` (`gemini-decision-1`) forwards `noul`/`choice`/`score` questions, returns calibrated probabilities, and settles `bigint` CU from input tokens + question count. |
| **TC-V45-18** | M4 | AC-26 | `POST /v1/audio/transcriptions` routes to Groq `whisper-large-v3-turbo` and falls back cleanly to Google `gemini-3.5-transcribe` / `gemini-3.5-flash-lite` on Groq `429`. |
| **TC-V45-19** | M4 | AC-26 | `POST /v1/audio/speech` routes to Groq `canopylabs/orpheus-v1-english` and translates to Google `gemini-3.8-flash-lite-tts` native `AUDIO` payload on Groq `429`, returning valid audio bytes + settling `bigint` CU. |
| **TC-V45-20** | M4 | AC-27 | Exhausted Google keys on `>131K` token prompt, PDF input, or strict multi-speaker TTS returns `422 unsupported_fallback_capability` rather than silently corrupting the request on Groq. |
| **TC-V45-21** | M4 | NFR-09 | Oversized multipart audio upload (`> MAX_AUDIO_BYTES`) rejects with `413` before full heap buffering. |
| **TC-V45-22** | M5 | AC-24 | Layer 2 virtual ID `kc_int_*` routes normally to `key_A`; when `key_A` is marked `REVOKED` or `rpd_exhausted`, Turn 3 replays encrypted turns onto `key_B` and updates mapping seamlessly. |
| **TC-V45-23** | M5 | AC-29 | Keys `K_A` and `K_B` co-tripping `429` below individual RPM across $\ge 3$ 5-min windows ($r_{ij} \ge 0.85$, $<50\%$ pool affected) cluster into `QuotaCluster` (shared RPM cap + $1/2$ CU credit); $>50\%$ simultaneous 429s do not cluster. |
| **TC-V45-24** | M6 | AC-30 | WebSocket upgrade to `/v1beta/live?model=gemini-3.8-live` verifies KC auth, leases key without leaking `x-goog-api-key` to client, relays frames, and settles CU on disconnect. |
| **TC-V45-25** | M2 | AC-23 | `POST /v1beta/interactions` with `agent: "antigravity-preview-latest"`, `environment: "remote"`, `background: true` stays Layer-1 pinned across `GET` status polls and settles CU once upon terminal `completed` usage (never L2 replayed or Groq-translated). |

---

## 4. Red–Green–Verify Workflow & Granular Commit Discipline

Per [scripts/wp.sh](file:///home/akshit/Projects/Key%20Collective/scripts/wp.sh) and the v4.5 3-tier `--no-ff` git policy ([v4_5_milestones.md](file:///home/akshit/Projects/Key%20Collective/docs/architecture/v4_5_milestones.md#L95)):
1. **Branch Setup:** Coordinator cuts milestone branch `m/M<x>` from `feat/v4.5`; each parallel `share` sub-agent cuts its own work-package branch `wp/M<x>-<Agent>`.
2. **Red Commit (`test(...)`) & Per-Task Red Log:** Write the milestone's `TC-V45-*` tests, prove they fail before implementation (`WP_BASE=m/M<x> WP_RED_LOG="$(git rev-parse --git-common-dir)/wp_red.log" scripts/wp.sh red T-M<x>.<agent>.1 <test files>`), verify `forbid` + `typecheck` via `WP_BASE=m/M<x> scripts/wp.sh check`, and commit strictly as **Commit 1** (`test(M<x>-<Agent>): ... (T-M<x>.<agent>.1)`). Before implementing any subsequent `feat` or `fix` task ID, record its red check with `WP_RED_LOG` while its targeted test is still failing so `scripts/wp.sh verify-tasks` passes cleanly. Note: pure SQLite DDL tests belong in `test/storage/migration_*.test.ts`, while Miniflare D1/DO integration tests belong under `test/integration/**` or `test/do/**` per [vitest.workers.config.ts](file:///home/akshit/Projects/Key%20Collective/vitest.workers.config.ts).
3. **Granular Green Commits (`feat` / `fix` / `chore`):** Implement one atomic task per commit (`T-M<x>.<agent>.2`, `.3`, ...), running `WP_BASE=m/M<x> scripts/wp.sh check <affected test files>` before each commit. Never combine multiple `T-*` IDs into one commit.
4. **Verify & `--no-ff` Merge:** Detach worktree HEAD cleanly (`git switch --detach HEAD`); Coordinator merges each sub-agent branch onto `m/M<x>` with `git merge --no-ff` (never `cherry-pick`, `--ff`, or `--squash`), runs full `npm run gate`, `cd ui && npm run build`, `scripts/verify_catalog.mjs`, and redacted `.env` smoke checks when touching provider endpoints, then merges `m/M<x>` `--no-ff` into `feat/v4.5`.
5. **Gate to `develop`:** Merge `feat/v4.5` into `develop` via `--no-ff` only after **M0–M6** are certified green.
