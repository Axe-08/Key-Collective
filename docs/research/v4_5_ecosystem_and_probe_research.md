# Key Collective v4.5 — Ecosystem, Quota & Live Probe Research

**Date:** 2026-11-27  
**Branch:** `feat/v4.5` (branched from `70ff6df`)  
**Scope:** Ground-truth findings from repository baseline inspection, official Google AI Studio & Groq documentation, live AI Studio Free Tier quota tables, model benchmark evaluation, and independent live API probing against `.env` credentials.

---

## 1. Repository & Verification Baseline (`70ff6df`)

### 1.1 Branch, Version & Workspace State
* **Package / Worker Runtime Version:** `0.2.0` (`package.json`, `src/worker/gateway/console_handler.ts`, `src/worker/openapi_spec.ts`).
* **Product Specification Baseline:** `v4.0` (`docs/specs/PRD.md`, `CONTEXT.md`, `GEMINI.md`).
* **Git Topology:**
  * `origin/master` and `origin/docs/intent-audit-and-remediation` sit at `70ff6df` (`fix(ci): create backups directory before wrangler d1 export and add backups/.gitkeep`).
  * `origin/develop` sits at `8f41793` (1 commit behind `70ff6df`; local `develop` ref was stale at `7a34e02`).
  * Active feature development for v4.5 is isolated on **`feat/v4.5`**; code merges to `develop` only after full EDD verification.
  * Two untracked scratch/stale files exist in the working tree: empty `docs/HANDOVER.md` (0 bytes) and stale `docs/PROGRESS.md` (superseded by `docs/research/PROGRESS_PHASE3_PHASEF.md`).

### 1.2 Live Test & Gate Execution Results (2026-11-27)
| Gate / Suite | Command | Result | Observed Details |
|---|---|---|---|
| **Fast Gate** | `npm run gate:fast` | **PASS** | `tsc --noEmit` (0 errors); Node unit suite: **86 files / 1,084 tests passed**; `check-no-sql-mocks.mjs`, `check-ui-literals.mjs`, `check-baselines.mjs` (`44` swallows, `0` `voidErr`, `9` `tsSuppressions`, `4` `console`) all passed. |
| **UI Tests** | `npm run test:ui` | **PASS** | Node UI suite: **18 files / 115 tests passed**; DOM UI suite: **12 files / 39 tests passed**. |
| **Reachability** | `node scripts/reachability.mjs` | **PASS** | `178` source files reachable. |
| **Workers Suite** | `npm run test:workers` (`vitest.workers.config.ts`) | **FAIL / STALL** | 1) Deterministic failure in `test/integration/keys/get_keys_degraded.test.ts` (`expected null to be 'role'` on `x-kc-degraded` because commit `0b0f4ac` removed the D1 `users` role query from `src/worker/router/dashboard/keys/get_keys.ts`).<br>2) Full `singleWorker: true` suite hung at `test/integration/gateway/no_capacity.test.ts` (whereas running `no_capacity.test.ts` in isolation passes in `1.88s`, 2/2 tests). |

---

## 2. Google AI Studio & Gemini API Documentation Findings

Sources reviewed: `ai.google.dev/gemini-api/docs` (`models`, `deprecations`, `changelog`, `rate-limits`, `pricing`, `openai`, `interactions`, `decisions`).

### 2.1 Model Lifecycle & Generation Updates (Late 2026)
* **Gemini 4 Family (Oct–Nov 2026):**
  * `gemini-4-argon` (Oct 13, 2026), `gemini-4-carbon` (Nov 10, 2026), `gemini-4-hydrogen` (Nov 12, 2026), `gemini-4-neon` (Nov 18, 2026).
  * Unified **1,048,576-token** context window; up to 65,536 synchronous output tokens (scaling up to 1M via `background=true`); configurable `thinking_level` (`low`, `medium`, `high`, and `xhigh` on `neon`/`hydrogen`).
  * Only **`gemini-4-hydrogen`** has Free Tier quota; `neon`, `argon`, and `carbon` are Paid Tier only (`0/0/0`).
