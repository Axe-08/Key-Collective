/**
 * Key Collective v4.5 — Upstream Response Classifier Evals (TC-V45-06)
 *
 * Verifies:
 * - Top-level JSON array error bodies from Gemini (e.g. 503 UNAVAILABLE) unwrap cleanly
 * - 429 with google.rpc.RetryInfo.retryDelay sets cooldownUntilMs when retry-after header is absent
 */
import { describe, expect, it } from "vitest";
import { classifyUpstreamResponse } from "../../../src/proxy/upstream/classify";

describe("Upstream classification v4.5 (TC-V45-06)", () => {
  const fixedNow = 1_700_000_000_000;

  it("classifies top-level JSON array 503 UNAVAILABLE as upstream_error with shouldFallback=true", () => {
    const body = JSON.stringify([
      {
        error: {
          code: 503,
          message: "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.",
          status: "UNAVAILABLE",
        },
      },
    ]);

    const res = classifyUpstreamResponse({
      status: 503,
      body,
      nowMs: fixedNow,
    });

    expect(res.outcome).toBe("upstream_error");
    expect(res.shouldFallback).toBe(true);
  });

  it("unwraps top-level JSON array 429 QuotaFailure PerDay to rpd_exhausted", () => {
    const body = JSON.stringify([
      {
        error: {
          code: 429,
          message: "Quota exceeded",
          status: "RESOURCE_EXHAUSTED",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.QuotaFailure",
              violations: [
                {
                  quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                },
              ],
            },
          ],
        },
      },
    ]);

    const res = classifyUpstreamResponse({
      status: 429,
      body,
      nowMs: fixedNow,
    });

    expect(res.outcome).toBe("rpd_exhausted");
    expect(res.shouldFallback).toBe(true);
  });

  it("unwraps top-level JSON array 400 API_KEY_INVALID to key_invalid", () => {
    const body = JSON.stringify([
      {
        error: {
          code: 400,
          message: "API key not valid. Please pass a valid API key.",
          status: "INVALID_ARGUMENT",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              reason: "API_KEY_INVALID",
            },
          ],
        },
      },
    ]);

    const res = classifyUpstreamResponse({
      status: 400,
      body,
      nowMs: fixedNow,
    });

    expect(res.outcome).toBe("key_invalid");
    expect(res.shouldFallback).toBe(true);
  });

  it("extracts google.rpc.RetryInfo.retryDelay ('16s') on 429 when retry-after header is absent", () => {
    const body = JSON.stringify({
      error: {
        code: 429,
        message: "Resource exhausted",
        status: "RESOURCE_EXHAUSTED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay: "16s",
          },
        ],
      },
    });

    const res = classifyUpstreamResponse({
      status: 429,
      headers: {},
      body,
      nowMs: fixedNow,
    });

    expect(res.outcome).toBe("rpm_limited");
    expect(res.shouldFallback).toBe(true);
    expect(res.retryAfterSeconds).toBe(16);
    expect(res.cooldownUntilMs).toBe(fixedNow + 16_000);
  });

  it("extracts google.rpc.RetryInfo.retryDelay from top-level JSON array 429", () => {
    const body = [
      {
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.RetryInfo",
              retryDelay: "16s",
            },
          ],
        },
      },
    ];

    const res = classifyUpstreamResponse({
      status: 429,
      body,
      nowMs: fixedNow,
    });

    expect(res.outcome).toBe("rpm_limited");
    expect(res.retryAfterSeconds).toBe(16);
    expect(res.cooldownUntilMs).toBe(fixedNow + 16_000);
  });
});
