# Dev QA Pass 6: Key Collective v4.6 Certification Checklist

**Target Branch:** `develop` (merged `--no-ff` from `feat/v4.6`)  
**Environments (`--env dev`):**
- **API Edge Gateway:** `https://api-dev.key-col.axe08.tech`
- **Web Console & Playground:** `https://console-dev.key-col.axe08.tech`
- **Admin Surveillance:** `https://admin-dev.key-col.axe08.tech`
- **Target D1 Database:** `key-collective-d1-dev`

---

## 0. Pre-Flight & Quality Gate

- [x] **0.1. Local Quality Gate & Build:**
  - `npm run gate:fast` (`101` test files / `1162` tests + SQL mock, UI literal, and baseline checks) passed.
  - `npm run test:ui` (`14` test files / `42` tests) and `npm --prefix ui run build` passed.

- [x] **0.2. Live Tail Observability (`--env dev`):**
  ```bash
  npx wrangler tail --env dev --format json
  ```
  *Expectation: 0 uncaught exceptions, 0 `SQLITE_ERROR` on `PoolCoordinatorDO` `custom_rpd_limit` column upgrade. (Verified via `wrangler tail --env dev --format json`: 0 exceptions, 0 `SQLITE_ERROR` across live `console-dev` QA.)*

---

## 1. Optional Global Key RPD Cap & Per-Model Limits

- [x] **1.1. New Key Defaults `rpd_limit = null` (Optional Daily Cap):**
  - Open **Add Key** modal in `console-dev` (`LimitsPriorityGrid.svelte`) and verify `Daily cap (optional)` accepts blank (`Unlimited`) with `HelpTooltip`.
  - Verify `GET /api/keys` returns `rpd_limit: null` (or user-configured integer), `cu_today`, and `cu_budget_today`.
  *(Verified on `console-dev` `index-C3vWBw5k.js`: `Daily cap (optional)` renders with `placeholder="Unlimited"` + `?` tooltip; `GET /api/keys` returns `rpd_limit`, `cu_today`, and `cu_budget_today`.)*

- [x] **1.2. `GET /api/keys/:id/quotas` & `PATCH /api/keys/:id/quotas`:**
  - Verify `GET /api/keys/:id/quotas` returns `200` with `rpd_limit`, `cu_today`, `cu_budget_today`, and per-model breakdown for the key's provider (`catalog_rpd_limit`, `custom_rpd_limit`, `effective_rpd_limit`, `cu_base`, `cu_budget`).
  - Verify cross-tenant / nonexistent key returns `404`.
  - Verify `PATCH /api/keys/:id/quotas` updates `rpd_limit` (including `null` for unlimited) and per-model `custom_rpd_limit` (including `0` to disable a model on that key, and `null` to reset to catalog default).
  *(Verified live on `key_google_mx1cm9fk_00e3af`: `GET` `200`, `PATCH` `200` with `rpd_limit: 2000` + `gemma-4-26b-a4b-it: 5000` -> `cu_budget_today: "82825"`, persisted across reopen, and restored cleanly to `null`.)*

- [ ] **1.3. Per-Model Limit Enforcement in `PoolCoordinatorDO`:**
  - Setting `custom_rpd_limit = 0` on one model on a key excludes that `(key_id, model)` without blocking other models on the same key; resetting to `null` restores routing. *(Covered by unit/DO logic + `PATCH /api/keys/:id/quotas` persistence; skipped live request exhaustion on shared pool.)*

---

## 2. Cumulative CU 24h Dispatch & Single-Key Pop-Up Modal

- [x] **2.1. Cumulative `bigint` CU 24h Dispatch Cell (`KeysView.svelte`):**
  - Verify **24h Dispatch (CU)** column displays `{cu_today} / {cu_budget_today} CU` and `{dispatches_today} req · Limits ↗`. *(Verified `0 / 101,625 CU` and `0 req · Limits ↗` across keys on `console-dev`.)*

- [x] **2.2. Single-Key Pop-Up Modal (`KeyQuotasModal.svelte`):**
  - Clicking a key's **24h Dispatch (CU)** cell opens a single pop-up modal (`role="dialog"`) — **no** inline row expansion.
  - Edit `Optional Global Daily Cap` or a model's `Daily Limit Override`, click **Save Limits**, and confirm persistence across modal reopen / page refresh. *(Verified live on `console-dev` with 0 inline expansions.)*

---

## 3. Website `unslop` & Plain-Language Clarity Pass

- [x] **3.1. `HelpTooltip.svelte` & Jargon Simplification:**
  - Verify `?` tooltips render and are readable on hover/focus for **24h Dispatch (CU)**, **Warm-up Countdown / Observation**, **Shared Pool** (`Give-and-Take Pool`), **24h CU Contributed**, **Community Debt**, and **Net Balance**.
  - Verify 0 console errors and 0 failed network requests across Console tabs (`Dashboard`, `Keys`, `Pool`, `Analytics`). *(Verified live on `console-dev`: 0 app console errors, 0 failed network requests across 50 requests.)*
