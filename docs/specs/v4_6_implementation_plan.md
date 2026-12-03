# Key Collective v4.6 — Detailed Implementation Plan

> **Spec:** [PRD_v4_6.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD_v4_6.md)  
> **Target Branch:** `feat/v4.6` (branched from `develop` after `v4.5` promotion to `master`)  
> **Quality Gate:** `npm run gate:fast` + `npm run test:ui` + `npm --prefix ui run build`

---

## Work Package Overview

| WP | Scope | Primary Files |
| :--- | :--- | :--- |
| **WP-4.6.1** | Zod contracts & CU budget helper (`bigint`) | `src/contracts/api/responses.ts`, `src/credits/key_budget.ts` (new) |
| **WP-4.6.2** | `PoolCoordinatorDO` & `KeyPoolDO` optional `rpd_limit` + `custom_rpd_limit` | `src/pool/coordinator_do.ts`, `src/pool/key_pool_do.ts`, `src/worker/router/dashboard/keys/post_key.ts` |
| **WP-4.6.3** | Dashboard API routes (`GET` / `PATCH /api/keys/:id/quotas` + `GET /api/keys` CU fields) | `src/worker/router/dashboard/keys/get_keys.ts`, `src/worker/router/dashboard/keys/quotas.ts` (new), `src/worker/router/dashboard/handler.ts` |
| **WP-4.6.4** | UI: `KeysView.svelte` cumulative CU cell + `KeyQuotasModal.svelte` pop-up + `AddKeyModal.svelte` optional RPD | `ui/src/lib/KeyQuotasModal.svelte` (new), `ui/src/lib/KeysView.svelte`, `ui/src/lib/AddKeyModal.svelte`, `ui/src/lib/api.ts`, `ui/src/lib/types.ts` |
| **WP-4.6.5** | Website `unslop` polish + plain-language jargon simplification & tooltips | `ui/src/App.svelte`, `ui/src/lib/*.svelte`, `ui/src/lib/standing/*`, `ui/src/lib/workbench/*` |
| **WP-4.6.6** | EDD unit, DO, and Svelte DOM tests | `test/unit/pool/key_model_quotas.test.ts`, `test/unit/worker/key_quotas_routes.test.ts`, `ui/src/lib/KeyQuotasModal.dom.test.ts` |

---

## WP-4.6.1 — Shared Contracts & Pure `bigint` Budget Helper

1. **Create `src/credits/key_budget.ts`:**
   - Pure deterministic helper `computeKeyCuBudget(models: ModelDef[], customLimits: Record<string, number | null | undefined>, globalRpdLimit: number | null): bigint`.
   - For each model matching the key's provider:
     - `effectiveRpd = customLimits[model.id] ?? model.rpdLimit ?? 0`
     - `modelCuBudget = BigInt(effectiveRpd) * BigInt(model.baseCu ?? 1)` (using exact catalog integer CU weight).
   - Return total cumulative `bigint` CU across all models on that key (and expose `effectiveRpd` per model).
   - Zero floating-point operations; `0n` safe fallback.
2. **Update `src/contracts/api/responses.ts`:**
   - Change `APIKeySchema.rpd_limit` to `z.number().int().positive().nullable()`.
   - Add `cu_today: z.string().optional()` and `cu_budget_today: z.string().optional()` to `APIKeySchema`.
   - Add `KeyModelQuotaSchema` and `KeyQuotasResponseSchema` for `GET` / `PATCH /api/keys/:id/quotas`.

---

## WP-4.6.2 — `PoolCoordinatorDO` & `KeyPoolDO` Quota Storage & Enforcement

