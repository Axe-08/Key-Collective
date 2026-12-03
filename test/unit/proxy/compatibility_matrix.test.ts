import { describe, it, expect } from "vitest";
import { evaluateFallbackCompatibility } from "../../../src/proxy/adapters/compatibility";
import { UnsupportedFallbackCapabilityError } from "../../../src/errors/routing_errors";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";

describe("Bidirectional Compatibility Matrix (T-M4.2.1 / T-M4.2.2, TC-V45-20)", () => {
  const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);
  const groqModel = registry.getModelOrThrow("openai/gpt-oss-120b");
  const googleModel = registry.getModelOrThrow("gemini-3.8-flash");

  it("rejects context > 131K on Groq fallback with reason context_exceeded", () => {
    const res = evaluateFallbackCompatibility(
      {
        estimatedTokens: 200_000,
        hasPdfOrVideo: false,
        hasAudio: false,
        hasImages: false,
        strictMode: false,
      },
      groqModel
    );
    expect(res.compatible).toBe(false);
    expect(res.reason).toBe("context_exceeded");
  });

  it("rejects payload exceeding 85% TPM limit on target model", () => {
    const res = evaluateFallbackCompatibility(
      {
        estimatedTokens: 10_000,
        hasPdfOrVideo: false,
        hasAudio: false,
        hasImages: false,
        strictMode: false,
      },
      { ...groqModel, tpmLimit: 8_000 }
    );
    expect(res.compatible).toBe(false);
    expect(res.reason).toBe("tpm_exceeded");
  });

  it("rejects PDF/video inputs when falling back to Groq", () => {
    const res = evaluateFallbackCompatibility(
      {
        estimatedTokens: 1_000,
        hasPdfOrVideo: true,
        hasAudio: false,
        hasImages: false,
        strictMode: false,
      },
      groqModel
    );
    expect(res.compatible).toBe(false);
    expect(res.reason).toBe("unsupported_media");
  });

  it("rejects fallback in strict mode when provider differs", () => {
    const res = evaluateFallbackCompatibility(
      {
        estimatedTokens: 500,
        hasPdfOrVideo: false,
        hasAudio: false,
        hasImages: false,
        strictMode: true,
        sourceProvider: "google",
      },
      groqModel
    );
    expect(res.compatible).toBe(false);
    expect(res.reason).toBe("strict_provider_mismatch");
  });

  it("allows compatible Google fallback", () => {
    const res = evaluateFallbackCompatibility(
      {
        estimatedTokens: 200_000,
        hasPdfOrVideo: true,
        hasAudio: false,
        hasImages: true,
        strictMode: false,
      },
      googleModel
    );
    expect(res.compatible).toBe(true);
  });

  it("constructs UnsupportedFallbackCapabilityError with status 422 and code unsupported_fallback_capability", () => {
    const err = new UnsupportedFallbackCapabilityError("Cannot fall back PDF to Groq", {
      reason: "unsupported_media",
    });
    expect(err.statusCode).toBe(422);
    expect(err.code).toBe("unsupported_fallback_capability");
  });
});
