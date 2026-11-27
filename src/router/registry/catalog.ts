/**
 * Key Collective v2 — Model Catalogue (v4.5 Scarcity-Weighted Credit Units)
 *
 * Source of truth (docs/specs/PRD_v4_5.md FR-27):
 * - Verified Free Tier models across Google AI Studio and Groq.
 * - Each ModelDef records provider free-tier baselines: rpmLimit, tpmLimit, rpdLimit,
 *   modality, and scarcity-calibrated bigint CU weights.
 * - Drops 0/0/0 gemini-3.1-pro-preview, gemini-3.5-flash, and gemini-3.7-flash
 *   from active routing.
 */

import type { ModelDef } from "../../types/models";

const SYNCED = "2026-11-27T00:00:00.000Z";

/** Gemini text models: 1,048,576 input and 65,536 output tokens. */
const GEMINI_CONTEXT = 1_048_576;
const GEMINI_MAX_OUTPUT = 65_536;
/** Kept out of the literal form so scripts/verify_catalog.mjs pairs ids and providers correctly. */
const GOOGLE_PROVIDER: ModelDef["provider"] = "google";

type CuWeights = Pick<
  ModelDef,
  | "cuBase"
  | "cuInPer1k"
  | "cuCachedPer1k"
  | "cuOutPer1k"
  | "cuPerAudioSec"
  | "cuPerQuestion"
  | "cuAudioOutPer1k"
>;

function gemini(
  id: string,
  weights: CuWeights,
  extra: Partial<
    Pick<
      ModelDef,
      | "logicalAliases"
      | "contextWindow"
      | "maxOutputTokens"
      | "rpmLimit"
      | "tpmLimit"
      | "rpdLimit"
      | "modality"
      | "supportsTools"
      | "supportsVision"
      | "supportsJsonSchema"
      | "sunsetAt"
    >
  > = {}
): ModelDef {
  return {
    id,
    provider: GOOGLE_PROVIDER,
    logicalAliases: extra.logicalAliases ?? [],
    contextWindow: extra.contextWindow ?? GEMINI_CONTEXT,
    maxOutputTokens: extra.maxOutputTokens ?? GEMINI_MAX_OUTPUT,
    rpmLimit: extra.rpmLimit,
    tpmLimit: extra.tpmLimit,
    rpdLimit: extra.rpdLimit,
    modality: extra.modality ?? "chat",
    ...weights,
    supportsTools: extra.supportsTools ?? true,
    supportsVision: extra.supportsVision ?? true,
    supportsJsonSchema: extra.supportsJsonSchema ?? true,
    deprecatedAt: null,
    sunsetAt: extra.sunsetAt ?? null,
    isActive: true,
    lastSyncedAt: SYNCED,
  };
}

// ---------------- Scarcity-Weighted CU Classes (PRD_v4_5 FR-27) ----------------
const GEMMA_4_26B: CuWeights = { cuBase: 2n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 1n };
const GEMMA_4_31B: CuWeights = { cuBase: 3n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 2n };
const GROQ_SMALL: CuWeights = { cuBase: 4n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 1n };
const FLASH_LITE: CuWeights = { cuBase: 8n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 2n };
const GROQ_LARGE: CuWeights = { cuBase: 6n, cuInPer1k: 2n, cuCachedPer1k: 0n, cuOutPer1k: 4n };
const FLASH: CuWeights = { cuBase: 25n, cuInPer1k: 2n, cuCachedPer1k: 0n, cuOutPer1k: 6n };
const HYDROGEN: CuWeights = { cuBase: 40n, cuInPer1k: 4n, cuCachedPer1k: 1n, cuOutPer1k: 12n };
const EMBEDDING: CuWeights = { cuBase: 2n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 0n };
const DECISION: CuWeights = { cuBase: 1n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 0n, cuPerQuestion: 1n };
const GROQ_STT: CuWeights = { cuBase: 4n, cuInPer1k: 0n, cuCachedPer1k: 0n, cuOutPer1k: 0n, cuPerAudioSec: 1n };
const GOOGLE_STT: CuWeights = { cuBase: 25n, cuInPer1k: 1n, cuCachedPer1k: 0n, cuOutPer1k: 2n, cuPerAudioSec: 2n };
const GROQ_TTS: CuWeights = { cuBase: 10n, cuInPer1k: 2n, cuCachedPer1k: 0n, cuOutPer1k: 0n, cuPerAudioSec: 2n };
const GOOGLE_TTS: CuWeights = { cuBase: 40n, cuInPer1k: 2n, cuCachedPer1k: 0n, cuOutPer1k: 0n, cuAudioOutPer1k: 8n, cuPerAudioSec: 4n };
const GOOGLE_LIVE: CuWeights = { cuBase: 10n, cuInPer1k: 2n, cuCachedPer1k: 0n, cuOutPer1k: 4n, cuAudioOutPer1k: 6n };
const ANTIGRAVITY: CuWeights = { cuBase: 15n, cuInPer1k: 2n, cuCachedPer1k: 0n, cuOutPer1k: 6n };

