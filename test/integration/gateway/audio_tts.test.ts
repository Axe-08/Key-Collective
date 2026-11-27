import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { TtsHandler } from "../../../src/worker/router/audio/tts_handler";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let groqShould429 = false;
let googleTtsCalled = false;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://api.groq.com")
    .intercept({ path: "/openai/v1/audio/speech", method: "POST" })
    .reply(() => {
      if (groqShould429) {
        return {
          statusCode: 429,
          data: JSON.stringify({ error: { message: "Rate limit" } }),
          responseOptions: { headers: { "content-type": "application/json" } },
        };
      }
      return {
        statusCode: 200,
        data: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
        responseOptions: { headers: { "content-type": "audio/wav" } },
      };
    })
    .persist();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: /^\/v1beta\/models\/.*tts.*:generateContent$/, method: "POST" })
    .reply(() => {
      googleTtsCalled = true;
      return {
        statusCode: 200,
        data: JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: "AQIDBA==" } }],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 100 },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

beforeEach(() => {
  groqShould429 = false;
  googleTtsCalled = false;
});

describe("TtsHandler POST /v1/audio/speech (T-M4.5.1 / T-M4.5.2, TC-V45-19)", () => {
  it("synthesizes speech via Groq primary, falls back to Google TTS WAV on 429, and settles modality='tts'", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, { provider: "groq", pool: "PRIVATE", plaintext: "gsk_TtsKey1" });
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaTtsKey1" });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1/audio/speech", {
        headers: { authorization: `Bearer ${kcToken}` },
      }),
      workerEnv
    );

    const handler = new TtsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const res1 = await handler.handle(
      new Request("https://api.test/v1/audio/speech", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "canopylabs/orpheus-v1-english",
          input: "Hello from Key Collective",
          voice: "alloy",
        }),
      }),
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get("content-type")).toContain("audio/");
    await Promise.all(waitUntilPromises);

    const ledger1 = await workerEnv.DB!.prepare(
      "SELECT modality FROM cost_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1"
    )
      .bind(user.id)
      .first<{ modality: string }>();
    expect(ledger1?.modality).toBe("tts");

    // Fallback to Google TTS on 429
    groqShould429 = true;
    const res2 = await handler.handle(
      new Request("https://api.test/v1/audio/speech", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "canopylabs/orpheus-v1-english",
          input: "Fallback speech",
        }),
      }),
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );
    expect(res2.status).toBe(200);
    expect(googleTtsCalled).toBe(true);
    expect(res2.headers.get("content-type")).toBe("audio/wav");
    const wavBytes = new Uint8Array(await res2.arrayBuffer());
    expect(wavBytes.byteLength).toBe(48);
    await Promise.all(waitUntilPromises);
  });
});
