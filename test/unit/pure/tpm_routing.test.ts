/**
 * Key Collective v2 — Cloudflare-Native LLM Router
 * Unit Tests: 85% TPM Cap & Chat Modality Routing (TC-V45-04)
 */

import { describe, it, expect } from "vitest";
import { CapabilityFilter } from "../../../src/router/capability/filter";
import type { CapabilityRequirements } from "../../../src/router/capability/types";
import type { ModelDef } from "../../../src/types/models";

interface TestTpmModel extends ModelDef {
  readonly tpmLimit?: number;
  readonly modality?: string;
}

interface TpmCapabilityRequirements extends CapabilityRequirements {
  estimatedPromptTokens?: number;
  modality?: string;
}

function makeModel(
  id: string,
  overrides: Partial<TestTpmModel> = {}
): TestTpmModel {
  return {
    id,
    provider: "google",
    logicalAliases: [],
    contextWindow: 128_000,
    maxOutputTokens: 8192,
    cuBase: 10n,
    cuInPer1k: 1n,
    cuCachedPer1k: 0n,
    cuOutPer1k: 1n,
    supportsTools: true,
    supportsVision: true,
    supportsJsonSchema: true,
    isActive: true,
    ...overrides,
  };
}

describe("TC-V45-04: 85% TPM cap & chat modality filtering", () => {
  const model8k = makeModel("small-8k-tpm", {
    tpmLimit: 8_000,
    cuBase: 1n,
    cuInPer1k: 1n,
    cuOutPer1k: 1n,
  });

  const model16k = makeModel("small-16k-tpm", {
    tpmLimit: 16_000,
    cuBase: 2n,
    cuInPer1k: 1n,
    cuOutPer1k: 1n,
  });

  const model29k = makeModel("borderline-29k-tpm", {
    tpmLimit: 29_000,
    cuBase: 3n,
    cuInPer1k: 1n,
    cuOutPer1k: 1n,
  });

  const model30k = makeModel("borderline-30k-tpm", {
    tpmLimit: 30_000,
    cuBase: 4n,
    cuInPer1k: 1n,
    cuOutPer1k: 1n,
  });

  const flashLite = makeModel("gemini-2.5-flash-lite", {
    tpmLimit: 1_000_000,
    modality: "chat",
    cuBase: 5n,
    cuInPer1k: 1n,
    cuOutPer1k: 2n,
  });

  const chatModel = makeModel("chat-flagship", {
    tpmLimit: 500_000,
    modality: "chat",
    cuBase: 20n,
    cuInPer1k: 2n,
    cuOutPer1k: 4n,
  });

  const agentModel = makeModel("agent-worker", {
    modality: "agent",
    cuBase: 1n,
    cuInPer1k: 0n,
    cuOutPer1k: 0n,
  });

  const guardrailModel = makeModel("llama-guard", {
    modality: "guardrail",
    cuBase: 1n,
    cuInPer1k: 0n,
    cuOutPer1k: 0n,
  });

  const embeddingModel = makeModel("text-embedding-3", {
    modality: "embedding",
    cuBase: 1n,
    cuInPer1k: 0n,
    cuOutPer1k: 0n,
  });

  const catalog: TestTpmModel[] = [
    chatModel,
    model8k,
    model16k,
    flashLite,
    agentModel,
    guardrailModel,
    embeddingModel,
  ];

  it("allows 16K and 8K TPM models when estimatedPromptTokens = 2000", () => {
    const reqs: TpmCapabilityRequirements = {
      estimatedPromptTokens: 2000,
      modality: "auto",
    };
    const candidates = CapabilityFilter.filterCandidates(catalog, reqs);
    const ids = candidates.map((m) => m.id);
    expect(ids).toContain("small-8k-tpm");
    expect(ids).toContain("small-16k-tpm");
    expect(ids).toContain("gemini-2.5-flash-lite");
  });

  it("filters out models where tpmLimit * 0.85 < 25000 and selects Flash-Lite", () => {
    const reqs: TpmCapabilityRequirements = {
      estimatedPromptTokens: 25_000,
      modality: "auto",
    };
    const candidates = CapabilityFilter.filterCandidates(catalog, reqs);
    const ids = candidates.map((m) => m.id);
    expect(ids).not.toContain("small-8k-tpm");
    expect(ids).not.toContain("small-16k-tpm");
    expect(ids).toEqual(["gemini-2.5-flash-lite", "chat-flagship"]);

    const optimal = CapabilityFilter.selectOptimalCandidate(catalog, reqs);
    expect(optimal?.id).toBe("gemini-2.5-flash-lite");
  });

  it("enforces exact 85% floor boundary (29K -> 24650 excluded, 30K -> 25500 allowed)", () => {
    const reqs: TpmCapabilityRequirements = {
      estimatedPromptTokens: 25_000,
    };
    const candidates = CapabilityFilter.filterCandidates([model29k, model30k], reqs);
    expect(candidates.map((m) => m.id)).toEqual(["borderline-30k-tpm"]);
  });

  it("excludes non-chat modalities (agent, guardrail, embedding) in auto/default chat routing", () => {
    const autoReqs: TpmCapabilityRequirements = { modality: "auto" };
    const autoIds = CapabilityFilter.filterCandidates(catalog, autoReqs).map((m) => m.id);
    expect(autoIds).not.toContain("agent-worker");
    expect(autoIds).not.toContain("llama-guard");
    expect(autoIds).not.toContain("text-embedding-3");
    expect(autoIds).toContain("gemini-2.5-flash-lite");
    expect(autoIds).toContain("chat-flagship");

    const defaultIds = CapabilityFilter.filterCandidates(catalog, {}).map((m) => m.id);
    expect(defaultIds).not.toContain("agent-worker");
    expect(defaultIds).not.toContain("llama-guard");
    expect(defaultIds).not.toContain("text-embedding-3");
  });
});
