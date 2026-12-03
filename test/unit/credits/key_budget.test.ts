import { describe, expect, it } from "vitest";
import { computeKeyCuBudget } from "../../../src/credits/key_budget";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";

describe("computeKeyCuBudget (v4.6)", () => {
  it("computes cumulative bigint CU across active Google models using catalog defaults", () => {
    const res = computeKeyCuBudget(DEFAULT_MODEL_DEFINITIONS, "google");
    expect(typeof res.totalCuBudget).toBe("bigint");
    expect(res.totalCuBudget).toBeGreaterThan(0n);
    const gemma = res.entries.find((e) => e.model === "gemma-4-26b-a4b-it");
    expect(gemma).toBeDefined();
    expect(gemma?.effectiveRpdLimit).toBe(14400);
    expect(gemma?.cuBudget).toBe(BigInt(14400) * gemma!.cuBase);
  });

  it("treats custom limit 0 as disabled (0n CU budget) without affecting other models", () => {
    const baseline = computeKeyCuBudget(DEFAULT_MODEL_DEFINITIONS, "gemini");
    const disabledFlash = computeKeyCuBudget(DEFAULT_MODEL_DEFINITIONS, "gemini", {
      "gemini-3.8-flash": 0,
    });
    const flashEntry = baseline.entries.find((e) => e.model === "gemini-3.8-flash");
    expect(flashEntry).toBeDefined();
    expect(disabledFlash.totalCuBudget).toBe(baseline.totalCuBudget - flashEntry!.cuBudget);
    const updatedFlash = disabledFlash.entries.find((e) => e.model === "gemini-3.8-flash");
    expect(updatedFlash?.effectiveRpdLimit).toBe(0);
    expect(updatedFlash?.cuBudget).toBe(0n);
  });
});