* **Gemini 3.x Status & Auto-Routing:**
  * `gemini-3.5-flash` is **deprecated** (removed from AI Studio selector; requests auto-route to `gemini-3.6-flash`).
  * `gemini-3.7-flash` is **removed from AI Studio** (auto-routes to `gemini-3.8-flash`).
  * `gemini-3.8-flash` (Sep 2, 2026), `gemini-3.6-flash`, and `gemini-3.5-flash-lite` are active with no announced shutdown dates.
  * `gemini-3.1-flash-lite` (May 7, 2026) is scheduled for shutdown on **2027-05-07** (replacement: `gemini-3.5-flash-lite`).
  * `gemini-3.1-pro-preview` (Feb 19, 2026) has **0 / 0 / 0** Free Tier quota in AI Studio.
* **Gemini 2.x Retirements:**
  * `gemini-2.0-flash` / `2.0-flash-lite` shut down June 1, 2026.
  * `gemini-2.5-pro` and `gemini-2.5-flash` deprecated Nov 2, 2026; auto-reroute starting **December 1, 2026** (`2.5-pro` → `gemini-3.8-flash`, `2.5-flash` → `gemini-3.5-flash-lite`).
* **Gemma 4 Hosted Open-Weights (`gemma-4-31b-it`, `gemma-4-26b-a4b-it`):**
  * Hosted directly via Gemini API (`/v1beta/models/*`, `/v1beta/openai/*`), **256K context window**, native vision, native tool/function calling, structured JSON output, and built-in thinking mode.

### 2.2 API Key Policy & Format Evolution
* **June 19, 2026 — Unrestricted Key Block:** Gemini API stopped accepting requests from completely unrestricted legacy `AIza...` keys. Legacy `AIza` keys must be restricted to the Gemini API (or replaced with scoped `AQ.` Authorization Keys).
* **`AQ.` Scoped Authorization Tokens:** Google AI Studio issues `AQ.`-prefixed tokens bound to service accounts and strictly scoped to `generativelanguage.googleapis.com`. They do not disclose GCP project metadata in out-of-band probes (`docs/adr/006-modern-aq-key-quota-clustering.md`).

### 2.3 Protocol & Endpoint Surfaces
1. **OpenAI Compatibility Layer (`https://generativelanguage.googleapis.com/v1beta/openai/`):**
   * Supports `chat/completions`, `models`, `embeddings`, `images/generations`, streaming, structured outputs, and tool calling.
   * **Auth:** Uses `Authorization: Bearer <GEMINI_API_KEY>`.
   * **Does NOT support `/v1/audio/speech` (TTS).**
   * **Thinking Mapping:** `reasoning_effort` (`minimal`/`low`/`medium`/`high`/`xhigh`) maps to `thinking_level` (`thinking_budget` on 2.5). `reasoning_effort: "none"` is **unsupported** on Gemini 2.5 Pro, Gemini 3, and Gemini 4.
   * **Strict `thought_signature` Validation:** Gemini 3 & 4 require encrypted `thought_signature` metadata (`extra_content.google.thought_signature` in OpenAI-compat responses) to be echoed back verbatim across multi-turn function/tool calls; missing signatures trigger `400 INVALID_ARGUMENT`.
2. **Native `generateContent` / `streamGenerateContent` (`POST /v1beta/models/{model}:generateContent`):**
   * **Auth:** Uses `x-goog-api-key: <GEMINI_API_KEY>` (or `?key=...`).
   * **Lifecycle Status:** Google positions `generateContent` as "legacy" relative to the Interactions API, **but no deprecation or shutdown timeline has been announced**. It remains a core supported REST endpoint for text, vision, audio, and native TTS (`responseModalities: ["AUDIO"]`).
3. **Interactions API (`POST /v1beta/interactions`):**
   * **Auth:** `x-goog-api-key`.
   * **Design:** Primary unified REST endpoint for models and managed agents; supports multimodal `input` arrays, `response_format` (`text`, `image`, `audio`), `background: true`, `steps[]` timelines, per-modality `usage.output_tokens_by_modality`, and **server-side conversation state** (`store=true` default) chained via `previous_interaction_id`. Setting `store=false` disables `previous_interaction_id` and `background=true`.
   * **Pooling Constraint:** Server-side interaction state is scoped to the upstream Google project/key that created `interaction.id`. Follow-up `POST` (`previous_interaction_id`), `GET`, and `DELETE` calls must reach that same upstream key unless history is replayed onto another key.
