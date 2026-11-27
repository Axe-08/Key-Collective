import { describe, it, expect, beforeAll } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { executeCascadeRouting } from "../../../src/router/cascade/fallback";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { UnsupportedFallbackCapabilityError } from "../../../src/errors/routing_errors";
import { LeaseOrchestrator } from "../../../src/router/leases/orchestrator";
import { UpstreamClient } from "../../../src/proxy/upstream";
import { addProviderKey, createUser } from "../../helpers/world";

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: "/v1beta/openai/chat/completions", method: "POST" })
    .reply(() => ({
      statusCode: 429,
      data: JSON.stringify({ error: { code: 429, message: "Rate limit" } }),
      responseOptions: { headers: { "content-type": "application/json" } },
    }))
    .persist();
});

describe("Cross-Provider Chat Fallback Compatibility Gate (T-M4.6.1 / T-M4.6.2, TC-V45-20)", () => {
  it("throws 422 unsupported_fallback_capability instead of truncating when falling back PDF/large-context to Groq", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaCompatGoogleKey1" });
    await addProviderKey(user, { provider: "groq", pool: "PRIVATE", plaintext: "gsk_CompatGroqKey1" });

    const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);
    const googleModel = registry.getModelOrThrow("gemini-3.8-flash");
    const groqModel = registry.getModelOrThrow("openai/gpt-oss-120b");
    const orchestrator = new LeaseOrchestrator();

    await expect(
      executeCascadeRouting(
        {
          model: "gemini-3.8-flash",
          modelAlias: "gemini-3.8-flash",
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "Summarize this PDF" },
                { type: "image_url", image_url: { url: "data:application/pdf;base64,JVBERi0xLjQ=" } },
              ],
            },
          ],
          estimatedPromptTokens: 200_000,
          tenantId: user.id,
          leaseContext: { tenantId: user.id, env: workerEnv },
          stream: false,
        },
        [googleModel, groqModel],
        {
          upstreamClient: new UpstreamClient(),
          useLeases: true,
          leaseProvider: orchestrator,
          maxFallbacks: 2,
          options: {},
        }
      )
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof UnsupportedFallbackCapabilityError &&
        err.statusCode === 422 &&
        err.code === "unsupported_fallback_capability"
      );
    });
  });
});
