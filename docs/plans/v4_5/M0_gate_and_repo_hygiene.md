# Implementation Plan — Milestone 0 (M0): Gate Stabilization, `wp.sh` v4.5 Support & Repo Hygiene

**Milestone Branch:** `m/M0` (branched off `feat/v4.5`, merged back strictly with `--no-ff`)  
**Milestone Target:** Clean green `npm run gate` on `feat/v4.5` + parallel-safe `scripts/wp.sh` overrides (`AC-16`, `NFR-10`)  
**Golden Eval Cases:** `TC-V45-01` ([v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml))  
**Preconditions:** `feat/v4.5` checked out cleanly with reviewed v4.5 docs committed on `wp/v4.5-docs` (merged `--no-ff`).  
**Git Rule:** Strictly `--no-ff` merges (`wp/M0-*` → `m/M0` → `feat/v4.5`) and `1 task ID = 1 atomic commit`. Zero cherry-picks or squashes.

---

## 1. Parallel Execution & Branch Topology

```mermaid
flowchart LR
    B0["feat/v4.5"] -->|"git switch -c m/M0"| M0["m/M0"]
    subgraph W1["Wave 1: Parallel Work-Package Branches (3 share Agents)"]
        A1["wp/M0-A: Fix get_keys_degraded (T-M0.1.*)"]
        A2["wp/M0-B: Fix Miniflare singleWorker Hang (T-M0.2.*)"]
        A3["wp/M0-C: wp.sh WP_PROGRESS_FILE & WP_RED_LOG Overrides (T-M0.3.*)"]
    end
    M0 --> A1 & A2 & A3
    A1 & A2 & A3 -->|"verify-tasks + git merge --no-ff + Untracked Cleanup"| V0["m/M0 Gate: npm run gate x3"]
    V0 -->|"git merge --no-ff m/M0"| B1["feat/v4.5 (M0 green)"]
```

---

## 2. Sub-Agent Ownership Matrix

| Branch / Agent | Role | Workspace | Owned Files (Read/Write) | Forbidden Files |
|---|---|---|---|---|
| **`wp/M0-A`** | Test Remediation Engineer | `share` | `test/integration/keys/get_keys_degraded.test.ts` (and `src/worker/router/dashboard/keys/get_keys.ts` **only** if missing-header bug confirmed) | `vitest.workers.config.ts`, `scripts/wp.sh`, `docs/plans/**` |
| **`wp/M0-B`** | Miniflare Runtime Debugger | `share` | `vitest.workers.config.ts`, `test/setup/apply-migrations.ts`, leaking integration/DO test files under `test/integration/**` or `test/do/**` | `test/integration/keys/get_keys_degraded.test.ts`, `scripts/wp.sh`, `docs/plans/**` |
| **`wp/M0-C`** | Workflow Tooling Engineer | `share` | `scripts/wp.sh` (`WP_PROGRESS_FILE`, `WP_RED_LOG` optional env overrides preserving existing defaults), `test/unit/pure/wp_g1_guardrails.test.ts` | `test/integration/**`, `src/**`, `docs/plans/**` |
| **Coordinator** | Repo Hygiene & Integrator | `inherit` | Deletes untracked stale `docs/HANDOVER.md` & `docs/PROGRESS.md`, ticks M0 checklist, merges `wp/M0-A..C` (`--no-ff`), verifies `npm run gate` (`3×`) | — |

---

## 3. Sub-Agent Git Protocol & Granular Task Checklists (`scripts/wp.sh`)

Every `share` writer cuts `git switch -c wp/M0-<Agent>` from `m/M0`, runs `WP_BASE=m/M0 scripts/wp.sh check` before every commit, keeps `1 T-M0.* ID` per commit, never edits `docs/plans/v4_5/*.md`, and finishes with `git switch --detach HEAD`.

### M0-A (`wp/M0-A` — Reconcile `get_keys_degraded.test.ts`)
- [ ] T-M0.1.1 Inspect `git show 0b0f4ac -- src/worker/router/dashboard/keys/get_keys.ts`; rewrite `get_keys_degraded.test.ts` to assert partial coordinator shard degradation (`coordinator:groq` failing while `coordinator:google` succeeds, checking `x-kc-degraded` & non-admin `tenant_id` redaction) (`test(M0-A): ... (T-M0.1.1)`)
- [ ] T-M0.1.2 Remove destructive `ALTER TABLE users RENAME TO users_x` side effects so sibling Miniflare tests are never corrupted, log `red T-M0.1.2` before removing/fixing if header defect existed, and pass `get_keys_degraded.test.ts` (`fix(M0-A): ... (T-M0.1.2)`)

### M0-B (`wp/M0-B` — Diagnose & Fix `test:workers` Single-Worker Hang)
- [ ] T-M0.2.1 Reproduce the hang at `test/integration/gateway/no_capacity.test.ts` via `--reporter=verbose` and add lifecycle/teardown guard assertions (`test(M0-B): ... (T-M0.2.1)`)
- [ ] T-M0.2.2 Run `red T-M0.2.2` against the stall/leak guard, fix unclosed `fetchMock` (`deactivate()` in `afterAll`/`afterEach`), unconsumed `Response.body` streams, or uncancelled SSE/DO timers without skipping/relaxing assertions (`fix(M0-B): ... (T-M0.2.2)`)

### M0-C (`wp/M0-C` — Parallel Worktree Support in `scripts/wp.sh`)
- [ ] T-M0.3.1 Add failing unit tests in `test/unit/pure/wp_g1_guardrails.test.ts` verifying `WP_PROGRESS_FILE` and `WP_RED_LOG` overrides while keeping default `.wp/red.log` and `docs/PROGRESS.md` behavior intact (`test(M0-C): ... (T-M0.3.1)`)
- [ ] T-M0.3.2 Update `scripts/wp.sh` (`RED_LOG="${WP_RED_LOG:-.wp/red.log}"` and `WP_PROGRESS_FILE` fallback before `docs/PROGRESS.md`), verify `wp_g1_guardrails.test.ts` + `scripts/wp.sh selftest` pass (`chore(M0-C): ... (T-M0.3.2)`)

---

## 4. Wave 2 — `--no-ff` Merge Barrier & M0 Exit Gate
1. **Untracked Stale File Cleanup:** Confirm `docs/HANDOVER.md` is `0` bytes and `docs/PROGRESS.md` duplicates [PROGRESS_PHASE3_PHASEF.md](file:///home/akshit/Projects/Key%20Collective/docs/research/PROGRESS_PHASE3_PHASEF.md), then remove both untracked files cleanly.
2. **Strict `--no-ff` Wave Merges onto `m/M0` (Zero Cherry-Picks / Zero `--ff`):**
   ```bash
   git switch m/M0
   for wp in M0-A M0-B M0-C; do
     git merge --no-ff "wp/$wp" -m "Merge $wp into m/M0"
     git branch -d "wp/$wp"
   done
   ```
3. **Full Stability Check (`3×`):**
   ```bash
   WP_BASE=feat/v4.5 scripts/wp.sh forbid
   npm run gate && npm run test:workers && npm run test:workers
   ```
4. **Land Milestone Bubble onto `feat/v4.5`:**
   ```bash
   git switch feat/v4.5
   git merge --no-ff m/M0 -m "Merge Milestone M0: Gate stabilization, wp.sh overrides, and repo hygiene"
   git branch -d m/M0
   ```
5. Confirm `git status -sb` is clean (`feat/v4.5`), `develop` is untouched, and **M0** passes `TC-V45-01` (`AC-16`).
