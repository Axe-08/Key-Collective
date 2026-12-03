# Implementation Plan — Milestone 4 (M4): Multimodal Audio & Bidirectional Compatibility Matrix

**Milestone Target:** Bidirectional STT (`/v1/audio/transcriptions`) and TTS (`/v1/audio/speech`) across Groq & Google + deterministic `422 unsupported_fallback_capability` gate (`FR-35`, `FR-36`, `FR-37`, `FR-38`, `IR-25`, `AC-26`, `AC-27`)  
**Milestone Branch:** `m/M4` (branched off post-M2/M3 `feat/v4.5`; Waves 1–2 disjoint from `m/M5`)  
**Golden Eval Cases:** `TC-V45-18` through `TC-V45-21` ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Dependencies:** `M2` and `M3` merged `--no-ff` into `feat/v4.5`.  
**Git Rule:** Strictly `--no-ff` merges (`wp/M4-*` → `m/M4` → `feat/v4.5`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart TD
    F["feat/v4.5 (post-M2 & M3)"] -->|"git switch -c m/M4"| M4["m/M4"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (3 share Agents)"]
        A1["wp/M4-A: Audio Catalog Models + Audio-Sec/Tok CU Math (T-M4.1.*)"]
        A2["wp/M4-B: Canonical IR & Compatibility Matrix (T-M4.2.*)"]
        A3["wp/M4-C: Pure STT & TTS Protocol Translators (T-M4.3.*)"]
    end
    M4 --> A1 & A2 & A3
    A1 & A2 & A3 -->|"verify-tasks + git merge --no-ff + tsc"| B4_BARRIER["m/M4 (Wave 1 Merged)"]
    subgraph W2["Wave 2: Parallel Work-Package Branches (3 share Agents)"]
        B1["wp/M4-D: POST /v1/audio/transcriptions Handler (T-M4.4.*)"]
        B2["wp/M4-E: POST /v1/audio/speech Handler (T-M4.5.*)"]
        B3["wp/M4-F: Wire Compatibility Gate into Cascade & Native Fallback (T-M4.6.*)"]
    end
    B4_BARRIER --> B1 & B2 & B3
    B1 & B2 & B3 -->|"verify-tasks + git merge --no-ff + Coordinator Wiring (T-M4.0.1)"| G4["M4 Exit Gate -> git merge --no-ff m/M4"]
```

---

## 2. Sub-Agent Ownership Matrix

### Wave 1 (Off `m/M4`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M4-A`** | Audio Catalog & CU Engineer | `share` | `src/router/registry/catalog.ts`, `src/router/registry/registry.ts`, `test/unit/router/audio_cu.test.ts` (new) | `FR-38` |
| **`wp/M4-B`** | Compatibility Matrix Engineer | `share` | `src/proxy/adapters/types.ts` (new), `src/proxy/adapters/compatibility.ts` (new), `src/errors/routing_errors.ts` (`UnsupportedFallbackCapabilityError`), `test/unit/proxy/compatibility_matrix.test.ts` (new) | `TC-V45-20` |
| **`wp/M4-C`** | Protocol Translation Engineer | `share` | `src/proxy/adapters/stt.ts` (new), `src/proxy/adapters/tts.ts` (new), `src/proxy/adapters/index.ts` (new), `test/unit/proxy/audio_adapters.test.ts` (new) | `TC-V45-18`, `TC-V45-19` |

### Wave 2 (Off Post-Wave-1 `m/M4`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M4-D`** | STT Endpoint Engineer | `share` | `src/worker/router/audio/stt_handler.ts` (new), `test/integration/gateway/audio_stt.test.ts` (new) | `TC-V45-18`, `TC-V45-21` |
| **`wp/M4-E`** | TTS Endpoint Engineer | `share` | `src/worker/router/audio/tts_handler.ts` (new), `test/integration/gateway/audio_tts.test.ts` (new) | `TC-V45-19` |
| **`wp/M4-F`** | Fallback Matrix Integrator | `share` | `src/router/cascade/fallback.ts`, `src/worker/router/native_gemini/handler.ts`, `test/integration/commons/cross_provider_chat_fallback.test.ts` (new) | `TC-V45-20` |
| **Coordinator** | Route & OpenAPI Integrator | `inherit` | Merges Wave 2 `--no-ff`, wires `src/worker/api/v1_router.ts`, `src/worker/router/core/dispatcher.ts`, `src/worker/openapi_spec.ts` (`T-M4.0.1`), runs `npm run gate` | `AC-26`, `AC-27` |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M4-<Agent>` from `m/M4`, logs `WP_RED_LOG` before every `feat`/`fix` commit, runs `WP_BASE=m/M4 scripts/wp.sh check` before every atomic commit, never edits `docs/plans/v4_5/*.md`, and ends with `git switch --detach HEAD`.

### M4-A (`wp/M4-A` — Audio Catalog & `bigint` CU Math)
- [ ] T-M4.1.1 Write failing `test/unit/router/audio_cu.test.ts` asserting `cuPerAudioSec` and `cuAudioOutPer1k` integer `bigint` math via `ceilDiv` (`test(M4-A): ... (T-M4.1.1)`)
- [ ] T-M4.1.2 Run `red T-M4.1.2`, then register Google STT (`gemini-3.5-transcribe`: `3 RPM / 25 RPD`), Google TTS (`gemini-3.8-flash-lite-tts`, `gemini-3.8-flash-tts`, `gemini-3.1-flash-tts-preview`: `3 RPM / 10 RPD`), Groq STT (`whisper-large-v3-turbo`, `whisper-large-v3`: `20 RPM / 2,000 RPD`), and Groq TTS (`canopylabs/orpheus-v1-english`, `canopylabs/orpheus-arabic-saudi`: `10 RPM / 100 RPD`) + extend `calculateCu` (`feat(M4-A): ... (T-M4.1.2)`)

### M4-B (`wp/M4-B` — `compatibility.ts` & `422` Error)
- [ ] T-M4.2.1 Write failing `test/unit/proxy/compatibility_matrix.test.ts` (`TC-V45-20`: context >131K, TPM limit, PDF/video, strict headers, signature stripping) (`test(M4-B): ... (T-M4.2.1)`)
- [ ] T-M4.2.2 Run `red T-M4.2.2`, then add `UnsupportedFallbackCapabilityError` (`422 unsupported_fallback_capability`) and `evaluateFallbackCompatibility` in `src/proxy/adapters/{types,compatibility}.ts` (`feat(M4-B): ... (T-M4.2.2)`)

### M4-C (`wp/M4-C` — Pure STT/TTS Payload Translators)
- [ ] T-M4.3.1 Write failing `test/unit/proxy/audio_adapters.test.ts` for Groq multipart ↔ Google `inlineData` STT and Groq `/audio/speech` ↔ Google `AUDIO` TTS translation (`test(M4-C): ... (T-M4.3.1)`)
- [ ] T-M4.3.2 Run `red T-M4.3.2`, then implement `src/proxy/adapters/stt.ts` (`feat(M4-C): ... (T-M4.3.2)`)
- [ ] T-M4.3.3 Run `red T-M4.3.3`, then implement `src/proxy/adapters/tts.ts` and `src/proxy/adapters/index.ts` (`feat(M4-C): ... (T-M4.3.3)`)

### M4-D (`wp/M4-D` — `POST /v1/audio/transcriptions`)
- [ ] T-M4.4.1 Write failing `test/integration/gateway/audio_stt.test.ts` (`TC-V45-18`, `TC-V45-21`) (`test(M4-D): ... (T-M4.4.1)`)
- [ ] T-M4.4.2 Run `red T-M4.4.2`, then implement `SttHandler` (`MAX_AUDIO_UPLOAD_BYTES` `413` pre-buffer check, Groq Whisper primary → Google `gemini-3.5-transcribe` / `3.5-flash-lite` fallback, `audio_seconds` CU settlement) (`feat(M4-D): ... (T-M4.4.2)`)

### M4-E (`wp/M4-E` — `POST /v1/audio/speech`)
- [ ] T-M4.5.1 Write failing `test/integration/gateway/audio_tts.test.ts` (`TC-V45-19`) (`test(M4-E): ... (T-M4.5.1)`)
- [ ] T-M4.5.2 Run `red T-M4.5.2`, then implement `TtsHandler` (Groq `orpheus-*` primary → Google TTS native `AUDIO` payload fallback, binary stream normalization, modality CU settlement) (`feat(M4-E): ... (T-M4.5.2)`)

### M4-F (`wp/M4-F` — Cross-Provider Fallback Matrix Integration)
- [ ] T-M4.6.1 Write failing `test/integration/commons/cross_provider_chat_fallback.test.ts` (`TC-V45-20`) (`test(M4-F): ... (T-M4.6.1)`)
- [ ] T-M4.6.2 Run `red T-M4.6.2`, then wire `evaluateFallbackCompatibility` into `executeCascadeRouting` (`fallback.ts`) and `NativeGeminiHandler` returning deterministic `422 unsupported_fallback_capability` instead of silent truncation (`feat(M4-F): ... (T-M4.6.2)`)

---

## 4. Wave Merge Barriers, Route Wiring & Exit Gate
1. **Wave 1 Barrier (on `m/M4`):** Verify `M4-A..C` via `scripts/wp.sh verify-tasks`, `git merge --no-ff wp/M4-*`, delete `wp/*`, run `npm run typecheck`, launch Wave 2 (`wp/M4-D..F`).
2. **Wave 2 Barrier & Router Wiring (on `m/M4`):** Verify & `--no-ff` merge `wp/M4-D..F`; Coordinator wires `/v1/audio/transcriptions` and `/v1/audio/speech` into `v1_router.ts`, `dispatcher.ts`, and `openapi_spec.ts` (`feat(M4): wire audio endpoints and compatibility schemas (T-M4.0.1)`) and ticks M4 checklist.
3. **Exit Gate & Merge:** Run `npm run gate` (including `reachability.mjs` and `check-baselines.mjs`), then `git switch feat/v4.5 && git merge --no-ff m/M4 -m "Merge Milestone M4: Multimodal audio and compatibility matrix" && git branch -d m/M4`.
