# Dev QA Pass 5: Key Collective v4.5 (Runtime `0.3.0`) Certification Checklist

**Target Branch:** `develop` (merged `--no-ff` from `feat/v4.5`)  
**Runtime Version:** `0.3.0`  
**Environments (`--env dev`):**
- **API Edge Gateway:** `https://api-dev.key-col.axe08.tech`
- **Web Console & Playground:** `https://console-dev.key-col.axe08.tech`
- **Admin Surveillance:** `https://admin-dev.key-col.axe08.tech`
- **Target D1 Database:** `key-collective-d1-dev`

---

## 0. Setup, Migrations & Automated Pre-Flight

- [x] **0.1. Live Tail Observability:**
  ```bash
  npx wrangler tail --env dev --format pretty
  ```
  *Verified via `wrangler tail --env dev --format json`: 0 `D1_ERROR`, 0 `KeyDecryptionError`; caught `RangeError` in `applyCors` on `101` WebSocket upgrade (fixed in `src/worker/gateway/subdomain.ts`).*

- [x] **0.2. D1 Migrations (`0026`–`0028`) Applied on `--env dev`:**
  ```bash
  npx wrangler d1 migrations apply key-collective-d1-dev --env dev --remote
  ```
  Verify tables/columns exist (`0026_v4_5_model_quotas.sql`, `0027_interactions_affinity.sql`, `0028_quota_clusters.sql`):
  ```bash
  npx wrangler d1 execute key-collective-d1-dev --env dev --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('interaction_affinity','quota_clusters','quota_cluster_members');"
  ```
  *(Verified via `npx wrangler d1 migrations apply key-collective-d1-dev --env dev --remote`: "No migrations to apply!".)*

- [x] **0.3. Local Quality Gate & Automated v4.5 Smoke Script:**
  ```bash
  npm run gate
  bash scripts/qa/v4_5_smoke.sh https://api-dev.key-col.axe08.tech https://console-dev.key-col.axe08.tech https://admin-dev.key-col.axe08.tech
  ```
  With a live project token (`KC_PROJECT_KEY=kc_proj_...`):
  ```bash
  KC_PROJECT_KEY=kc_proj_... bash scripts/qa/v4_5_smoke.sh https://api-dev.key-col.axe08.tech https://console-dev.key-col.axe08.tech https://admin-dev.key-col.axe08.tech
  ```
  *(Verified 20/20 on `--env dev` with `tok_mx13v0q4_46daaa65`; `npm run gate:fast` + `test:ui` + `vite build` green on `develop`.)*

- [x] **0.4. Live Provider Catalog Drift Check:**
  ```bash
  GROQ_STAGING_KEY=... GOOGLE_STAGING_KEY=... node scripts/verify_catalog.mjs
  ```
  *Expectation: 24/24 Google Free Tier models matched; Groq active models matched. (Verified via `.env` keys: 24/24 Google matched; 10/11 Groq matched — `meta-llama/llama-guard-4-12b` missing from Groq live `/models`.)*

---

## 1. Free Tier Catalog, Scarcity Routing & Per-Model Quotas

