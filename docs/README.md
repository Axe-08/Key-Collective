# Key Collective Documentation Index

This directory contains the technical documentation, specifications, architecture blueprints, legal dossiers, and operational runbooks for Key Collective v4.0 and v4.5.

---

## Directory Organization

| Directory | Purpose | Key Documents |
|---|---|---|
| [`specs/`](file:///home/akshit/Projects/Key%20Collective/docs/specs/) | Product and system specifications | [PRD.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD.md), [PRD_v4_5.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD_v4_5.md), [gcp_probe.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/gcp_probe.md), [telemetry_spec.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/telemetry_spec.md), [QA/](file:///home/akshit/Projects/Key%20Collective/docs/specs/QA/) ([v4_5_edd_testing_plan.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/QA/v4_5_edd_testing_plan.md)) |
| [`architecture/`](file:///home/akshit/Projects/Key%20Collective/docs/architecture/) | High-level and low-level system designs, milestones, and cost models | [system_design.md](file:///home/akshit/Projects/Key%20Collective/docs/architecture/system_design.md), [v4_5_milestones.md](file:///home/akshit/Projects/Key%20Collective/docs/architecture/v4_5_milestones.md), [budget_model.md](file:///home/akshit/Projects/Key%20Collective/docs/architecture/budget_model.md), [threat_model.md](file:///home/akshit/Projects/Key%20Collective/docs/architecture/threat_model.md), [ci_cd_architecture.md](file:///home/akshit/Projects/Key%20Collective/docs/architecture/ci_cd_architecture.md) |
| [`plans/v4_5/`](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/) | Step-by-step EDD implementation plans for v4.5 milestones (`M0`–`M6`) | [M0](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M0_gate_and_repo_hygiene.md), [M1](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M1_catalog_per_model_rpd_and_protocol_fixes.md), [M2](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M2_native_gemini_and_interactions_l1.md), [M3](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M3_embeddings_decisions_and_ui_sync.md), [M4](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M4_multimodal_audio_and_fallback_matrix.md), [M5](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M5_interactions_l2_and_adr006_clustering.md), [M6](file:///home/akshit/Projects/Key%20Collective/docs/plans/v4_5/M6_live_ws_proxy_and_release_gate.md) |
| [`golden_tests/`](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/) | Eval-Driven Development (EDD) golden benchmark suites | [cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/cases.yaml), [v4_5_cases.yaml](file:///home/akshit/Projects/Key%20Collective/docs/golden_tests/v4_5_cases.yaml) |
| [`adr/`](file:///home/akshit/Projects/Key%20Collective/docs/adr/) | Curated Architecture Decision Records (ADRs) | [ADR-001](file:///home/akshit/Projects/Key%20Collective/docs/adr/001-cloudflare-native-architecture.md) to [ADR-006](file:///home/akshit/Projects/Key%20Collective/docs/adr/006-modern-aq-key-quota-clustering.md) |
| [`operations/`](file:///home/akshit/Projects/Key%20Collective/docs/operations/) | SRE runbooks, failure mode analyses, and disaster recovery | [fmea_and_runbook.md](file:///home/akshit/Projects/Key%20Collective/docs/operations/fmea_and_runbook.md) |
| [`legal/`](file:///home/akshit/Projects/Key%20Collective/docs/legal/) | Intermediary liability compliance (India IT Act §79), provider TOS dossiers, and data governance | [provider_tos_legal_dossier.md](file:///home/akshit/Projects/Key%20Collective/docs/legal/provider_tos_legal_dossier.md), [data_governance.md](file:///home/akshit/Projects/Key%20Collective/docs/legal/data_governance.md) |
| [`research/`](file:///home/akshit/Projects/Key%20Collective/docs/research/) | Competitive landscapes, v4.5 research, incompatibilities, and audit history | [v4_5_ecosystem_and_probe_research.md](file:///home/akshit/Projects/Key%20Collective/docs/research/v4_5_ecosystem_and_probe_research.md), [v4_5_system_changes_and_incompatibilities.md](file:///home/akshit/Projects/Key%20Collective/docs/research/v4_5_system_changes_and_incompatibilities.md), [INTENT_AUDIT.md](file:///home/akshit/Projects/Key%20Collective/docs/research/INTENT_AUDIT.md), [v4_competitive_landscape.md](file:///home/akshit/Projects/Key%20Collective/docs/research/v4_competitive_landscape.md), [PROGRESS_PHASE3_PHASEF.md](file:///home/akshit/Projects/Key%20Collective/docs/research/PROGRESS_PHASE3_PHASEF.md) |
| [`codeflow/`](file:///home/akshit/Projects/Key%20Collective/docs/codeflow/) | Microscopic Control Flow Graphs (CFGs) and Def-Use matrices | [Codeflow-Index.md](file:///home/akshit/Projects/Key%20Collective/docs/codeflow/Codeflow-Index.md) |
| [`study_guide/`](file:///home/akshit/Projects/Key%20Collective/docs/study_guide/) | Comprehensive mdBook textbook & pedagogy guide | [00_preface_and_syllabus.md](file:///home/akshit/Projects/Key%20Collective/docs/study_guide/00_preface_and_syllabus.md) |

---

## Canonical Invariants

All architecture and implementation within Key Collective must respect the constitutional invariants outlined in [GEMINI.md](file:///home/akshit/Projects/Key%20Collective/GEMINI.md) and [PRD.md](file:///home/akshit/Projects/Key%20Collective/docs/specs/PRD.md):
1. **Zero Plaintext Keys:** AES-256-GCM encryption with unique 12-byte nonces stored alongside ciphertext in D1.
2. **Per-Tenant Durable Object Isolation:** `env.KEY_POOL.idFromName(tenantId)` prevents any cross-tenant state leakage.
3. **Integer Capacity Units (`bigint` CU):** All capacity accounting is integer CU; zero floating-point math; zero currency.
4. **DO Transactional Storage for Hot State:** In-memory circuit breaker and RPM counters sync to `this.ctx.storage`.
5. **Non-Blocking Telemetry:** High-frequency events stream via `ctx.waitUntil()` to Workers Analytics Engine.
6. **Strict Quality Gate:** All changes must pass `make gate` (<10s) before merge.
