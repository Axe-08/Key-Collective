/**
 * Key Collective v4.5 — Live API WebSocket Proxy Evals (T-M6.1.1, TC-V45-24)
 */

import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { handleLiveWebSocketUpgrade } from "../../../src/worker/router/live";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

async function makeAuthContext(tenantId: { id: string }, workerEnv: WorkerEnv) {
  const apiKey = await createApiKey(tenantId);
  const mw = new AuthMiddleware();
  const req = new Request("https://api.example.com/v1beta/live?model=gemini-3.8-live", {
    headers: { "x-goog-api-key": apiKey },
  });
  return mw.authenticate(req, workerEnv);
}

describe("Live API WebSocket Proxy (T-M6.1.1 / T-M6.1.3, TC-V45-24)", () => {
  it("returns 426 Upgrade Required when Upgrade: websocket header is missing", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    const auth = await makeAuthContext(user, workerEnv);

    const res = await handleLiveWebSocketUpgrade(
      new Request("https://api.example.com/v1beta/live?model=gemini-3.8-live", {
        method: "GET",
      }),
      workerEnv,
      undefined,
      auth,
      { modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS) }
    );

    expect(res.status).toBe(426);
    expect(res.headers.get("upgrade")).toBe("websocket");
  });

  it("bridges WebSocketPair to upstream BidiGenerateContent with hidden x-goog-api-key and settles CU on close", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const user = await createUser({ github: true, eligible: true });
    await addProviderKey(user, {
      provider: "google",
      pool: "PRIVATE",
      plaintext: "AIzaSyLiveSecretKey",
    });
    const auth = await makeAuthContext(user, workerEnv);

    let capturedUrl = "";
    let capturedHeaders: Headers | null = null;
    const upstreamPair = new WebSocketPair();
    const [upstreamClient, upstreamServer] = Object.values(upstreamPair);

    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p) };

    const res = await handleLiveWebSocketUpgrade(
      new Request("https://api.example.com/v1beta/live?model=gemini-3.8-live", {
        method: "GET",
        headers: { Upgrade: "websocket" },
      }),
      workerEnv,
      ctx,
      auth,
      {
        modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
        getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
        connectUpstream: async (url, headers) => {
          capturedUrl = url;
          capturedHeaders = new Headers(headers);
          upstreamClient.accept();
          return upstreamClient;
        },
      }
    );

    expect(res.status).toBe(101);
    expect(res.webSocket).toBeDefined();
    expect(capturedUrl).toContain("BidiGenerateContent");
    expect(capturedUrl).not.toContain("AIzaSyLiveSecretKey");
    expect(capturedHeaders?.get("x-goog-api-key")).toBe("AIzaSyLiveSecretKey");

    const clientWs = res.webSocket!;
    clientWs.accept();
    upstreamServer.accept();

    const receivedFromUpstream = new Promise<string>((resolve) => {
      clientWs.addEventListener("message", (ev) => resolve(String(ev.data)));
    });
    upstreamServer.send(
      JSON.stringify({
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 50 },
      })
    );
    expect(await receivedFromUpstream).toContain("usageMetadata");

    const closed = new Promise<void>((resolve) => {
      upstreamServer.addEventListener("close", () => resolve());
    });
    clientWs.close(1000, "done");
    await closed;
    await new Promise((r) => setTimeout(r, 20));
    await Promise.all(waitUntilPromises);

    const ledgerRows = await workerEnv.DB.prepare(
      "SELECT model_id, modality, cu FROM cost_ledger WHERE tenant_id = ?"
    )
      .bind(user.id)
      .all<{ model_id: string; modality: string; cu: number }>();
    expect(ledgerRows.results.length).toBeGreaterThanOrEqual(1);
    expect(ledgerRows.results[0].model_id).toBe("gemini-3.8-live");
    expect(ledgerRows.results[0].modality).toBe("live");
    expect(ledgerRows.results[0].cu).toBeGreaterThan(0);
  });
});