1. **`src/pool/coordinator_do.ts`:**
   - **Schema migration (idempotent `ensureSchema`):**
     - `ALTER TABLE key_model_stats ADD COLUMN custom_rpd_limit INTEGER;` (guarded by `PRAGMA table_info(key_model_stats)` just like `cooldown_until` / `rpd_exhausted_until` at line `344`).
     - Allow `keys.rpd_limit` to be `NULL` in `registerKey` (stop coercing `null` to `1500` when omitted/nullable; only store an integer when explicitly set).
   - **Leasing SQL predicates (lines `953`, `1080`, `1126`, `1162`):**
     - Replace `AND k.day_count < k.rpd_limit` with:
       ```sql
       AND (k.rpd_limit IS NULL OR k.day_count < k.rpd_limit)
       ```
     - Replace `AND k.day_count < MIN(k.rpd_limit, COALESCE(k.effective_rpd, k.rpd_limit))` with:
       ```sql
       AND (
         (k.rpd_limit IS NULL AND k.effective_rpd IS NULL)
         OR k.day_count < CASE
           WHEN k.rpd_limit IS NOT NULL AND k.effective_rpd IS NOT NULL THEN MIN(k.rpd_limit, k.effective_rpd)
           ELSE COALESCE(k.rpd_limit, k.effective_rpd)
         END
       )
       ```
     - Add per-model `custom_rpd_limit` check in the `key_model_stats` subquery/join:
       - If `kms.custom_rpd_limit IS NOT NULL`, require `kms.dispatches_today < kms.custom_rpd_limit` (so `0` disables that model on the key immediately).
   - **Per-model RPD limit lookup (`line 1834`):**
     - Query `custom_rpd_limit` alongside `dispatches_today` and use `kModelRow?.custom_rpd_limit ?? catalogRpd`.
   - **New RPC methods on `PoolCoordinatorDO`:**
     - `getKeyQuotas(keyId: string)`: returns `{ rpdLimit, dispatchesToday, modelStats }` from `keys` + `key_model_stats`.
     - `updateKeyQuotas(keyId: string, owner: string, patch: { rpdLimit?: number | null; modelLimits?: Record<string, number | null> })`: verifies `owner`, updates `keys.rpd_limit`, upserts `key_model_stats.custom_rpd_limit`, and returns updated state.
2. **`src/pool/key_pool_do.ts`:**
   - Store `rpdLimit: number | null` and `modelLimits?: Record<string, number>` in `this.ctx.storage` for private/owned key state, syncing updates to `PoolCoordinatorDO`.
3. **`src/worker/router/dashboard/keys/post_key.ts`:**
   - Change `rpd_limit` schema to `z.number().int().positive().nullable().optional()`.
   - Default `rpdLimit` to `null` (optional) instead of `500` / `1000` when omitted.

---

## WP-4.6.3 — Dashboard API Endpoints

1. **Update `src/worker/router/dashboard/keys/get_keys.ts`:**
   - Fetch per-key `cu_served` sum (`cu_today`) and `custom_rpd_limit` map from `PoolCoordinatorDO`, compute `cu_budget_today` using `computeKeyCuBudget(...)`, and include `rpd_limit` (`number | null`), `cu_today`, and `cu_budget_today` in each returned `APIKey`.
2. **Create `src/worker/router/dashboard/keys/quotas.ts`:**
   - `handleGetKeyQuotas(request, env, auth, keyId)`:
     - Verifies tenant owns `keyId` (`403`/`404` otherwise).
     - Merges `DEFAULT_MODEL_DEFINITIONS` for the key's provider with `PoolCoordinatorDO.getKeyQuotas(keyId)` and returns `KeyQuotasResponse`.
   - `handlePatchKeyQuotas(request, env, auth, keyId)`:
     - Parses body with Zod (`rpd_limit?: number | null`, `model_limits?: Record<string, number | null>`).
     - Rejects negative numbers or unknown model IDs for that provider (`400`).
     - Calls `KeyPoolDO` + `PoolCoordinatorDO.updateKeyQuotas(...)` and returns updated `KeyQuotasResponse`.
3. **Wire routes in `src/worker/router/dashboard/handler.ts`:**
   - `GET /api/keys/:id/quotas`
   - `PATCH /api/keys/:id/quotas`

---

## WP-4.6.4 — Frontend `KeyQuotasModal.svelte` & `KeysView.svelte`

1. **`ui/src/lib/api.ts` & `ui/src/lib/types.ts`:**
   - Add `getKeyQuotas(keyId)` and `updateKeyQuotas(keyId, payload)` methods.
   - Update `APIKey` type (`rpd_limit: number | null`, `cu_today?: string`, `cu_budget_today?: string`).