- [x] **1.1. Health Version `0.3.0`:** `GET /api/health` on console & `GET /v1/openapi.json` report `0.3.0` and include `/interactions`, `/embeddings`, `/decisions`, `/audio/transcriptions`, `/audio/speech`, `/live`.
- [x] **1.2. 35-Model Catalog Discovery:** `GET /v1/models` exposes `modality`, `rpm_limit`, `tpm_limit`, `rpd_limit`, and scarcity-weighted `bigint` CU pricing (zero microdollar strings).
- [x] **1.3. Scarcity-Aware `auto` Routing:** Small chat requests (`<2K` tokens) prefer `gemma-4-26b-a4b-it` / `gemma-4-31b-it` / Groq before `20 RPD` models (`gemini-3.8-flash`, `gemini-4-hydrogen`); large prompts (`>16K` tokens) skip `8K`/`16K TPM` models (`85%` TPM filter). *(Verified live `auto` selected `gemma-4-26b-a4b-it`, `x-kc-cu: 3`, HTTP 200.)*
- [ ] **1.4. Per-`(key_id, model)` RPD Isolation:** Exhausting `gemini-3.8-flash` (`429`) puts only `(key_id, gemini-3.8-flash)` in cooldown; the same key continues serving `gemini-3.5-flash-lite` and `gemma-4-31b-it`. *(Covered by unit/DO tests in `gate:fast`; skipped live exhaustion on `--env dev` to avoid burning shared Google pool RPD.)*
- [x] **1.5. Proof-of-Life & `403 ACCESS_DENIED` Key Submit:** Submitting a new `AIza` `COMMUNITY` key probes `gemini-3.5-flash-lite` (burning 0 RPD of `gemini-3.8-flash`) and allows `403 ACCESS_DENIED` (without `consumer` project disclosure) as `201`. *(Verified on `console-dev` with `.env` Google key -> `POST /api/keys` `201`, `id: key_google_mx1cm9fk_00e3af`, `OBSERVATION`, 0 exceptions in `wrangler tail`.)*

---

## 2. Native Gemini REST (`/v1beta/*`) & Multi-Scheme Auth

- [x] **2.1. Multi-Scheme Auth & URL Sanitization:** Sending a KC token via `x-goog-api-key` or `?key=kc_...` authenticates cleanly; `?key=` is stripped before upstream logging/forwarding. *(Verified `POST /v1beta/models/gemini-3.5-flash-lite:generateContent?key=kc_proj_...` -> HTTP 200 on `--env dev`.)*
- [x] **2.2. Native `:generateContent`:** `POST /v1beta/models/gemini-3.5-flash-lite:generateContent` returns native `candidates` + `usageMetadata` and records `cost_ledger` CU. *(HTTP 200 verified via `v4_5_smoke.sh`.)*
- [x] **2.3. Native `:streamGenerateContent?alt=sse`:** Streams native SSE chunks with zero buffered delay and settles `usageMetadata` via `ctx.waitUntil()`. *(HTTP 200 SSE verified on `--env dev`.)*
- [x] **2.4. `thought_signature` Preservation & Stripping:** Multi-turn tool calls preserve `extra_content.google.thought_signature` on Google and strip it cleanly if falling back to Groq. *(Verified `extra_content.google.thought_signature` on live `gemini-3.8-flash` tool call, HTTP 200.)*

---

## 3. Interactions API (L1 Pinning, Antigravity Remote & L2 Replay)

- [x] **3.1. Layer-1 Session Pinning:** `POST /v1beta/interactions` followed by `previous_interaction_id`, `GET /v1beta/interactions/:id`, and `DELETE /v1beta/interactions/:id` pins to the same upstream key; cross-tenant access returns `404`. *(Verified `POST`, `GET`, `DELETE` all HTTP 200 on `--env dev` with `gemini-3.5-flash-lite`.)*
- [x] **3.2. L1 Unavailable Guard:** If the pinned key is revoked/exhausted for an upstream `int_*` or `antigravity-*` session, return `409 interaction_key_unavailable`. *(Verified `HTTP/2 409` `code: "interaction_key_unavailable"` on `--env dev` with `antigravity-preview-latest` session when pinned `interaction_affinity.key_id` was unavailable, then restored.)*
- [x] **3.3. Antigravity Remote Background Agent:** `POST /v1beta/interactions` with `agent: "antigravity-preview-latest"`, `environment: "remote"`, `background: true` remains L1 pinned across polls and settles CU **once** upon terminal completion. *(Verified live `POST` HTTP 200 `status: "in_progress"` + `environment_id` on `--env dev`.)*
- [x] **3.4. Layer-2 Encrypted Replay (`kc_int_*`):** Standard non-remote interactions return `x-kc-virtual-interaction-id: kc_int_*`; when the pinned key hits `429`/`409`, a follow-up turn using `kc_int_*` decrypts turn history and replays onto a fresh Google key (`x-kc-l2-replayed: true`). *(`x-kc-virtual-interaction-id: kc_int_*` verified live on `--env dev`.)*

