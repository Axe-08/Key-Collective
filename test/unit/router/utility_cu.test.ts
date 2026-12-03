import { describe, it, expect } from "vitest";
import { ModelRegistry, calculateCu } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";

describe("Utility Modality CU Math (T-M3.1.1 - T-M3.1.3)", () => {
  const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);

  it("registers gemini-embedding-001, gemini-embedding-2, and gemini-decision-1 with expected quotas", () => {
    const emb1 = registry.resolveModel("gemini-embedding-001");
    const emb2 = registry.resolveModel("gemini-embedding-2");
    const dec1 = registry.resolveModel("gemini-decision-1");

    expect(emb1?.modality).toBe("embedding");
    expect(emb1?.rpmLimit).toBe(100);
    expect(emb1?.tpmLimit).toBe(30_000);
    expect(emb1?.rpdLimit).toBe(1_000);

    expect(emb2?.modality).toBe("embedding");
    expect(emb2?.rpdLimit).toBe(1_000);

    expect(dec1?.modality).toBe("decision");
    expect(dec1?.rpmLimit).toBe(200);
    expect(dec1?.tpmLimit).toBe(100_000);
    expect(dec1?.rpdLimit).toBe(10_000);
    expect(dec1?.contextWindow).toBe(131_072);
  });

  it("computes EMBEDDING bigint CU (cuBase: 2n, cuInPer1k: 1n)", () => {
    const emb = registry.getModelOrThrow("gemini-embedding-001");
    expect(calculateCu(emb, { promptTokens: 0, completionTokens: 0 })).toBe(2n);
    expect(calculateCu(emb, { promptTokens: 1000, completionTokens: 0 })).toBe(3n);
    expect(calculateCu(emb, { promptTokens: 1001, completionTokens: 0 })).toBe(4n);
  });

  it("computes DECISION bigint CU including cuPerQuestion * questionCount", () => {
    const dec = registry.getModelOrThrow("gemini-decision-1");
    // cuBase=1n, cuInPer1k=1n, cuPerQuestion=1n
    expect(
      calculateCu(dec, { promptTokens: 500, completionTokens: 0, questionCount: 5 })
    ).toBe(1n + 1n + 5n);
    expect(
      calculateCu(dec, { promptTokens: 2000, completionTokens: 0, questionCount: 10 })
    ).toBe(1n + 2n + 10n);
  });
});
