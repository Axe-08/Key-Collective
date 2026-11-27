/**
 * Key Collective v2 — Bidirectional Fallback Compatibility Matrix (FR-37, TC-V45-20, T-M4.2.2)
 */

import type { ModelDef } from "../../types/models";
import type { CompatibilityProfile, CompatibilityResult } from "./types";

const TPM_SAFETY_NUM = 85;
const TPM_SAFETY_DEN = 100;

export function evaluateFallbackCompatibility(
  profile: CompatibilityProfile,
  target: ModelDef
): CompatibilityResult {
  if (
    profile.strictMode &&
    profile.sourceProvider &&
    profile.sourceProvider !== target.provider
  ) {
    return {
      compatible: false,
      reason: "strict_provider_mismatch",
      detail: `Strict fallback disallows switching from ${profile.sourceProvider} to ${target.provider}.`,
    };
  }

  if (target.contextWindow > 0 && profile.estimatedTokens > target.contextWindow) {
    return {
      compatible: false,
      reason: "context_exceeded",
      detail: `Estimated ${profile.estimatedTokens} tokens exceeds ${target.id} context window (${target.contextWindow}).`,
    };
  }

  if (target.tpmLimit && target.tpmLimit > 0) {
    const safeTpm = Math.floor((target.tpmLimit * TPM_SAFETY_NUM) / TPM_SAFETY_DEN);
    if (profile.estimatedTokens > safeTpm) {
      return {
        compatible: false,
        reason: "tpm_exceeded",
        detail: `Estimated ${profile.estimatedTokens} tokens exceeds 85% TPM limit (${safeTpm}) on ${target.id}.`,
      };
    }
  }

  if ((profile.hasPdfOrVideo || profile.hasAudio) && target.provider !== "google") {
    return {
      compatible: false,
      reason: "unsupported_media",
      detail: `Model ${target.id} (${target.provider}) does not support native PDF/video/audio chat parts.`,
    };
  }

  if (profile.hasImages && !target.supportsVision) {
    return {
      compatible: false,
      reason: "vision_unsupported",
      detail: `Model ${target.id} does not support image inputs.`,
    };
  }

  if (profile.requiresTools && !target.supportsTools) {
    return {
      compatible: false,
      reason: "tools_unsupported",
      detail: `Model ${target.id} does not support tool calling.`,
    };
  }

  if (profile.requiresJsonSchema && !target.supportsJsonSchema) {
    return {
      compatible: false,
      reason: "json_schema_unsupported",
      detail: `Model ${target.id} does not support JSON schema outputs.`,
    };
  }

  return { compatible: true };
}
