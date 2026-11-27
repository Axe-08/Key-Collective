/**
 * Key Collective — Upstream Response Classifier (WP-4.3 T-4.3.1)
 *
 * Maps upstream HTTP responses and errors to deterministic lease settlement outcomes:
 * - 200 -> `ok` (counters, breaker success)
 * - 401, 403 (`API_KEY_INVALID`, `PERMISSION_DENIED`) -> `key_invalid` (`QUARANTINED`, notify owner)
 * - 429 with Gemini `QuotaFailure.violations[].quotaId` containing `PerDay`,
 *   or Groq `x-ratelimit-remaining-requests: 0` with reset > 1 h -> `rpd_exhausted` (`COOLDOWN`)
 * - other 429 -> `rpm_limited` (`COOLDOWN` for `retry-after`, default 60 s)
 * - 404, or 400/404 with Groq `code` `model_not_found` / `model_decommissioned` -> `model_unavailable`
 *   (WP-F.2 RA-05: a fact about the model, not the key; no key action, no breaker change, fall back
 *   to the next candidate model)
 * - 5xx, timeout -> `upstream_error` (breaker failure; open after 5 consecutive, half-open after 60 s)
 * - 400 with Gemini `ErrorInfo.reason = "API_KEY_INVALID"` (or `INVALID_ARGUMENT` + "API key not valid")
 *   -> `key_invalid` (WP-F.2 RA-04: Gemini answers an invalid or revoked key with HTTP 400)
 * - other 400 -> `request_error` (no key action; return 400 to client sanitised, do not fall back)
 */

import { parseRetryAfter } from "./headers";

export type UpstreamOutcome =
  | "ok"
  | "key_invalid"
  | "rpd_exhausted"
  | "rpm_limited"
  | "upstream_error"
  | "model_unavailable"
  | "request_error";

export interface UpstreamResponseInput {
  status?: number;
  headers?: Headers | Record<string, string | undefined> | null;
  body?: unknown;
  timedOut?: boolean;
  nowMs?: number;
}

export interface UpstreamClassification {
  outcome: UpstreamOutcome;
  retryAfterSeconds?: number;
  cooldownUntilMs?: number;
  shouldFallback: boolean;
}

const ONE_HOUR_SECONDS = 3600;
const DEFAULT_RPD_COOLDOWN_SECONDS = 24 * 3600;

function getHeader(
  headers: Headers | Record<string, string | undefined> | null | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name) ?? (headers as Headers).get(target);
  }
  const record = headers as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === target && typeof v === "string") {
      return v;
    }
  }
  return null;
}

/**
 * Parses duration strings such as Groq's `2h15m30s`, `90m`, `3600s`, plain seconds `7200`,
 * or HTTP date strings into seconds.
 */
export function parseResetDurationSeconds(
  raw: string | null | undefined,
  nowMs: number
): number | null {
  if (!raw || raw.trim().length === 0) return null;
  const trimmed = raw.trim();

  // Go-style duration string: e.g. "2h15m30.5s", "1h", "90m", "45s", "500ms"
  const durationRegex =
    /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/i;
  const match = trimmed.match(durationRegex);
  if (match && (match[1] || match[2] || match[3] || match[4])) {
    const hours = match[1] ? parseFloat(match[1]) : 0;
    const minutes = match[2] ? parseFloat(match[2]) : 0;
    const seconds = match[3] ? parseFloat(match[3]) : 0;
    const millis = match[4] ? parseFloat(match[4]) : 0;
    return Math.ceil(hours * 3600 + minutes * 60 + seconds + millis / 1000);
  }

  // Plain numeric seconds
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = parseFloat(trimmed);
    if (!Number.isNaN(num) && num >= 0) {
      return Math.ceil(num);
    }
  }

  // HTTP date
  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isNaN(parsedDateMs)) {
    return Math.max(1, Math.ceil((parsedDateMs - nowMs) / 1000));
  }

  return null;
}

