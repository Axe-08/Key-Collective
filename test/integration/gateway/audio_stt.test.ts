import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { SttHandler, MAX_AUDIO_UPLOAD_BYTES } from "../../../src/worker/router/audio/stt_handler";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let groqShould429 = false;
let googleCalled = false;

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://api.groq.com")
    .intercept({ path: "/openai/v1/audio/transcriptions", method: "POST" })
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
        data: JSON.stringify({ text: "Groq Whisper transcript", duration: 4.2 }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: /^\/v1beta\/models\/gemini-3\.5-transcribe:generateContent$/, method: "POST" })
    .reply(() => {
      googleCalled = true;
      return {
        statusCode: 200,
        data: JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Google fallback transcript" }] } }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 20 },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

beforeEach(() => {
  groqShould429 = false;
  googleCalled = false;
});

describe("SttHandler POST /v1/audio/transcriptions (T-M4.4.1 / T-M4.4.2)", () => {
  it("TC-V45-21: rejects Content-Length > MAX_AUDIO_UPLOAD_BYTES with 413 before buffering", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1/audio/transcriptions", {
        headers: { authorization: `Bearer ${kcToken}` },
      }),
      workerEnv
    );

    const handler = new SttHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
    });

    const req = new Request("https://api.test/v1/audio/transcriptions", {
      method: "POST",
      headers: { "content-length": String(MAX_AUDIO_UPLOAD_BYTES + 1) },
      body: "small",
    });
    const res = await handler.handle(req, workerEnv, undefined, auth);
    expect(res.status).toBe(413);
  });

  it("TC-V45-18: transcribes via Groq Whisper primary, falls back to Google gemini-3.5-transcribe on 429, and settles audioSeconds", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const kcToken = await createApiKey(user);
    await addProviderKey(user, { provider: "groq", pool: "PRIVATE", plaintext: "gsk_SttKey1" });
    await addProviderKey(user, { provider: "google", pool: "PRIVATE", plaintext: "AIzaSttKey1" });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1/audio/transcriptions", {
        headers: { authorization: `Bearer ${kcToken}` },
      }),
      workerEnv
    );

    const handler = new SttHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });

    const waitUntilPromises: Promise<unknown>[] = [];
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/mpeg" }), "clip.mp3");
    form.append("model", "whisper-large-v3-turbo");

    // 1. Groq primary succeeds
    const res1 = await handler.handle(
      new Request("https://api.test/v1/audio/transcriptions", { method: "POST", body: form }),
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as { text: string };
    expect(json1.text).toBe("Groq Whisper transcript");
    await Promise.all(waitUntilPromises);

    const ledger1 = await workerEnv.DB!.prepare(
      "SELECT modality, audio_seconds FROM cost_ledger WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1"
    )
      .bind(user.id)
      .first<{ modality: string; audio_seconds: number }>();
    expect(ledger1?.modality).toBe("stt");
    expect(ledger1?.audio_seconds).toBe(5);

    // 2. Groq 429 -> Google fallback
    groqShould429 = true;
    const form2 = new FormData();
    form2.append("file", new Blob([new Uint8Array([5, 6, 7, 8])], { type: "audio/mpeg" }), "clip2.mp3");
    form2.append("model", "whisper-large-v3-turbo");

    const res2 = await handler.handle(
      new Request("https://api.test/v1/audio/transcriptions", { method: "POST", body: form2 }),
      workerEnv,
      { waitUntil: (p) => waitUntilPromises.push(p) },
      auth
    );
    expect(res2.status).toBe(200);
    expect(googleCalled).toBe(true);
    const json2 = (await res2.json()) as { text: string };
    expect(json2.text).toBe("Google fallback transcript");
    await Promise.all(waitUntilPromises);
  });
});