2. **`ui/src/lib/KeysView.svelte`:**
   - Replace `{k.dispatches_today ?? 0} / {k.rpd_limit ?? '—'}` cell with a clickable button opening **`KeyQuotasModal`** for that single key:
     - Primary text: `{formatCu(k.cu_today ?? '0')} / {formatCu(k.cu_budget_today ?? '0')} CU`
     - Secondary subtext: `{k.dispatches_today ?? 0} req` + `(cap: {k.rpd_limit})` if `k.rpd_limit !== null`.
   - Track `let quotasModalKey = $state<APIKey | null>(null);` so **at most one** pop-up can ever be open (zero inline row expansion).
3. **Create `ui/src/lib/KeyQuotasModal.svelte`:**
   - Modal overlay (matching `RotateKeyModal.svelte` styling, Escape/backdrop close, focus trap).
   - **Global Key RPD Ceiling section:** Toggle/input for optional `rpd_limit` (blank/`null` = "Unlimited (per-model governed)").
   - **Per-Model Limits Table:** Lists every model for the key's provider (`google` or `groq`):
     - Model ID + modality badge
     - `dispatches_today / effective_rpd_limit`
     - `cu_served` (`bigint` CU)
     - Cooldown indicator (if `cooldown_until > now` or `rpd_exhausted_until > now`)
     - Numeric input for `custom_rpd_limit` (`0` = disabled on this key, blank = catalog default) + "Reset" button.
   - **Save Changes** calls `api.updateKeyQuotas(...)`, invalidates/refreshes keys cache, and shows success toast.
4. **Update `ui/src/lib/AddKeyModal.svelte`:**
   - Make RPD limit clearly labeled **"Optional Daily Request Cap (leave blank for per-model limits)"** with placeholder `Per-model default`.

---

## WP-4.6.5 — Website `unslop` Polish & Plain-Language Clarity Pass

1. **Apply the `unslop` skill across `ui/src/`:**
   - Read `/home/akshit/.gemini/config/skills/unslop/SKILL.md` and audit all Console & Admin views (`Dashboard`, `KeysView`, `PoolView`, `Analytics`, `Workbench`, `ApiDocs`, `Admin`).
   - Tighten spacing rhythm, color restraint, typography hierarchy, card density, icon consistency, and motion without breaking `check-ui-literals.mjs` or `ui_no_invented_data.test.ts`.
2. **Jargon Simplification & Tooltips (`HelpTooltip.svelte`):**
   - Create a lightweight accessible `HelpTooltip.svelte` (`aria-label` + hover/focus popover) and audit overly technical terms:
     - `Vested Tier` / `Standing Multiplier` → plain-English label (e.g. **Trust Tier** / **Share Bonus**) + tooltip explaining how contributing healthy keys unlocks higher pool limits.
     - `OBSERVATION` → plain label + tooltip ("24-hour warm-up check on new keys before full community sharing").
     - `CU` (Credit Units) → tooltip explaining integer capacity units across models.
     - `Shared Project Cluster` → tooltip explaining why keys from the same Google Cloud project share one rate limit.
     - `Reciprocal Commons` → simplified copy explaining give-a-key, use-the-pool sharing.

---

## WP-4.6.6 — Verification & EDD Tests

1. **Unit & DO Tests:**
   - `test/unit/pool/key_model_quotas.test.ts`:
     - Verify `rpd_limit = null` allows `> 1,500` dispatches on `gemma-4-26b-a4b-it` up to `14,400`.
     - Verify `custom_rpd_limit = 0` blocks only that model on the key while other models still lease.
     - Verify optional global `rpd_limit` acts as a hard ceiling when set.
     - Verify `computeKeyCuBudget` uses exact `bigint` arithmetic.
   - `test/unit/worker/key_quotas_routes.test.ts`:
     - Verify `GET /api/keys/:id/quotas` & `PATCH /api/keys/:id/quotas` ownership checks (`403`/`404`), validation (`400`), and persistence.
2. **UI DOM Tests:**
   - `ui/src/lib/KeyQuotasModal.dom.test.ts`:
     - Clicking the **24h Dispatch** cell in `KeysView` opens a single `KeyQuotasModal` pop-up (no inline row expansion).
     - Editing global `rpd_limit` (including clearing to `null`) and per-model limits dispatches `PATCH /api/keys/:id/quotas`.
3. **Final Gate:**
   - `npm run gate:fast && npm run test:ui && npm --prefix ui run build`.
