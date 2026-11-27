import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { EmbeddingsHandler } from "../../../src/worker/router/utility/embeddings_handler";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let capturedAuth: string | null = null;
let capturedGoogKey: string | null = null;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: "/v1beta/openai/embeddings", method: "POST" })
    .reply((opts) => {
      const h = new Headers(opts.headers as HeadersInit);
      capturedAuth = h.get("authorization");
      capturedGoogKey = h.get("x-goog-api-key");
      return {
        statusCode: 200,
        data: JSON.stringify({
          object: "list",
          data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2, 0.3] }],
          model: "gemini-embedding-001",
          usage: { prompt_tokens: 120, total_tokens: 120 },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: /^\/v1beta\/models\/.*:(embedContent|batchEmbedContents)$/, method: "POST" })
    .reply((opts) => {
      const h = new Headers(opts.headers as HeadersInit);
      capturedAuth = h.get("authorization");
      capturedGoogKey = h.get("x-goog-api-key");
      return {
        statusCode: 200,
        data: JSON.stringify({
          embedding: { values: [0.4, 0.5, 0.6] },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

beforeEach(() => {
  capturedAuth = null;
  capturedGoogKey = null;
});

describe("EmbeddingsHandler (T-M3.4.1 / T-M3.4.2, TC-V45-16)", () => {
  it("handles POST /v1/embeddings (Bearer) and settles modality='embedding' in cost_ledger", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaEmbKey1" });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1/embeddings", {
        headers: { authorization: `Bearer ${kcToken}` },
      }),
      workerEnv
    );

    const handler = new EmbeddingsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const res = await handler.handleOpenAiEmbeddings(
      new Request("https://api.test/v1/embeddings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gemini-embedding-001", input: "Key Collective v4.5" }),
      }),
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );

    expect(res.status).toBe(200);
    expect(capturedAuth).toBe("Bearer AIzaEmbKey1");
    expect(capturedGoogKey).toBeNull();
    await Promise.all(waitUntilPromises);

    const row = await workerEnv.DB!.prepare(
      "SELECT model_id, modality, prompt_tokens FROM cost_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1"
    )
      .bind(user.id)
      .first<{ model_id: string; modality: string; prompt_tokens: number }>();
    expect(row?.model_id).toBe("gemini-embedding-001");
    expect(row?.modality).toBe("embedding");
    expect(row?.prompt_tokens).toBe(120);
  });

  it("handles POST /v1beta/models/:model:embedContent with x-goog-api-key", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaEmbKey2" });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/models/gemini-embedding-2:embedContent", {
        headers: { "x-goog-api-key": kcToken },
      }),
      workerEnv
    );

    const handler = new EmbeddingsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const res = await handler.handleNativeEmbed(
      new Request("https://api.test/v1beta/models/gemini-embedding-2:embedContent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: { parts: [{ text: "Native embed" }] } }),
      }),
      "gemini-embedding-2",
      "embedContent",
      workerEnv,
      undefined,
      auth
    );

    expect(res.status).toBe(200);
    expect(capturedGoogKey).toBe("AIzaEmbKey2");
    expect(capturedAuth).toBeNull();
  });
});
