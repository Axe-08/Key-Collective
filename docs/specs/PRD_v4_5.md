# Key Collective v4.5 — Product Requirements & Architecture Extension Specification

> **Version Transition:** `v4.0` (OpenAI-Compat Text/Vision Commons) → **`v4.5`** (Full Free-Tier Multi-Surface Gemini + Groq Commons)  
> **Document Type:** Product & System Requirements Specification (Delta over [PRD.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD.md))  
> **Target Runtime Package Version:** `0.3.0` (`package.json`)  
> **Branch:** `feat/v4.5` (promotes to `develop` only after full EDD verification)  
> **Governing Constitution:** [GEMINI.md](file:///home/akshit/Projects/Key%20Collective/GEMINI.md) (all 7 invariants remain non-negotiable)  
> **Inputs:** [v4_5_ecosystem_and_probe_research.md](file:///home/akshit/Projects/Key%20Collective/docs/research/v4_5_ecosystem_and_probe_research.md), [v4_5_system_changes_and_incompatibilities.md](file:///home/akshit/Projects/Key%20Collective/docs/research/v4_5_system_changes_and_incompatibilities.md)

---

## 1. Mission, Scope & Non-Goals

### 1.1 v4.5 Goal
Expand Key Collective from a single-surface OpenAI-compatible text/vision gateway into a **full Free-Tier multi-modal, multi-protocol reciprocal commons** that unlocks every zero-billing capability offered by Google AI Studio and GroqCloud — while fixing the quota-accounting, ingress-probe, and test-gate regressions surfaced by late-2026 provider changes.

### 1.2 In-Scope Capabilities (Free Tier Verified)
1. **Modern Text, Reasoning, Code & Vision (`v1/chat/completions`, `v1beta/models/*`, `v1beta/interactions`):**
   * Google workhorses: `gemma-4-26b-a4b-it`, `gemma-4-31b-it` (14,400 RPD / 16K TPM), `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` (500 RPD / 250K TPM, sunset `2027-05-07`), `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash` (20 RPD / 250K TPM).
   * Groq workhorses: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` (1,000 RPD / 8K TPM).
2. **Native Gemini REST & Interactions API:**
   * `POST /v1beta/models/:model:generateContent` & `:streamGenerateContent`
   * `POST /v1beta/interactions`, `GET /v1beta/interactions/:id`, `DELETE /v1beta/interactions/:id`
3. **High-RPD Utility Endpoints:**
   * **Embeddings:** `POST /v1/embeddings` & `:embedContent` (`gemini-embedding-001`, `gemini-embedding-2` — 1,000 RPD).
   * **Decisions:** `POST /v1beta/decisions` (`gemini-decision-1` — 10,000 RPD, zero output tokens).
4. **Audio Modalities (Bidirectional Google ↔ Groq):**
   * **Speech-to-Text (STT):** `POST /v1/audio/transcriptions` (`gemini-3.5-transcribe` / Flash ↔ Groq `whisper-large-v3-turbo`, `whisper-large-v3`).
   * **Text-to-Speech (TTS):** `POST /v1/audio/speech` + native audio output (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview` ↔ Groq `canopylabs/orpheus-v1-english`, `canopylabs/orpheus-arabic-saudi`).
5. **Real-Time WebSocket Live Proxy:**
   * `GET /v1beta/live` / Gemini `BidiGenerateContent` WebSocket upgrade (`gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `gemini-3.5-transcribe-live`, `gemini-2.5-flash-native-audio-latest`).
6. **Runtime Anti-Sybil Evolution (`ADR-006`):**
   * Telemetric quota co-tripping detection in `PoolCoordinatorDO` for `AQ.` and `403 ACCESS_DENIED` `AIza` keys lacking GCP project metadata.

### 1.3 Explicit Non-Goals (Paid-Only `0 / 0 / 0` Exclusions)
Key Collective **must not** route or advertise models that carry `0 / 0 / 0` quota on Google AI Studio Free Tier:
* Paid-only Gemini 4 variants: `gemini-4-neon`, `gemini-4-argon`, `gemini-4-carbon`.
* Pro models: `gemini-3.1-pro-preview`, `gemini-2.5-pro`.
* Image generation (`Nano Banana*`, `gemini-3*-image*`, `gemini-2.5-flash-image`) and video/music-clip generation (`genie-4`, `gemini-omni-*`, `lyria-3-pro/clip`, `veo`).
* Free-tier Search/Map grounding on Gemini 3+ (`0/0`).

---

## 2. Constitutional Invariants (Inherited & Extended)

1. **Strict TypeScript (No `any`):** Across Workers, Durable Objects, adapters, and Svelte 5 UI.
2. **Zero Plaintext Keys:** AES-256-GCM + 12-byte nonces via per-tenant HKDF subkeys (`deriveTenantKey`).
3. **Per-Tenant DO Isolation:** `KEY_POOL` and `TENANT_QUOTA` strictly isolated per `tenantId`.
4. **Integer Credit Units (`bigint` CU):** Zero floats, zero currency/microdollars across token, audio-second, and decision-question accounting.
5. **DO Transactional Storage for Hot State:** Per-`(key, model)` cooldowns, circuit breakers, interaction pinning/virtual state, and co-tripping bitsets survive DO eviction.
6. **Non-Blocking Telemetry:** Hot-path responses never wait on D1 writes in production (`ctx.waitUntil()`).
7. **Strict Quality Gate (`npm run gate`):** Typecheck, unit, Workers integration, UI node/DOM, reachability, baseline, and literal checks all pass cleanly.

---

## 3. Functional Requirements (`FR-27` – `FR-40`)

### FR-27: Per-`(key, model)` Quota Registry & Scarcity-Weighted Catalog
* **Model Registry (`src/router/registry/catalog.ts`):**
  * Replace `gemini-3.1-pro-preview`, `gemini-3.5-flash`, and `gemini-3.7-flash` active routes with verified Free Tier models (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.6-flash`, `gemini-3.8-flash`, `gemini-4-hydrogen`, `gemini-embedding-001`, `gemini-embedding-2`, `gemini-decision-1`, `gemini-3.5-transcribe`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`, and Live models).
  * Each `ModelDef` records provider free-tier baselines: `rpmLimit`, `tpmLimit`, `rpdLimit`, `modality` (`"chat" | "embedding" | "decision" | "stt" | "tts" | "live" | "agent"`), and scarcity-calibrated `bigint` CU weights (`cuBase` anchored to RPD scarcity; token/modality weights anchored to TPM/compute cost):

| Class / Models | Free RPD | `cuBase` | `cuInPer1k` | `cuOutPer1k` | `cuWeight` | Other (`bigint` CU) |
|---|---:|---:|---:|---:|---:|---|
| `GEMMA_4_26B` (`gemma-4-26b-a4b-it`) | 14,400 | `2n` | `1n` | `1n` | `4n` | `cuCachedPer1k: 0n` |
| `GEMMA_4_31B` (`gemma-4-31b-it`) | 14,400 | `3n` | `1n` | `2n` | `6n` | `cuCachedPer1k: 0n` |
| `GROQ_SMALL` (`openai/gpt-oss-20b`) | 1,000 | `4n` | `1n` | `1n` | `6n` | `cuCachedPer1k: 0n` |
| `FLASH_LITE` (`gemini-3.5-flash-lite`, `3.1-flash-lite`) | 500 | `8n` | `1n` | `2n` | `11n` | `cuCachedPer1k: 0n` |
| `GROQ_LARGE` (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) | 1,000 | `6n` | `2n` | `4n` | `12n` | `cuCachedPer1k: 0n` |
| `FLASH` (`gemini-3.8-flash`, `3.6-flash`) | 20 | `25n` | `2n` | `6n` | `33n` | `cuCachedPer1k: 0n` |
| `HYDROGEN` (`gemini-4-hydrogen`) | 20 | `40n` | `4n` | `12n` | `56n` | `cuCachedPer1k: 1n` |
| `EMBEDDING` (`gemini-embedding-001`, `embedding-2`) | 1,000 | `2n` | `1n` | `0n` | `3n` | — |
| `DECISION` (`gemini-decision-1`) | 10,000 | `1n` | `1n` | `0n` | `2n` | `cuPerQuestion: 1n` |
| `GROQ_STT` (`whisper-large-v3-turbo`, `v3`) | 2,000 | `4n` | `0n` | `0n` | `4n` | `cuPerAudioSec: 1n` |
| `GOOGLE_STT` (`gemini-3.5-transcribe`) | 25 | `25n` | `1n` | `2n` | `28n` | `cuPerAudioSec: 2n` |
| `GROQ_TTS` (`canopylabs/orpheus-*`) | 100 | `10n` | `2n` | `0n` | `12n` | `cuPerAudioSec: 2n` |
| `GOOGLE_TTS` (`3.8-flash-lite-tts`, `3.8-flash-tts`, `3.1-flash-tts`) | 10 | `40n` | `2n` | `0n` | `42n` | `cuAudioOutPer1k: 8n`, `cuPerAudioSec: 4n` |
| `GOOGLE_LIVE` (`3.8-live`, `3.5-transcribe-live`, etc.) | Unlim (TPM) | `10n` | `2n` | `4n` | `16n` | `cuAudioOutPer1k: 6n` |
| `ANTIGRAVITY` (`antigravity-preview-latest`, `09-2026`) | 100 | `15n` | `2n` | `6n` | `23n` | `modality: "agent"` (L1-only, excluded from `auto`) |
* **Coordinator Per-Model Isolation (`PoolCoordinatorDO` & `KeyPoolDO`):**
  * When a key receives `429 rpd_exhausted` for model `M`, cooldown and exhaustion tracking apply to `(key_id, M)` — **not** locking out sibling models on the same key (e.g., exhausting `20 RPD` on `gemini-3.8-flash` leaves `500 RPD` on `gemini-3.5-flash-lite` and `14,400 RPD` on `gemma-4-31b-it` active).
  * `evaluateKeyClassificationOnExhaustion` compares `key_model_stats.dispatches_today` against `M`'s `rpdLimit` (e.g., `20` for Flash, `500` for Flash-Lite, `1,000` for Groq `gpt-oss`, `14,400` for Gemma 4), eliminating the `1500` false-`EXTERNALLY_DRAINED` bug.
  * When `503` transient high-demand occurs (e.g., Gemma 4 demand spike), apply a short model-level cooldown (`15s`–`30s`) and fall back immediately without marking the key invalid.

### FR-28: TPM-Aware & Context-Aware `auto` Routing
* `CapabilityFilter` and `Sorter` must enforce Free Tier **TPM ceilings** alongside `contextWindow`:
  * Exclude models whose `tpmLimit` is smaller than `estimatedPromptTokens` (with a configurable safety margin, e.g., `effectiveTpmThreshold = Math.floor(tpmLimit * 0.85)`).
  * For `model = "auto"` with `estimatedPromptTokens <= 12_000`, rank `gemma-4-26b-a4b-it` / `gemma-4-31b-it` / Groq (`gpt-oss-20b`, `qwen3.8-27b`, `gpt-oss-120b`) ahead of scarce `20 RPD` Gemini models.
  * For `estimatedPromptTokens > 12_000` or requests carrying PDFs/audio/video parts, bypass `8K`/`16K TPM` models immediately and route directly to `gemini-3.5-flash-lite` (`250K TPM`, `500 RPD`), escalating to `gemini-3.6-flash` / `gemini-3.8-flash` / `gemini-4-hydrogen` when required.
  * Preserve `coder-high` alias chain as: `["gemini-4-hydrogen", "gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"]` and `smart-fast` as `["gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"]`.

### FR-29: Non-Destructive Key Ingress (`AIza` & `AQ.`) & Low-Cost Proof-of-Life
* **Graceful GCP Probe Fallback (`src/ingress/probe.ts`, `post_key.ts`):**
  * Retain `project_hash_registry` dedup whenever `forceErrorGcpProbe` extracts `projects/<NUM>`.
  * When Google returns `403 PERMISSION_DENIED` (`ACCESS_DENIED`) with `no_project_in_response` (no `consumer`, `containerInfo`, `Help`, or `ResourceInfo`), treat `projectHash` as `null` (identical to `AQ.` tokens) instead of rejecting valid `AIza` `COMMUNITY` keys with `422 project_unverifiable`.
* **Quota-Preserving Proof-of-Life:**
  * `checkProofOfLife` for Google uses **`gemini-3.5-flash-lite`** (`500 RPD`) and **`gemma-4-26b-a4b-it`** (`14,400 RPD`) as primary/secondary probe models instead of deprecated/20-RPD `gemini-3.5-flash`.
* **Accurate Default Key Limits:**
  * Replace hardcoded `15/1500` (Google) and `30/14400` (Groq) assumptions with provider/model-aware defaults in UI/D1 display and coordinator enforcement.

### FR-30: Upstream Protocol Hardening (`headers`, `urls`, `classify`, `thought_signature`, `token_estimator`)
* **Strict Auth Header & URL Separation:**
  * OpenAI-compat routes (`/v1beta/openai/*`) send **only** `Authorization: Bearer <key>`.
  * Native Google routes (`/v1beta/models/*`, `/v1beta/interactions`, `/v1beta/decisions`, `/v1beta/live`) send **only** `x-goog-api-key: <key>`.
  * Fix `buildProviderUrl` (`src/proxy/upstream/urls.ts`) so native Gemini paths resolve to `https://generativelanguage.googleapis.com/v1beta/models/<model>:...` (never `/v1beta/openai/models/...`).
* **Array Error Unwrapping & `RetryInfo` Parsing (`src/proxy/upstream/classify.ts`):**
  * Unwrap top-level JSON arrays (`[{ "error": ... }]` → first element) in `parseErrorBody` and `hasGeminiPerDayQuotaViolation`.
  * Parse `google.rpc.RetryInfo.retryDelay` (e.g. `"16s"`, `"1.5s"`) from `429` JSON payloads whenever the HTTP `retry-after` header is absent.
  * Classify `503 UNAVAILABLE` / `"experiencing high demand"` as `upstream_error` with short transient model fallback (`shouldFallback: true`).
* **Thinking & `thought_signature` Roundtrip:**
  * Preserve `extra_content` / `thought_signature` on both non-streaming `choices[].message` and streaming SSE chunks (`SSEStreamTransformer`), and forward incoming `messages[].tool_calls[].extra_content` / `thought_signature` untouched on Google routes (stripping Google-only `extra_content.google` fields when falling back to Groq).
  * Validate/map `reasoning_effort: "none"` cleanly (strip or return `400` with guidance when targeting Gemini 3/4 where thinking cannot be disabled, rather than tripping keys).
* **Binary / Audio Token Estimation (`src/router/capability/token_estimator.ts`):**
  * Assign bounded nominal token estimates for `input_audio`, `audio`, `inlineData`, and `file_data` parts instead of `JSON.stringify(part).length / 4`.

### FR-31: Native Gemini REST Passthrough (`:generateContent` & `:streamGenerateContent`)
* Expose `POST /v1beta/models/:modelAction` (matching `:generateContent` and `:streamGenerateContent`) on `api.*` (`v1_router.ts`).
* Authenticate downstream clients via Key Collective token in `x-goog-api-key`, `Authorization: Bearer`, or `?key=` (always verified against `auth_tokens`, never forwarded upstream).
* Support Gemini-native `contents`, `systemInstruction`, `tools`, `generationConfig`, `thinkingConfig`, and `safetySettings`; pass upstream `candidates` / SSE streams untouched while extracting `usageMetadata` for `calculateCu` and `LeaseOrchestrator.settle`.
* Fallback across healthy Google keys/models; if all Google keys are exhausted, either translate compatible text/tool `contents` → Groq `/chat/completions` (unless `x-kc-strict-provider: true`) or return `422 unsupported_fallback_capability` / `503 no_capacity`.

### FR-32: Interactions API Support — Layer 1 Key Pinning (`v1beta/interactions`)
* Expose `POST /v1beta/interactions`, `GET /v1beta/interactions/:id`, and `DELETE /v1beta/interactions/:id` on `api.*`.
* **Routing Rule (Explicit Request Signal):**
  * `POST` **without** `previous_interaction_id` → free pool dispatch across any healthy Google key (`LeaseOrchestrator.acquire`), recording `interaction.id → { keyId, tenantId, ownerTenantId, model, createdAt, expiresAt }`.
  * `POST` **with** `previous_interaction_id`, plus `GET /v1beta/interactions/:id` and `DELETE /v1beta/interactions/:id` → look up every interaction ID in `interaction_affinity` (supporting branching and background polling) and acquire a **pinned lease** specifically for `keyId`.
* **Fairness & Isolation Guard:**
  * Pinned leases still enforce tenant ownership (`tenant_id === authContext.tenantId` — cross-tenant lookup returns `404`), `TenantQuotaDO` jail/standing checks, `KeyPoolDO`/`PoolCoordinatorDO` RPM/cooldown checks, and normal CU debit/credit settlement.
  * When a pinned key is exhausted (`RPD`/`REVOKED`) and Layer 2 replay is not enabled, return `409 interaction_key_unavailable` with actionable error code.
* **Managed Agent / Antigravity Rule (`antigravity-preview-latest`, `antigravity-preview-09-2026`):**
  * Supports `agent` calls on `/v1beta/interactions` with `environment: "remote"` and `background: true` (`60 RPM / 100K TPM / 100 RPD` free tier).
  * Because upstream allocates a stateful cloud sandbox (`environment_id`), agent interactions **must remain strictly Layer-1 pinned** (never Layer-2 replayed or Groq-translated) and must mark settlement atomically on `interaction_affinity` (`settled = 1`) so CU is charged **once** when a terminal `GET /v1beta/interactions/:id` poll returns `usage`, never on `"in_progress"` polls.

### FR-33: Interactions Resilience — Layer 2 Virtual IDs & Encrypted Replay (Optional / Opt-In)
* When enabled (default for text/tool interactions or via `x-kc-virtual-interaction: true`):
  * Key Collective issues a virtual ID `kc_int_<uuid>` and stores `{ realInteractionId, keyId, provider, encryptedTurns }` in the tenant's DO / D1 with a bounded TTL (24h), encrypted via the tenant's HKDF subkey (`deriveTenantKey`).
  * **Normal path:** Swap `kc_int_<uuid> → realInteractionId` and send straight to `keyId` (zero extra input tokens).
  * **Failover path:** If `keyId` hits `429 RPD`, `REVOKED`, or `QUARANTINED`, reconstruct an inline `input` array from `encryptedTurns` + current request, dispatch to a fresh Google key `key_B` (or translate to Groq for compatible text/tool turns), update `kc_int_<uuid> → { realInteractionId: newId, keyId: key_B }`, and return `id: "kc_int_<uuid>"` seamlessly.
  * Requests with large binary media (`> 256 KB`) or `store: false` skip history caching and stay on Layer 1 semantics.

### FR-34: Embeddings (`/v1/embeddings` & `:embedContent`) & Decisions API (`/v1beta/decisions`)
* **Embeddings:** Route `POST /v1/embeddings` (OpenAI shape) and `POST /v1beta/models/:model:embedContent` to `gemini-embedding-001` / `gemini-embedding-2` (100 RPM / 1,000 RPD per Google key), accounting CU by input tokens.
* **Decisions:** Route `POST /v1beta/decisions` (`model: "gemini-decision-1"`, 200 RPM / 10,000 RPD) with `input` + `questions` (`noul`, `choice`, `score`), returning calibrated probabilities/confidence scores and charging CU by input tokens + question count.

### FR-35: Speech-to-Text (`POST /v1/audio/transcriptions`)
* Accept multipart/form-data (`file`, `model`, `language`, `prompt`, `response_format`) matching OpenAI Whisper format.
* Route across **Groq** (`whisper-large-v3-turbo`, `whisper-large-v3` — 20 RPM / 2,000 RPD / 28,800 audio-sec/day) and **Google** (`gemini-3.5-transcribe` — 3 RPM / 25 RPD, plus `gemini-3.5-flash-lite` multimodal fallback when 3.5-transcribe RPD is exhausted).
* Bidirectional adapter converts Groq multipart audio ↔ Google base64/inline audio + normalized JSON/text transcription output.

### FR-36: Text-to-Speech (`POST /v1/audio/speech` & Native Audio Output)
* Accept OpenAI-style `POST /v1/audio/speech` (`model`, `input`, `voice`, `response_format`, `speed`).
* Route across **Groq** (`canopylabs/orpheus-v1-english`, `canopylabs/orpheus-arabic-saudi` — 10 RPM / 100 RPD) and **Google** (`gemini-3.8-flash-lite-tts`, `gemini-3.8-flash-tts`, `gemini-3.1-flash-tts-preview` — 3 RPM / 10 RPD each) via Google's native `:generateContent` / `interactions` `AUDIO` modality (since Google's OpenAI-compat layer lacks `/audio/speech`).
* Return normalized audio streams (`audio/mpeg` / `audio/wav` / `audio/pcm` per requested format) with CU settled from `usage.output_tokens_by_modality` / character count.

### FR-37: Bidirectional Cross-Provider Fallback Matrix & Honest Incompatibility
* Define a single deterministic **Compatibility Gate** (`src/proxy/adapters/compatibility.ts`) evaluated before cross-provider fallback:
  * **Compatible Google ↔ Groq:** Standard text, JSON schema, function/tool calling (stripping `extra_content.google.thought_signature` on Google→Groq), single-turn vision (`qwen/qwen3.8-27b`), standard STT, simple English/Arabic TTS.
  * **Incompatible (Never Silently Degrade — Fail Honestly with HTTP `422 unsupported_fallback_capability` when fallback target lacks feature and primary provider keys are exhausted):**
    * Context exceeding `131,072` tokens or TPM exceeding target model cap (`8K`/`16K`).
    * PDF / video / multi-speaker expressive TTS / custom-vocabulary diarization (`gemini-3.5-transcribe`-specific features when client sets `x-kc-require-capabilities: strict`).
    * Provider-exclusive endpoints: Embeddings (Google only), Decisions (Google only), Live WebSockets (Google only).
  * Inject `x-kc-fallback-provider` / `x-kc-degraded-capabilities` (when non-strict best-effort translation occurs) and never leak upstream provider errors.

### FR-38: Modality-Aware Integer CU Accounting
* Extend `ModelDef` and `calculateCu` (`bigint` only, zero floats) with optional modality pricing fields:
  * `cuPerAudioSec?: bigint` (STT/TTS fallback when provider omits audio tokens)
  * `cuPerQuestion?: bigint` (Decisions API)
  * `cuAudioOutPer1k?: bigint` (Google `output_tokens_by_modality` audio tokens)
* Record modality usage in `cost_ledger` (`modality`, `audio_seconds`, `question_count`) via additive D1 migration.

### FR-39: ADR-006 Runtime Quota Co-Tripping Detection
* Implement `ADR-006` Section 4 inside `PoolCoordinatorDO` (`src/pool/coordinator_do.ts`):
  * Track per-key `429 RESOURCE_EXHAUSTED` events across 5-minute sliding windows (30 × 10-second buckets, 4-byte bitsets).
  * Compute Pearson correlation $r_{ij}$ between keys tripping 429 below their individual RPM limits; deactivate inference if $>50\%$ of pool keys trip simultaneously (global outage guard).
  * When $r_{ij} \ge 0.85$ across $\ge 3$ distinct windows, group keys into a virtual `QuotaCluster`, cap combined cluster dispatch rate at the model's project RPM limit, scale lender CU credit by $1/|\text{QuotaCluster}|$, persist cluster associations to D1, and surface an informational notice in `/api/keys` & UI.

### FR-40: Live API WebSocket Proxy (`BidiGenerateContent`)
* Support WebSocket upgrade on `GET /v1beta/live` (`api.*`) for `gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `gemini-3.1-flash-live-preview`, `gemini-3.5-transcribe-live`, `gemini-3.5-live-translate-preview`, and `gemini-2.5-flash-native-audio-latest`.
* Lease a Google key up front (enforcing `QuotaJail`, `EyeForEye`, and `65K`/`20K`/`1M` TPM limits), connect upstream to Google's `BidiGenerateContent` WebSocket using `x-goog-api-key` without exposing the key to the client, meter session tokens/duration on frame events, and settle CU + lease on WebSocket close.

---

## 4. Infrastructure Requirements (`IR-21` – `IR-29`)

| ID | Component / Migration | Specification |
|---|---|---|
| **IR-21** | `migrations/0026_v4_5_model_quotas.sql` | Add `model_limits_json` / `modality` metadata to `model_registry` (or sync defaults), add `modality`, `audio_seconds`, `question_count` to `cost_ledger`, and drop stale `2.0/2.5/3.1-pro` defaults on re-sync. |
| **IR-22** | `migrations/0027_interactions_affinity.sql` | Create `interaction_affinity` table (`interaction_id PK`, `virtual_id`, `tenant_id`, `key_id`, `provider`, `model`, `encrypted_history_b64`, `history_nonce_b64`, `expires_at`, `created_at`) indexed on `(tenant_id, virtual_id)` and `expires_at`. |
| **IR-23** | `migrations/0028_quota_clusters.sql` | Create `quota_clusters` & `quota_cluster_members` tables (`cluster_id`, `provider`, `r_score_pct`, `created_at`, `updated_at`) for ADR-006 persistence and `/api/keys` + `/api/admin/clusters` display. |
| **IR-24** | `PoolCoordinatorDO` SQLite Upgrade | Add per-`(key_id, model)` cooldown/exhaustion columns (`cooldown_until`, `rpd_exhausted_until`) and 30-bucket 429 bitset table for co-tripping correlation. |
| **IR-25** | `src/proxy/adapters/` Subsystem | Canonical Request/Response IR (`CanonicalRequest`, `CanonicalResponse`) + Google OpenAI, Google Native, Google Interactions, Google Decisions/Embeddings, and Groq Chat/Whisper/Orpheus adapters + `compatibility.ts`. |
| **IR-26** | `src/worker/api/v1_router.ts` & Auth Extraction | Route `/v1/embeddings`, `/v1/audio/transcriptions`, `/v1/audio/speech`, `/v1beta/models/:modelAction`, `/v1beta/interactions*`, `/v1beta/decisions`, `/v1beta/live`; accept KC API key in `x-goog-api-key` and `?key=` on `/v1beta/*`. |
| **IR-27** | `src/worker/openapi_spec.ts` | Document all new v4.5 endpoints, modality headers (`x-kc-fallback-provider`, `x-kc-degraded-capabilities`), and error codes (`422 unsupported_fallback_capability`, `409 interaction_key_unavailable`). |
| **IR-28** | Console UI (`ui/src/`) & User Docs | Update Playground & API Docs (`ApiDocs.svelte`, `PricingTable.svelte`, multi-protocol SDK examples in `api_docs/generators.ts` covering `:generateContent`, Interactions L1/L2 + Antigravity `environment: "remote"`, STT/TTS, Embeddings, Decisions, Live WS, and `x-kc-*` headers), display per-model Free Tier RPD/TPM hints & ADR-006 cluster notices in Keys view, add Admin cluster surveillance view, and sync root `README.md` to v4.5. |
| **IR-29** | `scripts/verify_catalog.mjs` & `scripts/seed_local.mjs` | Verify every active model ID (Google + Groq STT/TTS/Embeddings/Decisions/Gemma 4) against live provider listings; update `seed_local.mjs` off dead `2.0/2.5` models. |

---

## 5. Non-Functional Requirements (`NFR-08` – `NFR-12`)

* **NFR-08 (Zero-Secret Exposure Across All New Surfaces):** `?key=`, `x-goog-api-key`, `Authorization: Bearer`, and `interaction_affinity` payloads never expose upstream credentials, GCP project IDs, or cross-tenant interaction IDs.
* **NFR-09 (Workers Memory & Latency Budget):** Audio/binary adapters (`STT`/`TTS`) stream or bound payloads within Cloudflare Workers limits (reject oversized multipart bodies with `413` before buffering) and keep proxy routing overhead `< 5ms` P95.
* **NFR-10 (Zero-Cost Idle & Determinism):** No background UI polling reintroduced; `npm run gate` (`gate:fast`, `test:workers`, `test:ui`, `reachability`) executes deterministically without hanging or flaky timing.
* **NFR-11 (Strict Integer CU Accounting):** Audio seconds, decision questions, embeddings, and multimodal output tokens all compute via `bigint` arithmetic with zero floating-point drift.
* **NFR-12 (Honest Capability Failure):** Never silently truncate context, drop PDFs/video, or fake unsupported modality output when falling back across providers.

---

## 6. Acceptance Criteria (`AC-16` – `AC-30`)

| ID | Criterion | Verification Condition |
|---|---|---|
| **AC-16** | Full `npm run gate` Green | `gate:fast`, `test:workers`, `test:ui`, and `reachability.mjs` all exit `0` with zero hangs or stale failures. |
| **AC-17** | `AIza` `ACCESS_DENIED` Community Ingress | Submitting an `AIza` key whose probe returns `403 ACCESS_DENIED` (no `consumer`) succeeds (`201`) with `provider_project_hash = NULL`, while keys returning `projects/<NUM>` still enforce `project_hash_registry`. |
| **AC-18** | Per-Model RPD Isolation & Accurate Drain Classification | Exhausting `20 RPD` on `gemini-3.8-flash` cools down only `(key, gemini-3.8-flash)` — `(key, gemini-3.5-flash-lite)` and `(key, gemma-4-31b-it)` remain leaseable, and `drain_state` stays `OK`. |
| **AC-19** | TPM-Aware `auto` Routing | Prompts `<= 12K` tokens select Gemma 4 / Groq before `20 RPD` Flash/Hydrogen; prompts `> 12K` tokens bypass `8K`/`16K TPM` models and route directly to `gemini-3.5-flash-lite` (`250K TPM`). |
| **AC-20** | Array Error & `RetryInfo` Settlement | Upstream `[{ "error": { "code": 503 } }]` and `429` with `RetryInfo.retryDelay: "16s"` (no HTTP `retry-after`) parse cleanly and set the exact `16s` cooldown. |
| **AC-21** | `thought_signature` Roundtrip | Multi-turn tool call responses containing `extra_content.google.thought_signature` survive both streaming SSE and non-streaming JSON responses and roundtrip on Turn 2. |
| **AC-22** | Native `generateContent` / `streamGenerateContent` | `@google/genai`-format requests to `/v1beta/models/:model:generateContent` authenticate with KC token, proxy upstream with `x-goog-api-key` only, preserve `candidates`, and settle `usageMetadata` CU. |
| **AC-23** | Interactions Layer 1 Pinning | New `POST /v1beta/interactions` spreads across pool keys; follow-up `POST` (`previous_interaction_id`), `GET`, `DELETE`, and branched calls pin deterministically to the creating `keyId` and reject cross-tenant access (`404`). |
| **AC-24** | Interactions Layer 2 Virtual Replay | When `key_A` hits `429 RPD` or `REVOKED` mid-chain on a `kc_int_*` virtual ID, replay re-anchors onto `key_B` cleanly without client error. |
| **AC-25** | Embeddings & Decisions | `/v1/embeddings` (`gemini-embedding-001`) and `/v1beta/decisions` (`gemini-decision-1`) proxy responses and debit `bigint` CU accurately. |
| **AC-26** | Bidirectional STT & TTS | `/v1/audio/transcriptions` and `/v1/audio/speech` succeed on primary provider and transparently fall back Google ↔ Groq when primary keys are exhausted. |
| **AC-27** | Honest Cross-Provider Incompatibility | Exhausted Google keys with `>131K` ctx, PDF, or video payloads return `422 unsupported_fallback_capability` rather than failing silently on Groq. |
| **AC-28** | Binary/Audio Token Estimation | Base64 `input_audio` parts do not over-count tokens as `length / 4` and pass context-window checks when within model limits. |
| **AC-29** | ADR-006 Quota Co-Tripping Cluster | Two keys co-tripping `429` below individual RPM across $\ge 3$ windows ($r_{ij} \ge 0.85$, $<50\%$ pool affected) form a `QuotaCluster` capping combined RPM and splitting CU credit; $>50\%$ simultaneous trips do not false-cluster. |
| **AC-30** | Live API WebSocket Proxy | WebSocket upgrade on `/v1beta/live` leases a key with `x-goog-api-key`, relays bidirectional frames without leaking credentials, and settles CU on disconnect. |
