# Key Collective v4.5 — Upstream Changes & Codebase Incompatibilities

**Date:** 2026-11-27  
**Baseline Codebase:** `70ff6df` (`v0.2.0` / PRD `v4.0`)  
**Companion Research:** [v4_5_ecosystem_and_probe_research.md](file:///home/akshit/Projects/Key%20Collective/docs/research/v4_5_ecosystem_and_probe_research.md)

---

## 1. Upstream Ecosystem Changes (Google & Groq)

### 1.1 Google AI Studio / Gemini API Shifts
| # | Upstream Change | Old Assumption in KC v4.0 | New Ground Truth (2026-11-27) |
|---|---|---|---|
| **U1** | **Flagship Free-Tier RPD Collapse & Split** | Every Google key provides `15 RPM / 1,500 RPD` uniformly (`post_key.ts:201-202`). | Quotas are **per-project and per-model**: `gemini-4-hydrogen` / `3.8-flash` / `3.6-flash` = **5 RPM / 250K TPM / 20 RPD**; `3.5-flash-lite` / `3.1-flash-lite` = **15 RPM / 250K TPM / 500 RPD**; `gemma-4-31b-it` / `26b-a4b-it` = **30 RPM / 16K TPM / 14,400 RPD**; TTS = **3 RPM / 10 RPD**; `3.5-transcribe` = **3 RPM / 25 RPD**; Live API = **Unlimited RPM/RPD** (TPM-bounded). |
| **U2** | **Paid-Only Closures (`0 / 0 / 0`)** | Pro models (`gemini-3.1-pro-preview`) and potential image/video/grounding extensions assumed accessible. | `gemini-3.1-pro-preview`, `2.5-pro`, `gemini-4-neon`/`argon`/`carbon`, all `Nano Banana*` image models, `Genie 4`, `Omni`, `Lyria 3 Pro/Clip`, and Search/Map grounding on Gemini 3+ are **0 / 0 / 0** on Free Tier. |
| **U3** | **Model Deprecations & Auto-Routing** | `gemini-3.5-flash`, `3.7-flash`, `2.5-flash`, `2.0-flash` treated as active/seedable. | `2.0-flash` shut down June 1; `2.5-flash`/`pro` deprecated Nov 2 (auto-route Dec 1); `3.5-flash` deprecated (routes to `3.6-flash`); `3.7-flash` removed from AI Studio (routes to `3.8-flash`); `3.1-flash-lite` shuts down `2027-05-07`. |
| **U4** | **Unrestricted Key Policy & `403 ACCESS_DENIED`** | `AIza` keys disclose `projects/<NUM>` in Translation v2 / YouTube v3 403 `ErrorInfo.metadata.consumer`. | Unrestricted `AIza` keys blocked June 19, 2026; live `AIza` keys now return `403 ACCESS_DENIED` with **no project metadata** (`consumer` omitted), matching `AQ.` token behavior. |
| **U5** | **OpenAI-Compat Array Errors & `RetryInfo`** | Error payloads assumed to be single JSON objects `{ error: ... }`; retry delay read only from HTTP `retry-after`. | Live `/v1beta/openai/chat/completions` returns JSON arrays `[{ "error": ... }]`; `429 RESOURCE_EXHAUSTED` payloads encode delay in `google.rpc.RetryInfo.retryDelay` (e.g. `"16s"`). |
| **U6** | **Thinking Protocol & `thought_signature`** | OpenAI parameters passed raw without validating reasoning constraints. | `thinking_level` replaces `thinking_budget`; `reasoning_effort: "none"` rejected on 2.5 Pro, 3, and 4; multi-turn tool calls on Gemini 3 & 4 fail `400` unless `extra_content.google.thought_signature` is preserved. |
| **U7** | **Interactions API (`v1beta/interactions`) & Non-Text Endpoints** | `generateContent` / OpenAI-compat treated as sole Gemini contract; TTS/Decisions/Embeddings/Live omitted. | Google promotes `/v1beta/interactions` (stateful via `previous_interaction_id`), while `generateContent` has no deprecation date; OpenAI-compat does **not** expose TTS (`/audio/speech`) or Decisions. |

### 1.2 GroqCloud Shifts
| # | Upstream Change | Old Assumption in KC v4.0 | New Ground Truth (2026-11-27) |
|---|---|---|---|
| **G1** | **Free-Tier RPD & Tight TPM** | `post_key.ts:202` defaults Groq keys to `14,400 RPD`; `Token/TPM` gate not factored in `auto` routing. | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` are capped at **30 RPM / 1,000 RPD / 8,000 TPM / 200,000 TPD**. |
| **G2** | **Audio Free-Tier Endpoints** | Groq catalog limited to text/vision chat models. | Live Groq Free Tier also exposes `whisper-large-v3` & `whisper-large-v3-turbo` (**20 RPM / 2,000 RPD / 28.8K audio-sec/day**) and TTS `canopylabs/orpheus-v1-english` & `canopylabs/orpheus-arabic-saudi` (**10 RPM / 100 RPD**). |

---

## 2. Key Collective Codebase Incompatibilities & Defects

### 2.1 Gate & Test Infrastructure Defects (Pre-Existing)
1. **Broken Workers Test (`test/integration/keys/get_keys_degraded.test.ts:43-63`):**
   * *Symptom:* Fails with `AssertionError: expected null to be 'role'` on `x-kc-degraded`.
   * *Root Cause:* Commit `0b0f4ac` removed the D1 `users` role query from `src/worker/router/dashboard/keys/get_keys.ts` (replacing it with `tenantId === "admin"`), leaving the degraded-role-lookup test orphaned.
2. **Full `test:workers` Suite Stall (`test/integration/gateway/no_capacity.test.ts`):**
   * *Symptom:* `npm run test:workers` (using `singleWorker: true` in `vitest.workers.config.ts`) stalls indefinitely at `no_capacity.test.ts`, whereas running `no_capacity.test.ts` standalone completes in `1.88s`.
   * *Impact:* `npm run gate` cannot complete cleanly until both Workers suite issues are resolved.

### 2.2 Ingress, Classification & Economics Defects
3. **`AIza` Community Key Rejection (`src/worker/router/dashboard/keys/post_key.ts:128-131`):**
   * `forceErrorGcpProbe` returns `{ unavailable: "no_project_in_response" }` on `403 ACCESS_DENIED` (U4), causing `post_key.ts` to reject valid `AIza` `COMMUNITY` keys with `422 project_unverifiable` — while `AQ.` keys bypass the check (`null`).
4. **False `EXTERNALLY_DRAINED` & Coarse Key Lockout (`src/pool/coordinator_do.ts:1484-1640`, `src/worker/router/dashboard/keys/post_key.ts:201-202`):**
   * `evaluateKeyClassificationOnExhaustion` compares `dispatches_today` against `kRow.rpd_limit ?? 1500`. For `gemini-3.8-flash` (20 RPD), `20 / 1500 = 1.3% < 50%`, falsely flagging healthy keys as `EXTERNALLY_DRAINED` (and `DRAINED` after 5 days, stripping vesting!). Same false trigger affects Groq `gpt-oss` (`1,000 / 14,400 = 6.9%`).
   * Furthermore, `429 rpd_exhausted` cools down the entire key rather than isolating by `(key_id, model)` — blocking a key's 500 RPD Flash-Lite and 14,400 RPD Gemma 4 capacity whenever its 20 RPD Flash quota hits limit.
5. **Array-Wrapped Error Blindness & Missing `RetryInfo` (`src/proxy/upstream/classify.ts:118, 244-288`):**
   * `parseErrorBody` returns `null` when `Array.isArray(parsed)` is true, breaking body classification on Google OpenAI-compat array errors `[{ "error": ... }]`.
   * 429 handling reads HTTP `retry-after` only and ignores `google.rpc.RetryInfo.retryDelay` in the error JSON body.
6. **Stale Catalog, Seed & Quota-Wasting Probe (`src/router/registry/catalog.ts`, `scripts/seed_local.mjs`, `src/ingress/probe.ts`):**
   * `catalog.ts` routes `coder-high` to `0/0/0` `gemini-3.1-pro-preview`, keeps deprecated `gemini-3.5-flash` and `gemini-3.7-flash` active, and omits `gemma-4-31b-it`, `gemma-4-26b-a4b-it`, `gemini-4-hydrogen`, Embeddings, Decisions, STT, and TTS models.
   * `probe.ts:17` sends proof-of-life calls to deprecated `gemini-3.5-flash` (burning 1 of only 20 RPD per key instead of using `gemma-4-26b-a4b-it` / `gemini-3.5-flash-lite`).
   * `seed_local.mjs` seeds shut-down/deprecated `gemini-2.0-flash` and `gemini-2.5-flash`.
7. **Header Mixing & Broken `:generateContent` URL Builder (`src/proxy/upstream/headers.ts:113-116`, `src/proxy/upstream/urls.ts:44-54`):**
   * `rewriteHeaders` sends both `x-goog-api-key` and `Authorization: Bearer` on all Google requests.
   * `buildProviderUrl("google", ":generateContent", model)` appends `/models/${model}:generateContent` to `.../v1beta/openai`, producing an invalid `/v1beta/openai/models/<model>:generateContent` URL.
8. **Multimodal Token Estimator Overcount (`src/router/capability/token_estimator.ts:48-60`):**
   * `image_url` uses a nominal `800`-token cost, whereas `input_audio` / inline base64 media falls through to `JSON.stringify(input).length / 4`, drastically over-estimating prompt tokens and falsely triggering `400` context-window rejections.
9. **Missing TPM-Aware Routing (`src/router/capability/filter.ts`, `sorter.ts`):**
   * `CapabilityFilter` checks `contextWindow` (`256K` for Gemma 4, `131K` for Groq) but ignores **Free Tier TPM ceilings** (`16K TPM` on Gemma 4, `8K TPM` on Groq), allowing large prompts (`>16K` tokens) to route to Gemma 4 / Groq and immediately hit TPM `429`s instead of going directly to `gemini-3.5-flash-lite` (`250K TPM`).
10. **Credit-First & Zero-429-Penalty Constraints (`src/quota/tenant/tenant_do.ts`, `src/router/leases/orchestrator.ts`):**
    * Observed behavior: lenders do **not** accrue negative debt (`credit()` reduces debt to `0n` then adds `contributedCu24h`), and failed `429` dispatches settle with `cu = 0n` (zero borrower penalty for exhausting a lender's key). Any pinned multi-turn mechanism (Interactions API) must continue enforcing `LeaseOrchestrator` & `TenantQuotaDO` controls on every turn.

### 2.3 Protocol & Modality Surface Gaps
11. **Single-Surface HTTP Gateway (`src/worker/api/v1_router.ts`, `src/worker/router/chat/non_streaming.ts`):**
    * Only `/v1/chat/completions` is routed; there is no `/v1beta/models/:model:generateContent` / `:streamGenerateContent`, `/v1beta/interactions`, `/v1/embeddings`, `/v1beta/decisions`, `/v1/audio/transcriptions`, `/v1/audio/speech`, or Live WebSocket proxy.
    * `ModelDef` (`src/types/models.ts`) prices token weights only (`cuBase`, `cuInPer1k`, `cuCachedPer1k`, `cuOutPer1k`) and cannot express audio-second, decision-question, or `output_tokens_by_modality` CU weights.
12. **Interactions State Affinity Gap:**
    * Upstream `previous_interaction_id` and `GET`/`DELETE /v1beta/interactions/{id}` state lives inside the specific Google project/key that created the interaction. Without pinning (`interaction_id → keyId`) or virtual ID replay, multi-turn / background / branched interactions fail across pooled keys.
13. **Cross-Provider Fallback Boundaries (Google ↔ Groq):**
    * Unchecked fallback between Google and Groq fails or silently loses fidelity when inputs exceed `131K` context, contain PDFs/video, carry Gemini `thought_signature`s, or target non-overlapping capabilities (Decisions, Embeddings, Live WebSockets). Bidirectional fallback requires an explicit compatibility matrix and honest `422 unsupported_fallback_capability` errors.