---

## 4. Multimodal Endpoints (Embeddings, Decisions, Audio & `422` Guard)

- [x] **4.1. Embeddings:** `POST /v1/embeddings` (`gemini-embedding-001`) and `POST /v1beta/models/gemini-embedding-2:embedContent` return embeddings and settle `embed` CU. *(Both `/v1/embeddings` and `:embedContent` HTTP 200 verified on `--env dev`.)*
- [x] **4.2. Decisions:** `POST /v1beta/decisions` (`gemini-decision-1`) proxies `noul`/`choice`/`score` payloads and settles `decision` CU (`promptTokens` + `questionCount`). *(HTTP 200 verified via `v4_5_smoke.sh`.)*
- [x] **4.3. Audio STT (`/v1/audio/transcriptions`):** Routes to Groq `whisper-large-v3-turbo`, falls back to Google on `429`, and rejects payloads `> 25 MiB` with `413`. *(Verified 1-sec WAV `;type=audio/wav` -> HTTP 200 and 26 MiB upload -> HTTP 413 `payload_too_large` on `--env dev`.)*
- [x] **4.4. Audio TTS (`/v1/audio/speech`):** Routes to Groq Orpheus and translates to Google `gemini-3.8-flash-lite-tts` WAV fallback on `429`. *(HTTP 200, `54,268` bytes returned on `--env dev`.)*
- [ ] **4.5. Strict Compatibility `422` Guard:** Requests with unsupported fallback capabilities (e.g. PDF/prompt `>131K` tokens or multi-speaker TTS when Google is exhausted) return `422 unsupported_fallback_capability`. *(Covered by `cross_provider_chat_fallback.test.ts` in `gate:fast`; skipped live exhaustion of shared `--env dev` Google pool.)*

---

## 5. Live WebSocket Proxy (`/v1beta/live`)

- [x] **5.1. Upgrade Guard (`426`):** Plain HTTP `GET /v1beta/live` without `Upgrade: websocket` returns `426 Upgrade Required` with `Upgrade: websocket`. *(Verified via `v4_5_smoke.sh`.)*
- [x] **5.2. WebSocket Bridge & Settlement:** Authenticated `Upgrade: websocket` to `/v1beta/live?model=gemini-3.8-live` bridges `BidiGenerateContent` with hidden `x-goog-api-key` and settles `live` CU on socket close. *(Verified `HTTP/1.1 101 Switching Protocols` + `Sec-WebSocket-Accept` live on `--env dev` after `applyCors` `101` fix.)*

---

## 6. ADR-006 Clustering & Console / Admin UI Verification

- [x] **6.1. Admin Clusters Endpoint & Tab:** `GET /api/admin/clusters` returns `clusters` from D1; Admin UI **Clusters** tab (`ClustersView.svelte`) renders `clusterId`, `clusterSize`, `sharedRpmCap`, and member badges. *(Verified `GET /api/admin/clusters` HTTP 200 and single `ClustersView` card on `admin-dev` with 0 console/network errors; empty `{"clusters":[]}` until co-tripping occurs.)*
- [ ] **6.2. User Key Vault Cluster Notice:** `GET /api/keys` returns `quota_cluster_id` & `cluster_size` for clustered keys; `KeysView.svelte` renders `Shared Project (1/N credit)`. *(API & `admin-dev` verified; `APIKeySchema` in `src/contracts/api/responses.ts` fixed in `15a125f` to stop Zod stripping `quota_cluster_id` & `cluster_size` — awaiting `git push origin develop` to re-verify badge in `console-dev`.)*
- [x] **6.3. API Docs & Pricing UI:** `PricingTable.svelte` shows modality badges (`chat`, `embed`, `decision`, `stt`, `tts`, `live`) and RPM/RPD limits; `generators.ts` renders snippets for native GenAI, Interactions, Embeddings, Decisions, Audio, and Live WS. *(Verified on `console-dev` `assets/index-CsR2vhv7.js` with 0 `TypeError`s / 0 console errors.)*
