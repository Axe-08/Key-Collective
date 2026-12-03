# Key Collective v4.6 — Per-Model Key Quotas & Cumulative CU Dispatch Specification

> **Version Transition:** `v4.5` (Full Free-Tier Multi-Surface Commons) → **`v4.6`** (Optional Global Key RPD, Per-Model Key Limits, Cumulative `bigint` CU Dispatch & Single-Key Quotas Modal)  
> **Document Type:** Product & System Requirements Specification (Delta over [PRD_v4_5.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD_v4_5.md))  
> **Governing Constitution:** [GEMINI.md](file:///home/akshit/Projects/Key%20Collective/GEMINI.md) (strict TS, no `any`, `bigint` CU, DO transactional storage, per-tenant DO isolation)  
> **Implementation Plan:** [v4_6_implementation_plan.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/v4_6_implementation_plan.md)

---

## 1. Problem Statement & Motivation

In **v4.5**, `PoolCoordinatorDO` tracks per-`(key_id, model)` cooldowns and catalog RPD limits (`20 RPD` on `gemini-3.8-flash` vs `14,400 RPD` on `gemma-4-26b-a4b-it`), **but**:
1. `keys.rpd_limit` in `PoolCoordinatorDO` (`src/pool/coordinator_do.ts`) acts as a **hard aggregate key-level cap** (`k.day_count < k.rpd_limit`), defaulting to `500` on new Google key submissions (`src/worker/router/dashboard/keys/post_key.ts`) or `1500` on legacy keys. A user routing exclusively to `gemma-4-26b-a4b-it` (`14,400 RPD`) is artificially blocked at `500` or `1500` requests.
2. `KeysView.svelte` displays `dispatches_today / rpd_limit` as raw request counts, which neither reflects **CU (Credit Units)** served/budgeted nor lets users inspect or customize **per-model RPD limits** on a key.

---

## 2. Goals & Non-Goals

### 2.1 Goals
1. **Optional Global RPD Ceiling per Key:**
   - Make `rpd_limit` on a key **optional (`null` = no aggregate key-level request cap)**.
   - When `rpd_limit` is `null`, `PoolCoordinatorDO` governs leasing strictly via per-`(key_id, model)` limits (`custom_rpd_limit ?? catalog.rpdLimit`), `effective_rpd`, and RPM/TPM gates.
   - When a user explicitly sets a numeric `rpd_limit`, it acts as a hard daily safety ceiling across all models on that key.
2. **Per-`(key_id, model)` Custom Limits:**
   - Allow key owners to set/override `rpd_limit` (and optionally disable/pause a specific model on a key by setting `0`) per model on each key.
   - Unspecified models inherit the provider catalog default from `DEFAULT_MODEL_DEFINITIONS` (`src/router/registry/catalog.ts`).
   - Validation: custom per-model `rpd_limit` must be an integer `>= 0` and `<= catalog.rpdLimit` (or positive override if user has a higher-tier key, configurable via explicit opt-in or bounded to safe max).
3. **24h Dispatch Column = Cumulative `bigint` CU Rollup:**
   - The **24h Dispatch** column in `KeysView.svelte` displays the key's **cumulative CU used today / cumulative CU budget** (`bigint` integer math, zero floats):
     - `cu_used_today`: sum of `cu_served` across all models on that key in `key_model_stats` for the current UTC day.
     - `cu_budget_today`: sum across the key's active provider models of `(effective_model_rpd * model_base_cu)`, capped only if the user set a finite global `rpd_limit` (or shown as cumulative model CU budget with an optional global cap indicator).
   - Keep raw `dispatches_today` visible as secondary muted text or inside the modal so operators still have request count visibility.
4. **Single-Key Quotas Pop-Up Modal (No Inline Expansion):**
   - Clicking the **24h Dispatch** cell (or a **Quotas** action button) opens a **single modal dialog** (`KeyQuotasModal.svelte`) for that specific key — **never** inline row expansion, preventing table pollution and ensuring only one key's limits are inspected/edited at a time.
   - Inside the modal:
     - Optional **Global Key RPD Limit** input (with clear "Unlimited / Per-model governed" toggle or blank = `null`).
     - Summary header: `cu_used_today / cu_budget_today CU` and `dispatches_today` requests today.
     - Scrollable per-model table for that key's provider (`google` or `groq`): model name, modality badge, `dispatches_today / model_rpd_limit`, `cu_served` (`bigint` CU), cooldown/status pill, and inline editable `custom_rpd_limit` input + "Reset to catalog default" action.
5. **Website Unslop & Plain-Language Clarity Pass (`unslop`):**
   - Run a full `unslop` design-polish pass across the Console & Admin UIs (`ui/src/`) to eliminate generic AI-generated visual tells (uneven spacing, cluttered cards, noisy gradients/glows, inconsistent typography/hierarchy, redundant uppercase tracked labels).
   - **Jargon Simplification & Contextual Tooltips:** Audit all user-facing copy (e.g., `Vested Tier`, `Observation`, `Reciprocal Commons`, `Standing Multiplier`, `CU`, `Quota Cluster`) and either simplify labels into plain English or pair them with concise `?` info tooltips explaining what they mean in 1 sentence for non-specialist users.

### 2.2 Explicit Non-Goals
- No floating-point CU math anywhere in backend or UI (`GEMINI.md` invariant).
- No multi-row inline accordion expansion in `KeysView.svelte`.
- No breaking change to existing proxy routing hot paths (`lease`, `reportOutcome`, `recordDispatch`).

---

## 3. Data Model & API Contracts

### 3.1 Durable Object Storage (`PoolCoordinatorDO` & `KeyPoolDO`)
- **`PoolCoordinatorDO` (`keys` table):**
  - `rpd_limit INTEGER` becomes **nullable** (`NULL` = no aggregate key-level cap).
  - Existing `AND k.day_count < k.rpd_limit` predicates become `AND (k.rpd_limit IS NULL OR k.day_count < k.rpd_limit)` (and for borrowed keys with `effective_rpd`: `AND (k.rpd_limit IS NULL AND k.effective_rpd IS NULL OR k.day_count < COALESCE(MIN(k.rpd_limit, k.effective_rpd), k.rpd_limit, k.effective_rpd))`).
- **`PoolCoordinatorDO` (`key_model_stats` table):**
  - Add `custom_rpd_limit INTEGER` (nullable; `NULL` = use `catalog.rpdLimit`).
  - Effective per-model daily limit = `COALESCE(custom_rpd_limit, catalog.rpdLimit)`.
  - Setting `custom_rpd_limit = 0` excludes that `(key_id, model)` from leasing without affecting other models on the same key.
- **`KeyPoolDO` (`this.ctx.storage`):**
  - Persist `rpdLimit: number | null` and `modelLimits?: Record<string, number>` on the per-key record so quota overrides survive DO eviction and sync cleanly to `PoolCoordinatorDO`.

### 3.2 REST Endpoints & Zod Contracts (`src/contracts/api/responses.ts`)
- **`APIKeySchema` additions:**
  - `rpd_limit: z.number().int().positive().nullable()` (nullable optional ceiling)
  - `cu_today: z.string().optional()` (`bigint` serialized as decimal string in JSON)
  - `cu_budget_today: z.string().optional()` (`bigint` serialized as decimal string in JSON)
- **`GET /api/keys/:id/quotas`:**
  - Owner-authenticated (`auth.tenantId` owns `:id`).
  - Returns `{ key_id, provider, rpd_limit, dispatches_today, cu_today, cu_budget_today, models: KeyModelQuotaEntry[] }` where each entry has `{ model, modality, dispatches_today, cu_served, catalog_rpd_limit, custom_rpd_limit, effective_rpd_limit, base_cu, cooldown_until, rpd_exhausted_until }`.
- **`PATCH /api/keys/:id/quotas`:**
  - Owner-authenticated.
  - Body: `{ rpd_limit?: number | null, model_limits?: Record<string, number | null> }`.
  - Validates integer bounds, persists to `KeyPoolDO` + `PoolCoordinatorDO` (and D1 metadata if stored), and returns the updated `GET /api/keys/:id/quotas` payload.

---

## 4. Acceptance Criteria
1. Newly submitted Google keys default `rpd_limit` to `null` (or user-provided optional value), allowing `14,400 RPD` on `gemma-4-26b-a4b-it` without hitting a `500`/`1500` key ceiling.
2. Setting `custom_rpd_limit` for a model (including `0` to disable a model on that key) is enforced immediately by `PoolCoordinatorDO` without affecting other models on the same key.
3. `KeysView.svelte` renders **24h Dispatch** as cumulative `bigint` CU (`cu_today / cu_budget_today CU`), and clicking it opens a single `KeyQuotasModal` pop-up (only one modal open at a time).
4. All CU math uses `bigint`; zero `any`; `npm run gate:fast` and `npm run test:ui` pass.
