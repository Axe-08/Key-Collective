import { describe, it, expect } from "vitest";
import {
  ALL_MODEL_DEFINITIONS,
  DEFAULT_MODEL_DEFINITIONS,
  MODEL_ALIAS_CHAINS,
} from "../../../src/router/registry/catalog";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { cuWeight } from "../../../src/router/registry/helpers";
import { CascadeRouter } from "../../../src/router/cascade/router";

// T-F.3.1 (RA-06): the catalog lists only models the providers offer (v4.5 Free Tier catalog).

const GOOGLE_CHAT = [
  "gemma-4-26b-a4b-it",
  "gemma-4-31b-it",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3-flash-preview",
  "gemini-robotics-er-2-preview",
  "gemini-4-hydrogen",
];
const GOOGLE_OTHER = [
  "antigravity-preview-latest",
  "antigravity-preview-09-2026",
  "gemini-embedding-001",
  "gemini-embedding-2",
  "gemini-decision-1",
  "gemini-3.5-transcribe",
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-3.8-live",
  "gemini-3.8-live-extended-thinking",
  "gemini-3.1-flash-live-preview",
  "gemini-3.5-transcribe-live",
  "gemini-3.5-live-translate-preview",
  "gemini-2.5-flash-native-audio-latest",
];
const GOOGLE = [...GOOGLE_CHAT, ...GOOGLE_OTHER];
const GROQ = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "allam-2-7b",
  "meta-llama/llama-guard-4-12b",
  "meta-llama/llama-prompt-guard-2-22m",
  "meta-llama/llama-prompt-guard-2-86m",
  "whisper-large-v3-turbo",
  "whisper-large-v3",
  "canopylabs/orpheus-v1-english",
  "canopylabs/orpheus-arabic-saudi",
];
const REMOVED = [
  "gemini-2.0-flash",
  "gemini-1.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
  "gemini-3.1-pro-preview",
  "qwen/qwen3.6-27b",
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
];

function byId(id: string) {
  const m = ALL_MODEL_DEFINITIONS.find((x) => x.id === id);
  if (!m) throw new Error(`missing ${id}`);
  return m;
}

function candidatesFor(alias: string): string[] {
  const router = new CascadeRouter({ registry: new ModelRegistry(ALL_MODEL_DEFINITIONS) });
  return router.getCandidates({ modelAlias: alias, messages: [{ role: "user", content: "hi" }], stream: false }).map((m) => m.id);
}

describe("T-F.3.1 model catalog", () => {
  it("contains exactly the verified Google and Groq models", () => {
    expect(ALL_MODEL_DEFINITIONS.map((m) => m.id).sort()).toEqual([...GOOGLE, ...GROQ].sort());
    expect(DEFAULT_MODEL_DEFINITIONS.map((m) => m.id).sort()).toEqual([...GOOGLE, ...GROQ].sort());
    for (const id of GOOGLE) expect(byId(id).provider).toBe("google");
    for (const id of GROQ) expect(byId(id).provider).toBe("groq");
  });

  it("drops retired and unavailable models", () => {
    const ids = new Set(ALL_MODEL_DEFINITIONS.map((m) => m.id));
    for (const id of REMOVED) expect(ids.has(id), id).toBe(false);
  });

  it("uses the published context windows and output limits", () => {
    for (const id of [
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3-flash-preview",
      "gemini-robotics-er-2-preview",
      "gemini-4-hydrogen",
    ]) {
      expect(byId(id).contextWindow, id).toBe(1_048_576);
      expect(byId(id).maxOutputTokens, id).toBe(65_536);
    }
    for (const id of ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]) {
      expect(byId(id).contextWindow, id).toBe(131_072);
      expect(byId(id).maxOutputTokens, id).toBe(65_536);
      expect(byId(id).supportsVision, id).toBe(false);
    }
    expect(byId("qwen/qwen3.8-27b").contextWindow).toBe(131_072);
    expect(byId("qwen/qwen3.8-27b").maxOutputTokens).toBe(16_384);
  });

  it("marks gemini-3.1-flash-lite for shutdown on 2027-05-07 and nothing else", () => {
    expect(byId("gemini-3.1-flash-lite").sunsetAt).toBe("2027-05-07T00:00:00.000Z");
    for (const m of ALL_MODEL_DEFINITIONS.filter((x) => x.id !== "gemini-3.1-flash-lite")) {
      expect(m.sunsetAt ?? null, m.id).toBeNull();
    }
  });

  it("uses the v4.5 FR-27 scarcity CU weight classes", () => {
    expect(cuWeight(byId("gemma-4-26b-a4b-it"))).toBe(4n); // 2/1/0/1
    expect(cuWeight(byId("gemma-4-31b-it"))).toBe(6n); // 3/1/0/2
    expect(cuWeight(byId("gemini-3.5-flash-lite"))).toBe(11n); // 8/1/0/2
    expect(cuWeight(byId("gemini-3.1-flash-lite"))).toBe(11n);
    expect(cuWeight(byId("gemini-3.8-flash"))).toBe(33n); // 25/2/0/6
    expect(cuWeight(byId("gemini-4-hydrogen"))).toBe(56n); // 40/4/1/12
    expect(cuWeight(byId("openai/gpt-oss-20b"))).toBe(6n); // 4/1/0/1
    expect(cuWeight(byId("openai/gpt-oss-120b"))).toBe(12n); // 6/2/0/4
  });

  it("defines the alias chains from the v4.5 plan", () => {
    expect(MODEL_ALIAS_CHAINS).toEqual({
      "coder-high": ["gemini-4-hydrogen", "gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"],
      "smart-fast": ["gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"],
      fast: ["gemini-3.5-flash-lite", "gemma-4-26b-a4b-it", "openai/gpt-oss-20b"],
      "open-groq": ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    });
  });

  it.each(Object.entries({
    "coder-high": ["gemini-4-hydrogen", "gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"],
    "smart-fast": ["gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"],
    fast: ["gemini-3.5-flash-lite", "gemma-4-26b-a4b-it", "openai/gpt-oss-20b"],
    "open-groq": ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
  }))("alias %s resolves to its chain in order", (alias, chain) => {
    expect(new ModelRegistry(ALL_MODEL_DEFINITIONS).resolveAlias(alias)).toBe(chain[0]);
    expect(candidatesFor(alias).slice(0, chain.length)).toEqual(chain);
  });

  it("auto orders candidates by CU ascending", () => {
    const ids = candidatesFor("auto");
    const weights = ids.map((id) => cuWeight(byId(id)));
    for (let i = 1; i < weights.length; i++) expect(weights[i - 1] <= weights[i]).toBe(true);
  });
});
