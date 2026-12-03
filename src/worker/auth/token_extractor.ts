/**
 * @file token_extractor.ts
 * Extraction and syntax validation of Bearer tokens from incoming HTTP requests.
 */

import { AuthenticationError } from "../../errors/auth_errors";

/**
 * Extracts and validates the Bearer token string from a Request, Headers, or raw string.
 *
 * @throws AuthenticationError if missing, malformed, or empty.
 */
export function extractBearerToken(
  input: Request | Headers | string | null | undefined
): string {
  if (input === null || input === undefined) {
    throw new AuthenticationError("Missing Authorization header", {
      reason: "missing_token",
    });
  }

  let authHeader: string | null = null;

  if (typeof input === "string") {
    authHeader = input.trim();
  } else if ("headers" in input && typeof input.headers.get === "function") {
    authHeader = input.headers.get("authorization");
  } else {
    authHeader = (input as unknown as Headers).get("authorization");
  }

  if (!authHeader || authHeader.trim().length === 0) {
    throw new AuthenticationError("Missing Authorization header", {
      reason: "missing_token",
    });
  }

  const trimmed = authHeader.trim();
  const bearerRegex = /^bearer\s*(.*)$/i;
  const match = bearerRegex.exec(trimmed);

  if (!match) {
    throw new AuthenticationError(
      "Malformed Authorization header: Bearer scheme required",
      { reason: "malformed_header" }
    );
  }

  const token = match[1] ? match[1].trim() : "";
  if (token.length === 0) {
    throw new AuthenticationError("Bearer token cannot be empty", {
      reason: "missing_token",
    });
  }

  return token;
}

export interface ExtractApiTokenOptions {
  allowV1BetaHeaders?: boolean;
}

/** Returns true if a URL string points to a /v1beta/* route. */
export function isV1BetaRequestUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).pathname.startsWith("/v1beta/");
  } catch {
    return url.startsWith("/v1beta/");
  }
}

/**
 * Redacts `?key=` query parameter values from URLs before logging or telemetry.
 */
export function sanitizeUrlForLogging(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has("key")) {
      parsed.searchParams.set("key", "REDACTED");
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/([?&]key=)[^&]*/gi, "$1REDACTED");
  }
}

/**
 * Multi-scheme API token extractor.
 * - On `/v1/*` (or `allowV1BetaHeaders: false`): strictly requires `Authorization: Bearer <token>`.
 * - On `/v1beta/*` (or `allowV1BetaHeaders: true`): accepts `Authorization: Bearer`, `x-goog-api-key`, or `?key=`.
 */
export function extractApiToken(
  input: Request | Headers | string | null | undefined,
  options?: ExtractApiTokenOptions
): string {
  if (input === null || input === undefined) {
    throw new AuthenticationError("Missing Authorization header", {
      reason: "missing_token",
    });
  }

  const reqUrl =
    typeof input === "object" && "url" in input && typeof input.url === "string"
      ? input.url
      : undefined;
  const allowV1Beta = options?.allowV1BetaHeaders ?? isV1BetaRequestUrl(reqUrl);

  if (!allowV1Beta) {
    return extractBearerToken(input);
  }

  const headers =
    typeof input === "object" && "headers" in input
      ? input.headers
      : typeof input === "object"
        ? (input as unknown as Headers)
        : null;

  const authHeader = headers?.get("authorization");
  if (authHeader && authHeader.trim().length > 0) {
    return extractBearerToken(authHeader);
  }

  const xGoogKey = headers?.get("x-goog-api-key")?.trim();
  if (xGoogKey && xGoogKey.length > 0) {
    return xGoogKey;
  }

  if (reqUrl) {
    try {
      const queryKey = new URL(reqUrl).searchParams.get("key")?.trim();
      if (queryKey && queryKey.length > 0) {
        return queryKey;
      }
    } catch {
      // Ignore malformed URLs and fall through to AuthenticationError.
    }
  }

  throw new AuthenticationError("Missing API key (Authorization, x-goog-api-key, or ?key=)", {
    reason: "missing_token",
  });
}
