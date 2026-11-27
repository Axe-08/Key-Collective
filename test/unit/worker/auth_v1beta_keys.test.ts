import { describe, it, expect, vi } from "vitest";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { extractApiToken, sanitizeUrlForLogging } from "../../../src/worker/auth/token_extractor";
import type { AuthTokensRepository, AuthTokenRecord } from "../../../src/storage/repositories/auth_tokens";

function makeRecord(): AuthTokenRecord {
  return {
    id: "tok_v1beta_1",
    hashSha256: "hash_1",
    tenantId: "tenant_v1beta",
    budgetCeilingCu: 100_000n,
    spentTotalCu: 0n,
    allowedProviders: [],
    rpmLimit: 60,
    expiresAt: null,
    createdAt: new Date(1700000000000).toISOString(),
  };
}

describe("Multi-Scheme /v1beta/* Auth Extractor (T-M2.2.1 / T-M2.2.2)", () => {
  it("rejects x-goog-api-key and ?key= on /v1/* paths", () => {
    const reqHeader = new Request("https://api.test/v1/chat/completions", {
      headers: { "x-goog-api-key": "kc_live_secret_123" },
    });
    expect(() => extractApiToken(reqHeader)).toThrow(/Missing Authorization header/i);

    const reqQuery = new Request("https://api.test/v1/chat/completions?key=kc_live_secret_123");
    expect(() => extractApiToken(reqQuery)).toThrow(/Missing Authorization header/i);
  });

  it("accepts Authorization: Bearer, x-goog-api-key, and ?key= on /v1beta/* paths", async () => {
    const mockRepo = {
      findByToken: vi.fn().mockResolvedValue(makeRecord()),
    } as unknown as AuthTokensRepository;

    const middleware = new AuthMiddleware({ authRepo: mockRepo });

    const r1 = await middleware.authenticate(
      new Request("https://api.test/v1beta/models/gemini-3.8-flash:generateContent", {
        headers: { authorization: "Bearer kc_live_bearer_1" },
      })
    );
    expect(r1.tenantId).toBe("tenant_v1beta");

    const r2 = await middleware.authenticate(
      new Request("https://api.test/v1beta/models/gemini-3.8-flash:generateContent", {
        headers: { "x-goog-api-key": "kc_live_header_2" },
      })
    );
    expect(r2.tenantId).toBe("tenant_v1beta");

    const r3 = await middleware.authenticate(
      new Request("https://api.test/v1beta/interactions?key=kc_live_query_3")
    );
    expect(r3.tenantId).toBe("tenant_v1beta");
    expect(mockRepo.findByToken).toHaveBeenCalledWith("kc_live_query_3");
  });

  it("sanitizes ?key= query parameter from URLs for logging", () => {
    const raw = "https://api.test/v1beta/models/gemini-3.8-flash:generateContent?key=kc_live_secret_999&alt=sse";
    const safe = sanitizeUrlForLogging(raw);
    expect(safe).not.toContain("kc_live_secret_999");
    expect(safe).toContain("key=REDACTED");
    expect(safe).toContain("alt=sse");
  });
});
