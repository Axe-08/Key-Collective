import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { NativeGeminiHandler } from "../../../src/worker/router/native_gemini";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let capturedAuthHeader: string | null = null;
let capturedGoogKeyHeader: string | null = null;
let callCount = 0;
let scenario: "ok" | "fallback" | "stream" = "ok";

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: /^\/v1beta\/models\/.*:(generateContent|streamGenerateContent)/, method: "POST" })
    .reply((opts) => {
      callCount += 1;
      const headers = new Headers(opts.headers as HeadersInit);
      capturedAuthHeader = headers.get("authorization");
      capturedGoogKeyHeader = headers.get("x-goog-api-key");

      if (scenario === "fallback" && callCount === 1) {
        return {
          statusCode: 429,
          data: JSON.stringify({ error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }),
          responseOptions: { headers: { "content-type": "application/json" } },
        };
      }

      if (scenario === "stream") {
        const sse =
          'data: {"candidates":[{"content":{"parts":[{"text":"Streamed "}]}}]}\n\n' +
          'data: {"candidates":[{"content":{"parts":[{"text":"native!"}]}}],"usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":50,"totalTokenCount":150}}\n\n';
        return {
          statusCode: 200,
          data: sse,
          responseOptions: { headers: { "content-type": "text/event-stream" } },
        };
      }

      return {
        statusCode: 200,
        data: JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Native Gemini OK" }], role: "model" }, finishReason: "STOP" }],
          usageMetadata: {
            promptTokenCount: 200,
            candidatesTokenCount: 100,
            totalTokenCount: 300,
          },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

beforeEach(() => {
  capturedAuthHeader = null;
  capturedGoogKeyHeader = null;
  callCount = 0;
  scenario = "ok";
});

describe("Native Gemini :generateContent & :streamGenerateContent (T-M2.4.1 / T-M2.4.2)", () => {
  it("TC-V45-11: proxies :generateContent with x-goog-api-key only and settles usageMetadata CU", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, {
      provider: "google",
      pool: "PRIVATE",
      plaintext: "AIzaNativeGeminiKey111",
    });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/models/gemini-3.8-flash:generateContent", {
        method: "POST",
        headers: { "x-goog-api-key": kcToken.plaintext, "content-type": "application/json" },
      }),
      workerEnv
    );

    const handler = new NativeGeminiHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const res = await handler.handle(
      new Request("https://api.test/v1beta/models/gemini-3.8-flash:generateContent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: "Be concise." }] },
          contents: [{ role: "user", parts: [{ text: "Hello!" }] }],
        }),
      }),
      "gemini-3.8-flash",
      false,
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );

    expect(res.status).toBe(200);
    expect(capturedGoogKeyHeader).toBe("AIzaNativeGeminiKey111");
    expect(capturedAuthHeader).toBeNull();

    const body = (await res.json()) as { usageMetadata?: { totalTokenCount?: number } };
    expect(body.usageMetadata?.totalTokenCount).toBe(300);

    await Promise.all(waitUntilPromises);
    const ledger = await workerEnv.DB!.prepare(
      "SELECT model_id, prompt_tokens, completion_tokens FROM cost_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1"
    )
      .bind(user.id)
      .first<{ model_id: string; prompt_tokens: number; completion_tokens: number }>();
    expect(ledger?.model_id).toBe("gemini-3.8-flash");
    expect(ledger?.prompt_tokens).toBe(200);
    expect(ledger?.completion_tokens).toBe(100);
  });

  it("TC-V45-12: streams :streamGenerateContent SSE, falls back across Google keys on 429, and settles terminal usageMetadata", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaStreamKeyA" });
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaStreamKeyB" });

    const auth = await new AuthMiddleware().authenticate(
      new Request(`https://api.test/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse&key=${kcToken.plaintext}`),
      workerEnv
    );

    scenario = "fallback";
    const handler = new NativeGeminiHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    // Note: on fallback, first call returns 429, second call sees callCount === 2 and returns 200 JSON or SSE.
    // Let's test stream directly after proving fallback:
    const resFallback = await handler.handle(
      new Request("https://api.test/v1beta/models/gemini-3.8-flash:generateContent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Fallback test" }] }] }),
      }),
      "gemini-3.8-flash",
      false,
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );
    expect(resFallback.status).toBe(200);
    expect(callCount).toBe(2);

    scenario = "stream";
    const resStream = await handler.handle(
      new Request("https://api.test/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Stream test" }] }] }),
      }),
      "gemini-3.8-flash",
      true,
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );

    expect(resStream.status).toBe(200);
    expect(resStream.headers.get("content-type")).toContain("text/event-stream");
    const text = await resStream.text();
    expect(text).toContain("Streamed ");
    expect(text).toContain("native!");

    await Promise.all(waitUntilPromises);
    const ledger = await workerEnv.DB!.prepare(
      "SELECT prompt_tokens, completion_tokens FROM cost_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1"
    )
      .bind(user.id)
      .first<{ prompt_tokens: number; completion_tokens: number }>();
    expect(ledger?.prompt_tokens).toBe(100);
    expect(ledger?.completion_tokens).toBe(50);
  });
});
