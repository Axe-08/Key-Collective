import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { DecisionsHandler } from "../../../src/worker/router/utility/decisions_handler";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let capturedGoogKey: string | null = null;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: "/v1beta/decisions", method: "POST" })
    .reply((opts) => {
      const h = new Headers(opts.headers as HeadersInit);
      capturedGoogKey = h.get("x-goog-api-key");
      return {
        statusCode: 200,
        data: JSON.stringify({
          results: [{ question: "Q1?", decision: true, score: 0.99 }],
          usageMetadata: { promptTokenCount: 500 },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

beforeEach(() => {
  capturedGoogKey = null;
});

describe("DecisionsHandler (T-M3.5.1 / T-M3.5.2, TC-V45-17)", () => {
  it("rejects > 1,000 questions with 400", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/decisions", {
        headers: { "x-goog-api-key": kcToken },
      }),
      workerEnv
    );

    const handler = new DecisionsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
    });

    const tooMany = Array.from({ length: 1001 }, (_, i) => `Q${i}?`);
    const res = await handler.handle(
      new Request("https://api.test/v1beta/decisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gemini-decision-1", documents: ["doc"], questions: tooMany }),
      }),
      workerEnv,
      undefined,
      auth
    );
    expect(res.status).toBe(400);
  });

  it("proxies /v1beta/decisions with x-goog-api-key and settles token + questionCount CU", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaDecKey1" });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/decisions", {
        headers: { "x-goog-api-key": kcToken },
      }),
      workerEnv
    );

    const handler = new DecisionsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const res = await handler.handle(
      new Request("https://api.test/v1beta/decisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "gemini-decision-1",
          documents: ["doc1"],
          questions: ["Q1?", "Q2?", "Q3?"],
        }),
      }),
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );

    expect(res.status).toBe(200);
    expect(capturedGoogKey).toBe("AIzaDecKey1");
    await Promise.all(waitUntilPromises);

    const row = await workerEnv.DB!.prepare(
      "SELECT model_id, modality, question_count, cu FROM cost_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1"
    )
      .bind(user.id)
      .first<{ model_id: string; modality: string; question_count: number; cu: number }>();
    expect(row?.model_id).toBe("gemini-decision-1");
    expect(row?.modality).toBe("decision");
    expect(row?.question_count).toBe(3);
    // cuBase=1 + ceil(500*1/1000)=1 + 3*1 = 5
    expect(row?.cu).toBe(5);
  });
});
