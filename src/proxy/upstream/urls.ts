/**
 * Key Collective v2 — Upstream URL Resolution
 *
 * Conforms to:
 * - LLD 3.2: Multi-provider URL normalization and path mapping.
 */

import { DEFAULT_PROVIDER_BASE_URLS, DEFAULT_PROVIDER_ENDPOINTS } from "./types";

const NATIVE_GOOGLE_MODEL_ACTIONS = [
  ":generateContent",
  ":streamGenerateContent",
  ":embedContent",
] as const;

const NATIVE_GOOGLE_PATH_SEGMENTS = /(?:^|\/)(?:interactions|decisions)(?:\/|$|\?)/;

/**
 * Returns true when an endpoint targets Google's native Gemini REST surface
 * rather than its OpenAI-compatible `/openai` surface.
 */
export function isNativeGoogleEndpoint(endpoint?: string): boolean {
  if (!endpoint) return false;
  if (NATIVE_GOOGLE_MODEL_ACTIONS.some((action) => endpoint.includes(action))) {
    return true;
  }
  const pathOnly = endpoint.split("?")[0] ?? endpoint;
  return NATIVE_GOOGLE_PATH_SEGMENTS.test(pathOnly);
}

/**
 * Resolves the full URL for an upstream request based on provider and endpoint.
 *
 * @param provider Upstream model provider
 * @param endpoint Relative endpoint or absolute URL
 * @param model Optional model ID for URL rewriting
 * @param baseUrls Optional base URL lookup overrides
 * @returns Fully qualified destination URL string
 */
export function buildProviderUrl(
  provider: string,
  endpoint?: string,
  model?: string,
  baseUrls?: Record<string, string>
): string {
  // If endpoint is already an absolute URL, return immediately
  if (endpoint && (endpoint.startsWith("http://") || endpoint.startsWith("https://"))) {
    return endpoint;
  }

  const normProvider = provider.toLowerCase();
  const rawBase = baseUrls?.[normProvider] ?? DEFAULT_PROVIDER_BASE_URLS[normProvider];
  if (!rawBase) {
    throw new Error(`Unknown provider: ${provider}`);
  }
  let base = rawBase.replace(/\/+$/, "");

  // Resolve target endpoint
  let resolvedEndpoint =
    endpoint && endpoint.trim().length > 0
      ? endpoint
      : (DEFAULT_PROVIDER_ENDPOINTS[normProvider] ?? "/chat/completions");

  // Native Google/Gemini endpoints resolve off /v1beta (strip /openai)
  if (
    (normProvider === "google" || normProvider === "gemini") &&
    isNativeGoogleEndpoint(resolvedEndpoint)
  ) {
    base = base.replace(/\/openai\/?$/, "");
    const initialEndpoint = resolvedEndpoint;
    if (
      NATIVE_GOOGLE_MODEL_ACTIONS.some((action) => initialEndpoint.includes(action)) &&
      model &&
      !initialEndpoint.includes("/models/")
    ) {
      resolvedEndpoint = `/models/${model}${initialEndpoint}`;
    }
  }

  const cleanPath = resolvedEndpoint.replace(/^\/+/, "");
  return `${base}/${cleanPath}`;
}