4. **Decisions API (`POST /v1beta/decisions` / `createDecision`) & Embeddings (`embedContent`):**
   * `gemini-decision-1` evaluates up to 1,000 typed questions (`noul`, `choice`, `score`) in a single forward pass with **0 output tokens** (~150–250ms).
   * `gemini-embedding-001` (text) and `gemini-embedding-2` (multimodal) support `embedContent` and OpenAI `/embeddings`.
5. **Live API (`bidiGenerateContent` / `bidiGenerateMusic`):**
   * Real-time bidirectional audio/video streaming over WebSockets (`gemini-3.8-live`, `gemini-3.5-transcribe-live`, `gemini-2.5-flash-native-audio-dialog`, `lyria-realtime-exp`).

---

## 3. Verified Live Free-Tier Quotas (Google AI Studio & Groq)

### 3.1 Google AI Studio Free Tier Table (Captured from Live Project Dashboard, 2026-11-27)
Quotas are enforced **per Google Cloud project** (not per API key) and reset daily at **00:00 America/Los_Angeles (Pacific Time)**. On the Free Tier, Google warns inputs/outputs may be reviewed and used for product improvement.

#### Active Free-Tier Models (`RPM / TPM / RPD > 0`)
| Dashboard Name | API Model ID | Category | RPM | TPM | RPD |
|---|---|---|---:|---:|---:|
| Gemma 4 26B | `gemma-4-26b-a4b-it` | Text / Vision / Tools | 30 | 16K | **14,400** |
| Gemma 4 31B | `gemma-4-31b-it` | Text / Vision / Tools | 30 | 16K | **14,400** |
| Gemini Decision 1 | `gemini-decision-1` | Decisions API | 200 | 50K | **10,000** |
| Lyria Realtime | `lyria-realtime-exp` | Live Music | 15 | — | **1,500** |
| Gemini Embedding 1 | `gemini-embedding-001` | Embeddings | 100 | 30K | **1,000** |
| Gemini Embedding 2 | `gemini-embedding-2` | Multimodal Embeddings | 100 | 30K | **1,000** |
| Gemini 3.5 Flash Lite | `gemini-3.5-flash-lite` | Text-out | 15 | 250K | **500** |
| Gemini 3.1 Flash Lite | `gemini-3.1-flash-lite` | Text-out *(shutdown 2027-05-07)* | 15 | 250K | **500** |
| Antigravity | *(managed agent)* | Agents | 60 | 100K | **100** |
| Gemini 3.5 Transcribe | `gemini-3.5-transcribe` | Speech-to-Text | 3 | 10K | **25** |
| Gemini 4 Hydrogen | `gemini-4-hydrogen` | Text-out | 5 | 250K | **20** |
| Gemini 3.8 Flash | `gemini-3.8-flash` | Text-out | 5 | 250K | **20** |
| Gemini 3.6 Flash | `gemini-3.6-flash` | Text-out | 5 | 250K | **20** |
| Gemini 3 Flash | `gemini-3-flash-preview` | Text-out | 5 | 250K | **20** |
| Gemini 2.5 Flash | `gemini-2.5-flash` | Text-out *(deprecated Nov 2)* | 5 | 250K | **20** |
| Gemini 2.5 Flash Lite | `gemini-2.5-flash-lite` | Text-out | 10 | 250K | **20** |
| Gemini Robotics ER 2 Preview | `gemini-robotics-er-2-preview` | Embodied Reasoning | 5 | 250K | **20** |
| Gemini 3.8 Flash TTS | `gemini-3.8-flash-tts` | Multi-modal TTS | 3 | 10K | **10** |
| Gemini 3.8 Flash Lite TTS | `gemini-3.8-flash-lite-tts` | Multi-modal TTS | 3 | 10K | **10** |
| Gemini 3.1 Flash TTS | `gemini-3.1-flash-tts-preview` | Multi-modal TTS | 3 | 10K | **10** |
| Gemini 2.5 Flash TTS | `gemini-2.5-flash-preview-tts` | Multi-modal TTS | 3 | 10K | **10** |
| Gemini 3.8 Live | `gemini-3.8-live` | Live API (WebSocket) | Unlimited | 65K | Unlimited |
| Gemini 3.8 Live Extended Thinking | `gemini-3.8-live-extended-thinking` | Live API (WebSocket) | Unlimited | 65K | Unlimited |
| Gemini 3 Flash Live | `gemini-3.1-flash-live-preview` | Live API (WebSocket) | Unlimited | 65K | Unlimited |
| Gemini 3.5 Transcribe Live | `gemini-3.5-transcribe-live` | Live API (WebSocket) | Unlimited | 20K | Unlimited |
| Gemini 3.5 Live Translate | `gemini-3.5-live-translate-preview` | Live API (WebSocket) | Unlimited | 20K | Unlimited |
| Gemini 2.5 Flash Native Audio Dialog | `gemini-2.5-flash-native-audio-latest` | Live API (WebSocket) | Unlimited | 1M | Unlimited |

