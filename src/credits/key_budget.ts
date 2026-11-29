/**
 * Key Collective v4.6 — Pure `bigint` Key CU Budget & Model Limit Helpers
 *
 * Computes cumulative daily CU capacity across all active models for a key's
 * provider using exact `bigint` arithmetic (GEMINI.md invariant).
 */

import type { ModelDef } from "../types/models";

export function canonicalCatalogProvider(provider: string): "google" | "groq" | string {
  const lower = provider.toLowerCase();
  return lower === "gemini" ? "google" : lower;
}

export interface KeyModelBudgetEntry {
  model: string;
  modality: string;
  catalogRpmLimit: number;
  customRpmLimit: number | null;
  effectiveRpmLimit: number;
  catalogRpdLimit: number;
  customRpdLimit: number | null;
  effectiveRpdLimit: number;
  cuBase: bigint;
  cuBudget: bigint;
}

export interface KeyCuBudgetResult {
  totalCuBudget: bigint;
  entries: KeyModelBudgetEntry[];
}

/**
 * Computes per-model and cumulative `bigint` CU capacity for a key.
 *
 * - Each model uses `customLimits[model.id] ?? model.rpdLimit ?? 0`.
 * - Setting a model's custom limit to `0` disables it on that key (`0n` CU budget).
 * - If a finite `globalRpdLimit` is set, the cumulative CU budget still reflects
 *   the sum of active model budgets (and callers can surface the global RPD cap
 *   alongside it).
 */
export function computeKeyCuBudget(
  models: readonly ModelDef[],
  provider: string,
  customLimits: Readonly<Record<string, number | null | undefined>> = {},
  _globalRpdLimit: number | null = null,
  customRpmLimits: Readonly<Record<string, number | null | undefined>> = {}
): KeyCuBudgetResult {
  const targetProvider = canonicalCatalogProvider(provider);
  let totalCuBudget = 0n;
  const entries: KeyModelBudgetEntry[] = [];

  for (const m of models) {
    if (!m.isActive || canonicalCatalogProvider(m.provider) !== targetProvider) {
      continue;
    }
    const catalogRpmLimit = Math.max(0, Math.trunc(m.rpmLimit ?? 0));
    const rawCustomRpm = customRpmLimits[m.id];
    const customRpmLimit =
      typeof rawCustomRpm === "number" && Number.isFinite(rawCustomRpm)
        ? Math.max(0, Math.trunc(rawCustomRpm))
        : null;
    const effectiveRpmLimit = customRpmLimit ?? catalogRpmLimit;

    const catalogRpdLimit = Math.max(0, Math.trunc(m.rpdLimit ?? 0));
    const rawCustom = customLimits[m.id];
    const customRpdLimit =
      typeof rawCustom === "number" && Number.isFinite(rawCustom)
        ? Math.max(0, Math.trunc(rawCustom))
        : null;
    const effectiveRpdLimit = customRpdLimit ?? catalogRpdLimit;
    const cuBase = m.cuBase !== undefined && m.cuBase > 0n ? m.cuBase : 1n;
    const cuBudget = BigInt(effectiveRpdLimit) * cuBase;
    totalCuBudget += cuBudget;

    entries.push({
      model: m.id,
      modality: m.modality ?? "chat",
      catalogRpmLimit,
      customRpmLimit,
      effectiveRpmLimit,
      catalogRpdLimit,
      customRpdLimit,
      effectiveRpdLimit,
      cuBase,
      cuBudget,
    });
  }

  return { totalCuBudget, entries };
}
