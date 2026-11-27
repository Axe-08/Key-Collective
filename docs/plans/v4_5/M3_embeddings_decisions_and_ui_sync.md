# Implementation Plan — Milestone 3 (M3): Embeddings, Decisions & Console/OpenAPI Sync

**Milestone Target:** High-RPD utility endpoints (`gemini-embedding-001`, `gemini-embedding-2`, `gemini-decision-1`), integer question-weighted CU, OpenAPI 3.1 sync, and Svelte 5 UI updates (`FR-34`, `FR-38`, `IR-27`, `IR-28`, `IR-29`, `AC-25`)  
**Milestone Branch:** `m/M3` (branched off post-M1 `feat/v4.5`; may execute in parallel with `m/M2`!)  
**Golden Eval Cases:** `TC-V45-16`, `TC-V45-17` ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Dependencies:** `M1` merged `--no-ff` into `feat/v4.5`.  
**Git Rule:** Strictly `--no-ff` merges (`wp/M3-*` → `m/M3` → `feat/v4.5`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart TD
    F["feat/v4.5 (post-M1)"] -->|"git switch -c m/M3"| M3["m/M3"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (3 share Agents)"]
        A1["wp/M3-A: Embeddings & Decisions Catalog + calculateCu(questionCount) (T-M3.1.*)"]
        A2["wp/M3-B: OpenAPI 3.1 v4.5 Spec, Contracts & /v1/models (T-M3.2.*)"]
        A3["wp/M3-C: UI Modality Badges, ModelPickers & Quota Hints (T-M3.3.*)"]
    end
    M3 --> A1 & A2 & A3
    A1 & A2 & A3 -->|"verify-tasks + git merge --no-ff + tsc"| B3_BARRIER["m/M3 (Wave 1 Merged)"]
    subgraph W2["Wave 2: Parallel Work-Package Branches (2 share Agents)"]
        B1["wp/M3-D: Embeddings Handler (/v1/embeddings & :embedContent) (T-M3.4.*)"]
        B2["wp/M3-E: Decisions Handler (/v1beta/decisions) (T-M3.5.*)"]
    end
    B3_BARRIER --> B1 & B2
    B1 & B2 -->|"verify-tasks + git merge --no-ff + Coordinator Wiring (T-M3.0.1)"| G3["M3 Exit Gate + ui build -> git merge --no-ff m/M3"]
```

---

## 2. Sub-Agent Ownership Matrix

### Wave 1 (Off `m/M3`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Forbidden Files |
|---|---|---|---|---|
| **`wp/M3-A`** | Registry & CU Math Engineer | `share` | `src/router/registry/catalog.ts`, `src/router/registry/registry.ts`, `src/router/registry/types.ts`, `src/storage/repositories/cost_ledger/` (add `modality`, `audioSeconds`, `questionCount`), `test/unit/router/utility_cu.test.ts` (new) | `ui/**`, `src/worker/openapi_spec.ts`, `docs/plans/**` |
| **`wp/M3-B`** | API Contract & OpenAPI Engineer | `share` | `src/worker/openapi_spec.ts`, `src/contracts/api/responses.ts`, `src/worker/router/model_routes.ts` (`/v1/models` modality/RPM/TPM/RPD fields), `test/unit/worker/openapi.test.ts` | `src/router/registry/**`, `ui/**`, `docs/plans/**` |
| **`wp/M3-C`** | Svelte 5 UI Engineer | `share` | `ui/src/lib/Playground.svelte`, `ui/src/lib/ApiDocs.svelte`, `ui/src/lib/api_docs/PricingTable.svelte`, `ui/src/lib/api_docs/generators.ts`, `ui/src/lib/KeysView.svelte`, `ui/src/lib/KeysTable.svelte`, `ui/src/lib/types.ts`, `ui/src/lib/ModelPickers.dom.test.ts`, `ui/src/lib/KeysView.dom.test.ts` (new) | `src/**`, `migrations/**`, `docs/plans/**` |

### Wave 2 (Off Post-Wave-1 `m/M3`)
| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Golden Cases |
|---|---|---|---|---|
| **`wp/M3-D`** | Embeddings Endpoint Engineer | `share` | `src/worker/router/utility/embeddings_handler.ts` (new), `test/integration/gateway/embeddings.test.ts` (new) | `TC-V45-16` |
| **`wp/M3-E`** | Decisions Endpoint Engineer | `share` | `src/worker/router/utility/decisions_handler.ts` (new), `test/integration/gateway/decisions.test.ts` (new) | `TC-V45-17` |
| **Coordinator** | Route Wiring & Gate Lead | `inherit` | Merges Wave 2 `--no-ff`, pulls `feat/v4.5` `--no-ff` if `m/M2` landed first, wires `src/worker/api/v1_router.ts` & `src/worker/router/core/dispatcher.ts` (`T-M3.0.1`), runs `npm run gate` & UI build | `AC-25` |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M3-<Agent>` from `m/M3`, logs `WP_RED_LOG` before every `feat`/`fix` commit, runs `WP_BASE=m/M3 scripts/wp.sh check` before committing `1 T-M3.* ID` per commit, never edits `docs/plans/v4_5/*.md`, and ends with `git switch --detach HEAD`.

### M3-A (`wp/M3-A` — Catalog & Question-Weighted CU)
- [ ] T-M3.1.1 Write failing `test/unit/router/utility_cu.test.ts` asserting `EMBEDDING` (`cuBase: 2n, cuInPer1k: 1n`) and `DECISION` (`cuBase: 1n, cuInPer1k: 1n, cuPerQuestion: 1n`) `bigint` CU math (`test(M3-A): ... (T-M3.1.1)`)
- [ ] T-M3.1.2 Run `red T-M3.1.2`, then register `gemini-embedding-001`, `gemini-embedding-2` (`100 RPM / 30K TPM / 1,000 RPD`, `modality: "embedding"`) and `gemini-decision-1` (`200 RPM / 50K TPM / 10,000 RPD`, `256K` ctx, `modality: "decision"`) (`feat(M3-A): ... (T-M3.1.2)`)
- [ ] T-M3.1.3 Run `red T-M3.1.3`, then add `cuPerQuestion` integer math to `calculateCu` and extend `CostLedgerRepository.recordEvent` with `modality`, `audioSeconds`, `questionCount` (`feat(M3-A): ... (T-M3.1.3)`)

### M3-B (`wp/M3-B` — OpenAPI 3.1 Spec & `/v1/models` Contract)
- [ ] T-M3.2.1 Write failing assertions in `test/unit/worker/openapi.test.ts` for v4.5 endpoints, modality headers, and `/v1/models` RPD/TPM fields (`test(M3-B): ... (T-M3.2.1)`)
- [ ] T-M3.2.2 Run `red T-M3.2.2`, then update `openapi_spec.ts` (`/v1/embeddings`, `:embedContent`, `/v1beta/decisions`, `:generateContent`, `/v1beta/interactions*`), `responses.ts`, and `model_routes.ts` (`feat(M3-B): ... (T-M3.2.2)`)

### M3-C (`wp/M3-C` — Svelte 5 UI Modality & RPD Hints)
- [ ] T-M3.3.1 Write failing DOM tests (`ui/src/lib/KeysView.dom.test.ts`, `ui/src/lib/ModelPickers.dom.test.ts`) verifying dynamic `/v1/models` modality/RPM/TPM/RPD rendering and zero literal violations (`test(M3-C): ... (T-M3.3.1)`)
- [ ] T-M3.3.2 Run `red T-M3.3.2`, then update `Playground.svelte`, `ApiDocs.svelte`, `ui/src/lib/api_docs/PricingTable.svelte`, `ui/src/lib/api_docs/generators.ts` (adding native Gemini, Interactions L1/L2 + Antigravity, Audio, Embeddings, Decisions, Live WS, and `x-kc-*` header SDK snippets), `KeysView.svelte`, `KeysTable.svelte`, and `ui/src/lib/types.ts` dynamically from `/v1/models` (`feat(M3-C): ... (T-M3.3.2)`)

### M3-D (`wp/M3-D` — Embeddings Handler)
- [ ] T-M3.4.1 Write failing `test/integration/gateway/embeddings.test.ts` (`TC-V45-16`) (`test(M3-D): ... (T-M3.4.1)`)
- [ ] T-M3.4.2 Run `red T-M3.4.2`, then implement `EmbeddingsHandler` (`src/worker/router/utility/embeddings_handler.ts`) supporting `/v1/embeddings` (`Bearer`) and `:embedContent` / `:batchEmbedContents` (`x-goog-api-key`) with `modality: "embedding"` CU settlement (`feat(M3-D): ... (T-M3.4.2)`)

### M3-E (`wp/M3-E` — Decisions Handler)
- [ ] T-M3.5.1 Write failing `test/integration/gateway/decisions.test.ts` (`TC-V45-17` including `questions <= 1,000` validation) (`test(M3-E): ... (T-M3.5.1)`)
- [ ] T-M3.5.2 Run `red T-M3.5.2`, then implement `DecisionsHandler` (`src/worker/router/utility/decisions_handler.ts`) proxying `/v1beta/decisions` (`x-goog-api-key`) and settling token + question CU (`feat(M3-E): ... (T-M3.5.2)`)

---

## 4. Wave Merge Barriers, Route Wiring & Exit Gate
1. **Wave 1 Barrier (on `m/M3`):** Verify & `--no-ff` merge `wp/M3-A..C` into `m/M3`, delete `wp/*`, run `npm run typecheck`, launch Wave 2 (`wp/M3-D`, `wp/M3-E`).
2. **Wave 2 Barrier & Router Wiring (on `m/M3`):**
   * Verify & `--no-ff` merge `wp/M3-D` and `wp/M3-E`.
   * If `m/M2` already merged `--no-ff` into `feat/v4.5` while `M3` ran in parallel, run `git merge --no-ff feat/v4.5` on `m/M3` first to avoid router collisions.
   * Coordinator wires `/v1/embeddings`, `:embedContent`, `:batchEmbedContents`, and `/v1beta/decisions` into `src/worker/api/v1_router.ts` & `src/worker/router/core/dispatcher.ts` (`feat(M3): wire embeddings and decisions routes (T-M3.0.1)`) and ticks M3 checklist.
3. **Exit Gate & Merge:** Run `npm run gate && cd ui && npm run build`, verify `check-ui-literals.mjs`, then:
   ```bash
   git switch feat/v4.5
   git merge --no-ff m/M3 -m "Merge Milestone M3: Embeddings, Decisions, OpenAPI, and UI sync"
   git branch -d m/M3
   ```
