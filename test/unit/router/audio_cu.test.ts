import { describe, it, expect } from "vitest";
import { ModelRegistry, calculateCu } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";

describe("Audio STT/TTS Catalog & Bigint CU Math (T-M4.1.1 - T-M4.1.2)", () => {
  const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);

  it("registers all Google and Groq STT/TTS models with expected quotas", () => {
    const gStt = registry.resolveModel("gemini-3.5-transcribe");
    expect(gStt?.modality).toBe("stt");
    expect(gStt?.rpmLimit).toBe(3);
    expect(gStt?.rpdLimit).toBe(25);

    for (const id of [
      "gemini-3.8-flash-lite-tts",
      "gemini-3.8-flash-tts",
      "gemini-3.1-flash-tts-preview",
    ]) {
      const m = registry.resolveModel(id);
      expect(m?.modality).toBe("tts");
      expect(m?.rpmLimit).toBe(3);
      expect(m?.rpdLimit).toBe(10);
    }

    for (const id of ["whisper-large-v3-turbo", "whisper-large-v3"]) {
      const m = registry.resolveModel(id);
      expect(m?.modality).toBe("stt");
      expect(m?.rpmLimit).toBe(20);
      expect(m?.rpdLimit).toBe(2_000);
    }

    for (const id of ["canopylabs/orpheus-v1-english", "canopylabs/orpheus-arabic-saudi"]) {
      const m = registry.resolveModel(id);
      expect(m?.modality).toBe("tts");
      expect(m?.rpmLimit).toBe(10);
      expect(m?.rpdLimit).toBe(100);
    }
  });

  it("computes cuPerAudioSec and cuAudioOutPer1k using integer ceilDiv", () => {
    const groqStt = registry.getModelOrThrow("whisper-large-v3-turbo");
    // cuBase=4n, cuPerAudioSec=1n
    expect(calculateCu(groqStt, { promptTokens: 0, completionTokens: 0, audioSeconds: 12 })).toBe(16n);

    const googleTts = registry.getModelOrThrow("gemini-3.8-flash-tts");
    // cuBase=40n, cuInPer1k=2n, cuAudioOutPer1k=8n, cuPerAudioSec=4n
    expect(
      calculateCu(googleTts, {
        promptTokens: 500,
        completionTokens: 0,
        audioOutputTokens: 1001,
        audioSeconds: 5,
      })
    ).toBe(40n + 1n + 9n + 20n);
  });
});
