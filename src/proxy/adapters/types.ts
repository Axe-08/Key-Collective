/**
 * Key Collective v2 — Canonical Adapter IR & Compatibility Types (T-M4.2.2)
 */

export type FallbackIncompatibilityReason =
  | "context_exceeded"
  | "tpm_exceeded"
  | "unsupported_media"
  | "strict_provider_mismatch"
  | "vision_unsupported"
  | "tools_unsupported"
  | "json_schema_unsupported";

export interface CompatibilityProfile {
  estimatedTokens: number;
  hasPdfOrVideo: boolean;
  hasAudio: boolean;
  hasImages: boolean;
  requiresTools?: boolean;
  requiresJsonSchema?: boolean;
  strictMode: boolean;
  sourceProvider?: string;
}

export interface CompatibilityResult {
  compatible: boolean;
  reason?: FallbackIncompatibilityReason;
  detail?: string;
}