export const DEFAULT_MODEL_DEFINITIONS: readonly ModelDef[] = [
  // ---------------- Google Chat & Reasoning ----------------
  gemini("gemma-4-26b-a4b-it", GEMMA_4_26B, {
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 30,
    tpmLimit: 15_000,
    rpdLimit: 14_400,
  }),
  gemini("gemma-4-31b-it", GEMMA_4_31B, {
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 30,
    tpmLimit: 15_000,
    rpdLimit: 14_400,
  }),
  gemini("gemini-3.5-flash-lite", FLASH_LITE, {
    logicalAliases: ["fast"],
    rpmLimit: 15,
    tpmLimit: 250_000,
    rpdLimit: 500,
  }),
  // Shutdown 2027-05-07, replaced by gemini-3.5-flash-lite.
  gemini("gemini-3.1-flash-lite", FLASH_LITE, {
    rpmLimit: 15,
    tpmLimit: 250_000,
    rpdLimit: 500,
    sunsetAt: "2027-05-07T00:00:00.000Z",
  }),
  gemini("gemini-3.8-flash", FLASH, {
    logicalAliases: ["smart-fast"],
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
  }),
  gemini("gemini-3.6-flash", FLASH, {
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
  }),
  gemini("gemini-3-flash-preview", FLASH, {
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
  }),
  gemini("gemini-robotics-er-2-preview", FLASH, {
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
  }),
  gemini("gemini-4-hydrogen", HYDROGEN, {
    logicalAliases: ["coder-high"],
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
  }),

  // ---------------- Google Antigravity (L1-only, excluded from auto) ----------------
  gemini("antigravity-preview-latest", ANTIGRAVITY, {
    modality: "agent",
    rpmLimit: 60,
    tpmLimit: 100_000,
    rpdLimit: 100,
  }),
  gemini("antigravity-preview-09-2026", ANTIGRAVITY, {
    modality: "agent",
    rpmLimit: 60,
    tpmLimit: 100_000,
    rpdLimit: 100,
  }),

  // ---------------- Google Embeddings & Decisions ----------------
  gemini("gemini-embedding-001", EMBEDDING, {
    modality: "embedding",
    contextWindow: 2_048,
    maxOutputTokens: 0,
    rpmLimit: 100,
    tpmLimit: 30_000,
    rpdLimit: 1_000,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
  }),
  gemini("gemini-embedding-2", EMBEDDING, {
    modality: "embedding",
    contextWindow: 2_048,
    maxOutputTokens: 0,
    rpmLimit: 100,
    tpmLimit: 30_000,
    rpdLimit: 1_000,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
  }),
  gemini("gemini-decision-1", DECISION, {
    modality: "decision",
    contextWindow: 131_072,
    maxOutputTokens: 1_024,
    rpmLimit: 200,
    tpmLimit: 100_000,
    rpdLimit: 10_000,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: true,
  }),

  // ---------------- Google STT & TTS ----------------
  gemini("gemini-3.5-transcribe", GOOGLE_STT, {
    modality: "stt",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 3,
    tpmLimit: 100_000,
    rpdLimit: 25,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: true,
  }),
  gemini("gemini-3.8-flash-lite-tts", GOOGLE_TTS, {
    modality: "tts",
    contextWindow: 32_768,
    maxOutputTokens: 8_192,
    rpmLimit: 3,
    tpmLimit: 10_000,
    rpdLimit: 10,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
  }),
  gemini("gemini-3.8-flash-tts", GOOGLE_TTS, {
    modality: "tts",
    contextWindow: 32_768,
    maxOutputTokens: 8_192,
    rpmLimit: 3,
    tpmLimit: 10_000,
    rpdLimit: 10,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
  }),
  gemini("gemini-3.1-flash-tts-preview", GOOGLE_TTS, {
    modality: "tts",
    contextWindow: 32_768,
    maxOutputTokens: 8_192,
    rpmLimit: 3,
    tpmLimit: 10_000,
    rpdLimit: 10,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
  }),

  // ---------------- Google Live WebSocket ----------------
  gemini("gemini-3.8-live", GOOGLE_LIVE, {
    modality: "live",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 15,
    tpmLimit: 1_000_000,
  }),
  gemini("gemini-3.8-live-extended-thinking", GOOGLE_LIVE, {
    modality: "live",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 15,
    tpmLimit: 1_000_000,
  }),
  gemini("gemini-3.1-flash-live-preview", GOOGLE_LIVE, {
    modality: "live",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 15,
    tpmLimit: 1_000_000,
  }),
  gemini("gemini-3.5-transcribe-live", GOOGLE_LIVE, {
    modality: "live",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 15,
    tpmLimit: 65_000,
  }),
  gemini("gemini-3.5-live-translate-preview", GOOGLE_LIVE, {
    modality: "live",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 15,
    tpmLimit: 65_000,
  }),
  gemini("gemini-2.5-flash-native-audio-latest", GOOGLE_LIVE, {
    modality: "live",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    rpmLimit: 15,
    tpmLimit: 1_000_000,
  }),

  // ---------------- Groq Chat ----------------
  {
    id: "openai/gpt-oss-120b",
    provider: "groq",
    logicalAliases: ["open-groq"],
    contextWindow: 131_072,
    maxOutputTokens: 65_536,
    rpmLimit: 30,
    tpmLimit: 8_000,
    rpdLimit: 1_000,
    modality: "chat",
    ...GROQ_LARGE,
    supportsTools: true,
    supportsVision: false,
    supportsJsonSchema: true,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "openai/gpt-oss-20b",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 131_072,
    maxOutputTokens: 65_536,
    rpmLimit: 30,
    tpmLimit: 8_000,
    rpdLimit: 1_000,
    modality: "chat",
    ...GROQ_SMALL,
    supportsTools: true,
    supportsVision: false,
    supportsJsonSchema: true,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "qwen/qwen3.8-27b",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    rpmLimit: 30,
    tpmLimit: 8_000,
    rpdLimit: 1_000,
    modality: "chat",
    ...GROQ_LARGE,
    supportsTools: true,
    supportsVision: true,
    supportsJsonSchema: true,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "allam-2-7b",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 4_096,
    maxOutputTokens: 4_096,
    rpmLimit: 30,
    tpmLimit: 6_000,
    rpdLimit: 7_000,
    modality: "chat",
    ...GROQ_SMALL,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },

  // ---------------- Groq Guardrails ----------------
  {
    id: "meta-llama/llama-guard-4-12b",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 131_072,
    maxOutputTokens: 1_024,
    rpmLimit: 30,
    tpmLimit: 15_000,
    rpdLimit: 14_400,
    modality: "guardrail",
    ...GROQ_SMALL,
    supportsTools: false,
    supportsVision: true,
    supportsJsonSchema: false,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "meta-llama/llama-prompt-guard-2-22m",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 512,
    maxOutputTokens: 512,
    rpmLimit: 30,
    tpmLimit: 15_000,
    rpdLimit: 14_400,
    modality: "guardrail",
    ...GROQ_SMALL,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "meta-llama/llama-prompt-guard-2-86m",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 512,
    maxOutputTokens: 512,
    rpmLimit: 30,
    tpmLimit: 15_000,
    rpdLimit: 14_400,
    modality: "guardrail",
    ...GROQ_SMALL,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },

  // ---------------- Groq STT & TTS ----------------
  {
    id: "whisper-large-v3-turbo",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 0,
    maxOutputTokens: 0,
    rpmLimit: 20,
    tpmLimit: 0,
    rpdLimit: 2_000,
    modality: "stt",
    ...GROQ_STT,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: true,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "whisper-large-v3",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 0,
    maxOutputTokens: 0,
    rpmLimit: 20,
    tpmLimit: 0,
    rpdLimit: 2_000,
    modality: "stt",
    ...GROQ_STT,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: true,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "canopylabs/orpheus-v1-english",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 4_000,
    maxOutputTokens: 0,
    rpmLimit: 10,
    tpmLimit: 1_200,
    rpdLimit: 100,
    modality: "tts",
    ...GROQ_TTS,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
  {
    id: "canopylabs/orpheus-arabic-saudi",
    provider: "groq",
    logicalAliases: [],
    contextWindow: 4_000,
    maxOutputTokens: 0,
    rpmLimit: 10,
    tpmLimit: 1_200,
    rpdLimit: 100,
    modality: "tts",
    ...GROQ_TTS,
    supportsTools: false,
    supportsVision: false,
    supportsJsonSchema: false,
    deprecatedAt: null,
    sunsetAt: null,
    isActive: true,
    lastSyncedAt: SYNCED,
  },
];

/**
 * Ordered alias chains: the first routable model serves the alias, the next ones are
 * tried first on fallback. `auto` is not a chain: it is the cheapest leasable chat model by CU.
 */
export const MODEL_ALIAS_CHAINS: Readonly<Record<string, readonly string[]>> = {
  "coder-high": ["gemini-4-hydrogen", "gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"],
  "smart-fast": ["gemini-3.8-flash", "gemma-4-31b-it", "openai/gpt-oss-120b"],
  fast: ["gemini-3.5-flash-lite", "gemma-4-26b-a4b-it", "openai/gpt-oss-20b"],
  "open-groq": ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
};

/**
 * All known model definitions (same list as DEFAULT_MODEL_DEFINITIONS).
 */
export const ALL_MODEL_DEFINITIONS: readonly ModelDef[] = DEFAULT_MODEL_DEFINITIONS;
