import { describe, it, expect } from "vitest";
import {
  ALL_MODEL_DEFINITIONS,
  DEFAULT_MODEL_DEFINITIONS,
  MODEL_ALIAS_CHAINS,
} from "../../../src/router/registry/catalog";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { cuWeight } from "../../../src/router/registry/helpers";

function byId(id: string) {
  const m = ALL_MODEL_DEFINITIONS.find((x) => x.id === id);
  if (!m) throw new Error(`missing model in catalog: ${id}`);
  return m;
}

describe("PRD v4.5 FR-27 scarcity-weighted catalog", () => {
  it("TC-V45-05: coder-high alias chain follows scarcity-aware escalation", () => {
    expect(MODEL_ALIAS_CHAINS["coder-high"]).toEqual([
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemma-4-31b-it",
      "openai/gpt-oss-120b",
    ]);
    const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);
    expect(registry.getAliasChain("coder-high").map((m) => m.id)).toEqual([
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemma-4-31b-it",
      "openai/gpt-oss-120b",
    ]);
  });

  it("defines smart-fast, fast, and open-groq alias chains for v4.5", () => {
    expect(MODEL_ALIAS_CHAINS["smart-fast"]).toEqual([
      "gemini-3.8-flash",
      "gemma-4-31b-it",
      "openai/gpt-oss-120b",
    ]);
    expect(MODEL_ALIAS_CHAINS["fast"]).toEqual([
      "gemini-3.5-flash-lite",
      "gemma-4-26b-a4b-it",
      "openai/gpt-oss-20b",
    ]);
    expect(MODEL_ALIAS_CHAINS["open-groq"]).toEqual([
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ]);
  });

  it("orders chat CU scarcity weights: GEMMA_4_26B < GEMMA_4_31B <= GROQ_SMALL < FLASH_LITE < GROQ_LARGE < FLASH < HYDROGEN", () => {
    const gemma26 = cuWeight(byId("gemma-4-26b-a4b-it"));
    const gemma31 = cuWeight(byId("gemma-4-31b-it"));
    const groqSmall = cuWeight(byId("openai/gpt-oss-20b"));
    const flashLite = cuWeight(byId("gemini-3.5-flash-lite"));
    const groqLarge = cuWeight(byId("openai/gpt-oss-120b"));
    const flash = cuWeight(byId("gemini-3.8-flash"));
    const hydrogen = cuWeight(byId("gemini-4-hydrogen"));

    expect(gemma26).toBe(4n);
    expect(gemma31).toBe(6n);
    expect(groqSmall).toBe(6n);
    expect(flashLite).toBe(11n);
    expect(groqLarge).toBe(12n);
    expect(flash).toBe(33n);
    expect(hydrogen).toBe(56n);

    expect(gemma26 < gemma31).toBe(true);
    expect(gemma31 <= groqSmall).toBe(true);
    expect(byId("gemma-4-31b-it").cuBase! < byId("openai/gpt-oss-20b").cuBase!).toBe(true);
    expect(groqSmall < flashLite).toBe(true);
    expect(flashLite < groqLarge).toBe(true);
    expect(groqLarge < flash).toBe(true);
    expect(flash < hydrogen).toBe(true);
  });

  it("drops 0/0/0 gemini-3.1-pro-preview, gemini-3.5-flash, and gemini-3.7-flash from active routing", () => {
    const ids = new Set(ALL_MODEL_DEFINITIONS.map((m) => m.id));
    expect(ids.has("gemini-3.1-pro-preview")).toBe(false);
    expect(ids.has("gemini-3.5-flash")).toBe(false);
    expect(ids.has("gemini-3.7-flash")).toBe(false);
  });

  it("includes verified Free-Tier Google, Antigravity, and Groq models", () => {
    const requiredIds = [
      "gemma-4-26b-a4b-it",
      "gemma-4-31b-it",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3-flash-preview",
      "gemini-robotics-er-2-preview",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "antigravity-preview-latest",
      "antigravity-preview-09-2026",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
      "meta-llama/llama-guard-4-12b",
      "meta-llama/llama-prompt-guard-2-22m",
      "meta-llama/llama-prompt-guard-2-86m",
      "allam-2-7b",
    ];
    for (const id of requiredIds) {
      const m = byId(id);
      expect(m.isActive, id).toBe(true);
    }
  });
});