function unwrapErrorRoot(body: unknown): Record<string, unknown> | null {
  let parsed: unknown = body;
  if (typeof body === "string") {
    const trimmed = body.trim();
    if (trimmed.length === 0) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Not JSON (truncated or plain text): callers fall back to text matching.
      return null;
    }
  }
  if (Array.isArray(parsed)) {
    parsed = parsed[0];
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function parseErrorBody(body: unknown): Record<string, unknown> | null {
  const root = unwrapErrorRoot(body);
  if (!root) return null;
  return root.error && typeof root.error === "object" && !Array.isArray(root.error)
    ? (root.error as Record<string, unknown>)
    : root;
}

function getErrorDetails(body: unknown): unknown[] {
  const root = unwrapErrorRoot(body);
  if (!root) return [];
  const errObj =
    root.error && typeof root.error === "object" && !Array.isArray(root.error)
      ? (root.error as Record<string, unknown>)
      : root;
  if (Array.isArray(errObj.details)) return errObj.details;
  if (Array.isArray(root.details)) return root.details;
  return [];
}

/**
 * Extracts `google.rpc.RetryInfo.retryDelay` (e.g. `"16s"`) from a Gemini error body.
 */
function extractGeminiRetryDelaySeconds(body: unknown, nowMs: number): number | null {
  for (const detail of getErrorDetails(body)) {
    if (!detail || typeof detail !== "object") continue;
    const d = detail as Record<string, unknown>;
    const typeStr = typeof d["@type"] === "string" ? d["@type"] : "";
    if (typeStr && !typeStr.includes("RetryInfo")) continue;
    if (typeof d.retryDelay === "string") {
      const parsed = parseResetDurationSeconds(d.retryDelay, nowMs);
      if (parsed !== null && parsed > 0) return parsed;
    }
  }
  return null;
}

const API_KEY_NOT_VALID = /API key not valid/i;

/**
 * Gemini invalid/revoked key (live, docs/specs/gcp_probe.md): HTTP 400, `status: INVALID_ARGUMENT`,
 * `details[].reason = "API_KEY_INVALID"` on a `google.rpc.ErrorInfo`.
 */
function isGeminiInvalidKeyBody(body: unknown): boolean {
  const errObj = parseErrorBody(body);
  if (!errObj) {
    return typeof body === "string" && (/API_KEY_INVALID/.test(body) || API_KEY_NOT_VALID.test(body));
  }
  const details = Array.isArray(errObj.details) ? errObj.details : [];
  for (const detail of details) {
    if (!detail || typeof detail !== "object") continue;
    if ((detail as Record<string, unknown>).reason === "API_KEY_INVALID") return true;
  }
  return (
    errObj.status === "INVALID_ARGUMENT" &&
    typeof errObj.message === "string" &&
    API_KEY_NOT_VALID.test(errObj.message)
  );
}

const MODEL_UNAVAILABLE_CODES = new Set(["model_not_found", "model_decommissioned"]);

/** Groq (OpenAI-style) `error.code` naming a missing or retired model. */
function isModelUnavailableBody(body: unknown): boolean {
  const errObj = parseErrorBody(body);
  if (!errObj) {
    return typeof body === "string" && /\b(model_not_found|model_decommissioned)\b/.test(body);
  }
  return typeof errObj.code === "string" && MODEL_UNAVAILABLE_CODES.has(errObj.code);
}

function hasGeminiPerDayQuotaViolation(body: unknown): boolean {
  if (!body) return false;

  const errObj = parseErrorBody(body);
  if (!errObj) {
    return (
      typeof body === "string" &&
      /QuotaFailure/i.test(body) &&
      /PerDay/i.test(body)
    );
  }

  for (const detail of getErrorDetails(body)) {
    if (!detail || typeof detail !== "object") continue;
    const d = detail as Record<string, unknown>;
    const typeStr = typeof d["@type"] === "string" ? d["@type"] : "";
    if (typeStr && !typeStr.includes("QuotaFailure")) continue;

    const violations = Array.isArray(d.violations) ? d.violations : [];
    for (const v of violations) {
      if (!v || typeof v !== "object") continue;
      const quotaId = (v as Record<string, unknown>).quotaId;
      if (typeof quotaId === "string" && /PerDay/i.test(quotaId)) {
        return true;
      }
    }
  }

  // Also check top-level violations if structured directly as QuotaFailure
  if (Array.isArray(errObj.violations)) {
    for (const v of errObj.violations) {
      if (!v || typeof v !== "object") continue;
      const quotaId = (v as Record<string, unknown>).quotaId;
      if (typeof quotaId === "string" && /PerDay/i.test(quotaId)) {
        return true;
      }
    }
  }

  return false;
}

export function classifyUpstreamResponse(
  input: UpstreamResponseInput
): UpstreamClassification {
  const nowMs = input.nowMs ?? Date.now();
  const status = input.status ?? 0;

  if (input.timedOut || status === 408 || status === 504) {
    return {
      outcome: "upstream_error",
      shouldFallback: true,
    };
  }

  if (status >= 200 && status < 300) {
    return {
      outcome: "ok",
      shouldFallback: false,
    };
  }

  if (status === 401 || status === 403) {
    return {
      outcome: "key_invalid",
      shouldFallback: true,
    };
  }

  if (status === 429) {
    // 1. Check Gemini QuotaFailure.violations[].quotaId containing PerDay
    if (hasGeminiPerDayQuotaViolation(input.body)) {
      const retryAfterRaw = getHeader(input.headers, "retry-after");
      const resetSec =
        parseResetDurationSeconds(retryAfterRaw, nowMs) ??
        extractGeminiRetryDelaySeconds(input.body, nowMs) ??
        DEFAULT_RPD_COOLDOWN_SECONDS;
      const effectiveSec = Math.max(ONE_HOUR_SECONDS + 1, resetSec);
      return {
        outcome: "rpd_exhausted",
        retryAfterSeconds: effectiveSec,
        cooldownUntilMs: nowMs + effectiveSec * 1000,
        shouldFallback: true,
      };
    }

    // 2. Check Groq x-ratelimit-remaining-requests: 0 with a reset > 1 h
    const remainingReq = getHeader(input.headers, "x-ratelimit-remaining-requests");
    if (remainingReq !== null && remainingReq.trim() === "0") {
      const resetHeader =
        getHeader(input.headers, "x-ratelimit-reset-requests") ??
        getHeader(input.headers, "x-ratelimit-reset") ??
        getHeader(input.headers, "retry-after");
      const resetSec = parseResetDurationSeconds(resetHeader, nowMs);
      if (resetSec !== null && resetSec > ONE_HOUR_SECONDS) {
        return {
          outcome: "rpd_exhausted",
          retryAfterSeconds: resetSec,
          cooldownUntilMs: nowMs + resetSec * 1000,
          shouldFallback: true,
        };
      }
    }

    // 3. Other 429 -> rpm_limited (COOLDOWN for retry-after or RetryInfo.retryDelay, default 60 s)
    const retryAfterHeader = getHeader(input.headers, "retry-after");
    const retryAfterSeconds = retryAfterHeader
      ? parseResetDurationSeconds(retryAfterHeader, nowMs) ?? parseRetryAfter(retryAfterHeader)
      : extractGeminiRetryDelaySeconds(input.body, nowMs) ?? 60;
    return {
      outcome: "rpm_limited",
      retryAfterSeconds,
      cooldownUntilMs: nowMs + retryAfterSeconds * 1000,
      shouldFallback: true,
    };
  }

  if (status === 404 || (status === 400 && isModelUnavailableBody(input.body))) {
    return {
      outcome: "model_unavailable",
      shouldFallback: true,
    };
  }

  if (status === 400 && isGeminiInvalidKeyBody(input.body)) {
    return {
      outcome: "key_invalid",
      shouldFallback: true,
    };
  }

  if (status === 400) {
    return {
      outcome: "request_error",
      shouldFallback: false,
    };
  }

  // 5xx or any other unexpected upstream failure
  return {
    outcome: "upstream_error",
    shouldFallback: true,
  };
}

export function classifyUpstreamError(
  err: unknown,
  nowMs?: number
): UpstreamClassification {
  if (!err || typeof err !== "object") {
    return {
      outcome: "upstream_error",
      shouldFallback: true,
    };
  }

  const errObj = err as Record<string, unknown>;
  const details =
    errObj.details && typeof errObj.details === "object"
      ? (errObj.details as Record<string, unknown>)
      : {};

  // Check if already classified
  if (
    details.classification &&
    typeof details.classification === "object" &&
    "outcome" in (details.classification as Record<string, unknown>)
  ) {
    return details.classification as UpstreamClassification;
  }

  const timedOut =
    errObj.name === "ProviderTimeoutError" ||
    errObj.code === "provider_timeout" ||
    Boolean(details.timedOut);

  const status =
    typeof errObj.upstreamStatusCode === "number"
      ? errObj.upstreamStatusCode
      : typeof details.upstreamStatusCode === "number"
      ? details.upstreamStatusCode
      : typeof errObj.statusCode === "number"
      ? errObj.statusCode
      : 0;

  const headers =
    (details.upstreamHeaders as Record<string, string | undefined> | Headers | undefined) ??
    (errObj.headers as Record<string, string | undefined> | Headers | undefined) ??
    null;

  const body =
    details.upstreamBody !== undefined
      ? details.upstreamBody
      : errObj.body !== undefined
      ? errObj.body
      : typeof errObj.message === "string"
      ? errObj.message
      : undefined;

  const effectiveHeaders: Record<string, string | undefined> = {};
  if (headers) {
    if (typeof (headers as Headers).entries === "function") {
      for (const [k, v] of (headers as Headers).entries()) {
        effectiveHeaders[k.toLowerCase()] = v;
      }
    } else {
      for (const [k, v] of Object.entries(headers as Record<string, string | undefined>)) {
        effectiveHeaders[k.toLowerCase()] = v;
      }
    }
  }
  if (
    typeof errObj.retryAfterSeconds === "number" &&
    effectiveHeaders["retry-after"] === undefined
  ) {
    effectiveHeaders["retry-after"] = String(errObj.retryAfterSeconds);
  }

  return classifyUpstreamResponse({
    status,
    headers: effectiveHeaders,
    body,
    timedOut,
    nowMs,
  });
}