#### Zero-Quota / Paid-Only Models (`0 / 0 / 0` on Free Tier)
* **Text / Agents:** `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-3.1-pro-preview`, `gemini-2.5-pro`, `gemini-2.0-flash`, `gemini-2.0-flash-lite`, `gemini-2.5-computer-use-preview-10-2025`, `Deep Research Pro Preview`.
* **Image Generation:** `gemini-nano-banana-2.1`, `gemini-3.1-flash-image*`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image*`, `gemini-2.5-flash-image`.
* **Video / Music / Pro TTS:** `genie-4`, `gemini-omni-1.1-flash`, `gemini-omni-1.2-flash`, `lyria-3-pro-preview`, `lyria-3-clip-preview`, `gemini-2.5-pro-preview-tts`.
* **Grounding Tools:** Map grounding (`0/0` on all models); Search grounding (`0/0` on Gemini 3 and newer; `1.5K` listed only for Gemini 2 / 2.5 legacy tracks).

### 3.2 Groq Free Tier Limits & Live Model Inventory
Quotas are enforced **per organization** (not per API key) and reset at **00:00 UTC**:

| Category | Live Model IDs (Verified via `GET /openai/v1/models`) | RPM | RPD | TPM | TPD / Audio Cap |
|---|---|---:|---:|---:|---|
| **Text / Reasoning / Vision** | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b` | 30 | **1,000** | **8,000** | 200,000 TPD |
| **Speech-to-Text (STT)** | `whisper-large-v3`, `whisper-large-v3-turbo` | 20 | **2,000** | — | 7,200 audio-sec/hr · 28,800 audio-sec/day |
| **Text-to-Speech (TTS)** | `canopylabs/orpheus-v1-english`, `canopylabs/orpheus-arabic-saudi` | 10 | **100** | 1,200 | 3,600 TPD |
| **Guardrails** | `meta-llama/llama-prompt-guard-2-22m`, `meta-llama/llama-prompt-guard-2-86m`, `openai/gpt-oss-safeguard-20b` | 30 | 14,400 | 15,000 | 500,000 TPD |

