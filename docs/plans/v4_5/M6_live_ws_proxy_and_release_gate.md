# Implementation Plan — Milestone 6 (M6): Live WebSocket Proxy & Release Cutover

**Milestone Target:** Real-time WebSocket Live API proxy (`GET /v1beta/live`), runtime `0.3.0` bump, full EDD certification, and promotion from `feat/v4.5` → `develop` (`FR-40`, `AC-30`, `NFR-08`–`NFR-12`)  
**Milestone Branch:** `m/M6` (final feature milestone branched off post-M4/M5 `feat/v4.5`)  
**Golden Eval Cases:** `TC-V45-24` + full `TC-V45-01`..`24` matrix ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Dependencies:** `M4` and `M5` merged `--no-ff` into `feat/v4.5`.  
**Git Rule:** Strictly `--no-ff` merges (`wp/M6-*` → `m/M6` → `feat/v4.5` → `develop`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart TD
    F["feat/v4.5 (M0–M5 merged)"] -->|"git switch -c m/M6"| M6["m/M6"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (2 share + 1 read-only inherit)"]
        A1["wp/M6-A: Live API Catalog Models & WebSocket Proxy /v1beta/live (T-M6.1.*)"]
        A2["wp/M6-B: Runtime Version 0.3.0 Bump & CONTEXT.md / OpenAPI Sync (T-M6.2.*)"]
        A3["M6-C (inherit): Pre-Merge Invariant & Security Auditor (Read-Only)"]
    end
    M6 --> A1 & A2
    A1 & A2 -->|"verify-tasks + git merge --no-ff + Gate"| A3
    A3 --> W2["Wave 2: Live Smoke Certification & Cert Report (T-M6.3.1)"]
    W2 -->|"git merge --no-ff m/M6"| F2["feat/v4.5 (Certified v4.5)"]
    F2 -->|"User Sign-off -> git merge --no-ff feat/v4.5"| D["develop (CI --env dev)"]
```

---

## 2. Sub-Agent Ownership Matrix

| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M6-A`** | WebSocket Proxy Engineer | `share` | `src/router/registry/catalog.ts` (Live models), `src/worker/router/live/ws_proxy.ts` (new), `src/worker/router/live/index.ts` (new), `src/worker/api/v1_router.ts`, `src/worker/router/core/dispatcher.ts`, `test/integration/gateway/live_websocket.test.ts` (new) | `TC-V45-24` |
| **`wp/M6-B`** | Release & Grounding Docs Engineer | `share` | `package.json` (`0.3.0`), `src/worker/gateway/console_handler.ts` (`0.3.0`), `src/worker/openapi_spec.ts` (`0.3.0` + `/v1beta/live`), `CONTEXT.md` (v4.5 sync), `README.md` (user-facing v4.5 platform & API guide) | Release sync |
| **`M6-C`** | Constitutional & Security Auditor | `inherit` | Read-only audit across all `feat/v4.5` changes verifying `GEMINI.md` invariants, `scripts/baselines.json`, zero `?key=` / `x-goog-api-key` secret leaks, and `PRD_v4_5.md` `AC-16`..`AC-30` coverage | All ACs |
| **Coordinator** | Release Certifier | `inherit` | Merges `wp/M6-A` & `wp/M6-B` `--no-ff`, runs full gates & `.env` smoke, writes `docs/specs/QA/v4_5_pre_develop_certification.md` (`T-M6.3.1`), promotes `--no-ff` to `develop` upon sign-off | Release |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M6-<Agent>` from `m/M6`, logs `WP_RED_LOG` before every `feat`/`fix` commit, runs `WP_BASE=m/M6 scripts/wp.sh check` before every atomic commit, never edits `docs/plans/v4_5/*.md`, and ends with `git switch --detach HEAD`.

### M6-A (`wp/M6-A` — Live API WebSocket Proxy)
- [ ] T-M6.1.1 Write failing `test/integration/gateway/live_websocket.test.ts` (`TC-V45-24`: `Upgrade: websocket` guard `426`, auth, hidden upstream key, `usageMetadata` CU settlement) (`test(M6-A): ... (T-M6.1.1)`)
- [ ] T-M6.1.2 Run `red T-M6.1.2`, then register Free Tier Live models (`gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `gemini-3.1-flash-live-preview`, `gemini-3.5-transcribe-live`, `gemini-3.5-live-translate-preview`, `gemini-2.5-flash-native-audio-latest`) in `catalog.ts` (`feat(M6-A): ... (T-M6.1.2)`)
- [ ] T-M6.1.3 Run `red T-M6.1.3`, then implement `handleLiveWebSocketUpgrade` (`src/worker/router/live/{ws_proxy,index}.ts`) bridging `WebSocketPair` to upstream `BidiGenerateContent` with `x-goog-api-key` (`feat(M6-A): ... (T-M6.1.3)`)
- [ ] T-M6.1.4 Wire `GET /v1beta/live` into `src/worker/api/v1_router.ts` & `src/worker/router/core/dispatcher.ts` (`feat(M6-A): ... (T-M6.1.4)`)

### M6-B (`wp/M6-B` — Version Bump & Grounding Sync)
- [ ] T-M6.2.1 Bump `"0.2.0"` → `"0.3.0"` across `package.json`, `src/worker/gateway/console_handler.ts`, and `src/worker/openapi_spec.ts` (adding `/v1beta/live` spec) (`chore(M6-B): ... (T-M6.2.1)`)
- [ ] T-M6.2.2 Update `CONTEXT.md` with v4.5 directory map, migrations `0001`–`0028`, all new `/v1/*` and `/v1beta/*` endpoints, and per-model Free Tier invariants (`docs(M6-B): ... (T-M6.2.2)`)
- [ ] T-M6.2.3 Update root `README.md` from `v4.0` to `v4.5` documenting Free Tier catalog/quotas, Interactions L1 pinning vs L2 `kc_int_*` replay, Antigravity `environment: "remote"`, Audio/Embeddings/Decisions/Live WS endpoints, and `422` strict compatibility headers (`docs(M6-B): ... (T-M6.2.3)`)

---

## 4. Wave 2 — Certification, `--no-ff` Merge & Promotion to `develop`
1. **Merge Wave 1 onto `m/M6`:**
   ```bash
   COMMON_DIR="$(git rev-parse --git-common-dir)"
   git switch m/M6
   for wp in M6-A M6-B; do
     WP_BASE=m/M6 WP_PROGRESS_FILE=docs/plans/v4_5/M6_live_ws_proxy_and_release_gate.md WP_RED_LOG="$COMMON_DIR/wp_red.log" bash scripts/wp.sh verify-tasks "$wp"
     git merge --no-ff "wp/$wp" -m "Merge $wp into m/M6"
     git branch -d "wp/$wp"
   done
   ```
2. **Execute Full Automated Verification:**
   ```bash
   npm run gate
   cd ui && npm run build
   node scripts/verify_catalog.mjs
   ```
3. **Run Read-Only `M6-C` Audit & Redacted Live `.env` Smoke Checks:**
   * `AIza` `COMMUNITY` submission & proof-of-life (`gemini-3.5-flash-lite`, `gemma-4-26b-a4b-it`).
   * Native `:generateContent`, Interactions L1/L2, Embeddings, Decisions, STT/TTS fallback, and WebSocket `/v1beta/live` handshake.
4. **Certification Report (`T-M6.3.1`):** Commit `docs(M6): record v4.5 pre-develop certification report (T-M6.3.1)` in `docs/specs/QA/v4_5_pre_develop_certification.md` and tick M6 checklist.
5. **Merge Milestone onto `feat/v4.5`:**
   ```bash
   git switch feat/v4.5
   git merge --no-ff m/M6 -m "Merge Milestone M6: Live WebSocket proxy and v4.5 release readiness"
   git branch -d m/M6
   ```
6. **Promotion to `develop` (Only after explicit user sign-off):** Sync local `develop` cleanly, merge `git merge --no-ff feat/v4.5 -m "Release Key Collective v4.5 (runtime 0.3.0)"` into `develop`, and verify `.github/workflows/ci-dev.yml` deploys cleanly to `--env dev`.