*(Also visible on Groq key #1: `allam-2-7b`.)*

---

## 4. Workhorse Capability & Benchmark Evaluation

1. **`gemma-4-31b-it` (Dense 31B) & `gemma-4-26b-a4b-it` (MoE ~4B active):**
   * **Scores:** `31B` reaches **85.2% MMLU-Pro**, **89.2% AIME 2026**, **84.3% GPQA Diamond**, **80.0% LiveCodeBench v6** (`2150` Codeforces Elo), **~73–75% SWE-bench Verified**, and **~76.9% TAU2 Agentic**. `26B A4B` scores **82.6% MMLU-Pro**, **88.3% AIME**, **82.3% GPQA Diamond**, **77.1% LiveCodeBench**, **~65% SWE-bench**, with higher throughput.
   * **Role:** Exceptional primary coding/reasoning workhorse at **14,400 RPD**, constrained solely by its **16K TPM** cap per project.
2. **`gemini-3.5-flash-lite`:**
   * Lighter reasoning depth (minimal default thinking), **1M context window**, **250K TPM**, **500 RPD**. Ideal for long-context prompts (`>12K` tokens), PDFs, audio inputs, and bulk extraction where Gemma 4 / Groq TPM would trip.
3. **`gemini-3.8-flash` & `gemini-4-hydrogen`:**
   * `gemini-3.8-flash`: **90.8% Terminal-Bench 2.1**, **~61.6% SWE-Bench Pro**.
   * `gemini-4-hydrogen`: **~71.6% Agents' Last Exam v1.1**, **~58.8% HLE-Diamond**, **~57% Terminal-Bench 4.1**, `xhigh` thinking, markedly stronger tool-failure recovery.
   * **Role:** High-value scarce reasoning/agentic tier (**20 RPD**), preserved by routing everyday prompts to Gemma 4 / Groq / Flash-Lite first.
4. **Groq Workhorses (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`):**
   * **300–500+ tok/s** on Groq LPU, **131K context**, native tools/CoT; `qwen3.8-27b` adds native **vision**; constrained by **8K TPM** on Free Tier.

---

## 5. Independent Live Probe Findings (`.env` Credentials, 2026-11-27)

All checks ran read-only or with 1–4 token prompts against local `.env` credentials without exposing secrets or project numbers:

1. **Key Liveness:** **17/17 `AIza...` keys** returned `HTTP 200` on `GET /v1beta/models?pageSize=1000` (`65` models visible) and `GET /v1beta/openai/models` (`65` models). Groq key #1 returned `HTTP 200` (`11` models).
2. **Endpoint Verification (`gemini-3.5-flash-lite` on Key #1):**
   * `POST /v1beta/models/gemini-3.5-flash-lite:generateContent` → **`HTTP 200 OK`**
   * `POST /v1beta/openai/chat/completions` → **`HTTP 200 OK`**
   * `POST /v1beta/interactions` (`store: false`) → **`HTTP 200 OK`**
3. **Gemini 4 & Gemma 4 Demand Behavior:**
   * `gemini-4-hydrogen` on `/v1beta/openai/chat/completions` → **`HTTP 200 OK`**; on `/v1beta/interactions` → **`HTTP 503`** (`code: "service_unavailable"`, transient demand spike).
   * `gemma-4-26b-a4b-it` & `gemma-4-31b-it` both returned transient **`HTTP 503`** (*"This model is currently experiencing high demand"*), demonstrating why fast fallback from Gemma 4 → Flash-Lite / Groq is mandatory.
4. **CRITICAL DISCOVERY #1 — OpenAI-Compat Array-Wrapped Error Payload:**
   * `/v1beta/openai/chat/completions` returned errors wrapped in a top-level JSON array: `[{ "error": { "code": 503, "message": "...", "status": "UNAVAILABLE" } }]`.
5. **CRITICAL DISCOVERY #2 — GCP Probe `403 ACCESS_DENIED` Without Project Metadata:**
   * Querying `translation.googleapis.com/language/translate/v2` and `youtube.googleapis.com/youtube/v3/videos` with a working `AIza` key returned:
     ```json
     {
       "error": {
         "code": 403,
         "message": "Permission denied on the service.",
         "errors": [{ "message": "Permission denied on the service.", "domain": "global", "reason": "forbidden" }],
         "status": "PERMISSION_DENIED",
         "details": [
           {
             "@type": "type.googleapis.com/google.rpc.ErrorInfo",
             "reason": "ACCESS_DENIED",
             "domain": "googleapis.com",
             "metadata": { "service": "translate.googleapis.com" }
           },
           {
             "@type": "type.googleapis.com/google.rpc.LocalizedMessage",
             "locale": "en-US",
             "message": "Permission denied on the service."
           }
         ]
       }
     }
     ```
   * **Zero `consumer: "projects/<NUM>"`, `containerInfo`, `Help` URLs, or `ResourceInfo` were returned**, meaning even live `AIza` keys now behave like `AQ.` keys on out-of-band GCP probes.
6. **CRITICAL DISCOVERY #3 — Antigravity Managed Agent Endpoint Verification (`AIza` Free Tier):**
   * `GET /v1beta/models` exposes `antigravity-preview-05-2026` *(shut down Oct 5, 2026)*, `antigravity-preview-09-2026`, and `antigravity-preview-latest` (`1,048,576` input / `65,536` output; Free Tier dashboard limit **`60 RPM / 100K TPM / 100 RPD`**).
   * Calling `:generateContent` or `/v1beta/openai/chat/completions` on `antigravity-preview-latest` returns `400 INVALID_ARGUMENT`: `"This model only supports Interactions API."`
   * Calling `POST /v1beta/interactions` with `agent: "antigravity-preview-latest"` (or `"antigravity-preview-09-2026"`) requires `environment: "remote"` (missing it returns `400 Missing required field 'environment'`). Passing `environment: "remote"` + `background: true` returns **`HTTP 200`** with `{ id, status: "in_progress", environment_id, agent }` — confirming Free-Tier `AIza` keys can launch Antigravity remote agent interactions (Layer-1 pinned due to `environment_id` sandbox state).
