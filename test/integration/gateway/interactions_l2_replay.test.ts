/**
 * Key Collective v4.5 — Interactions L2 Virtual ID & Encrypted Turn Replay (T-M5.5.1, TC-V45-14)
 */

import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { InteractionsHandler } from "../../../src/worker/router/interactions";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { PinnedKeyUnavailableError } from "../../../src/errors/routing_errors";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let key1Raw = "AIzaSy-l2-test-key-1";
let key2Raw = "AIzaSy-l2-test-key-2";
let upstreamBodies: Array<{ apiKey: string; body: Record<string, unknown> }> = [];

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: "/v1beta/interactions", method: "POST" })
    .reply((opts) => {
      const headers = new Headers(opts.headers as HeadersInit);
      const apiKey = headers.get("x-goog-api-key") ?? "";
      const body = JSON.parse(String(opts.body ?? "{}")) as Record<string, unknown>;
      upstreamBodies.push({ apiKey, body });

      if (apiKey === key1Raw && body.previous_interaction_id) {
        return {
          statusCode: 429,
          data: JSON.stringify({ error: { code: 429, message: "RPD exhausted" } }),
          responseOptions: { headers: { "content-type": "application/json" } },
        };
      }

      return {
        statusCode: 200,
        data: JSON.stringify({
          id: apiKey === key1Raw ? "int_up_1" : "int_up_2",
          status: "completed",
          model: "gemini-3.8-flash",
          outputs: [{ type: "text", text: apiKey === key1Raw ? "First reply" : "Replayed reply" }],
          usage: { total_input_tokens: 120, total_output_tokens: 40 },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

async function makeAuthContext(tenantId: string, workerEnv: WorkerEnv) {
  const apiKey = await createApiKey(tenantId);
  const mw = new AuthMiddleware();
  const req = new Request("https://api.example.com/v1beta/interactions", {
    headers: { "x-goog-api-key": apiKey },
  });
  return mw.authenticate(req, workerEnv);
}

describe("Interactions L2 Virtual History Replay (T-M5.5.1 / T-M5.5.2, TC-V45-14)", () => {
  beforeEach(() => {
    upstreamBodies = [];
  });

  it("replays encrypted turn history onto a fresh Google key when pinned key fails with 429", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const tenantId = await createUser({ github: true, eligible: true });
    await addProviderKey(tenantId, { provider: "google", pool: "PRIVATE", plaintext: key1Raw });
    await addProviderKey(tenantId, { provider: "google", pool: "PRIVATE", plaintext: key2Raw });

    const auth = await makeAuthContext(tenantId, workerEnv);
    const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);
    const handler = new InteractionsHandler({ modelRegistry: registry });

    // Turn 1: creates interaction + kc_int_* virtual ID
    const res1 = await handler.handleCreate(
      new Request("https://api.example.com/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "gemini-3.8-flash",
          input: "Remember the secret code is 42.",
        }),
      }),
      workerEnv,
      undefined,
      auth
    );
    expect(res1.status).toBe(200);
    const virtualId = res1.headers.get("x-kc-virtual-interaction-id");
    expect(virtualId).toMatch(/^kc_int_/);

    // Turn 2 using virtualId: key1 returns 429 -> L2 replays history onto key2
    const res2 = await handler.handleCreate(
      new Request("https://api.example.com/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "gemini-3.8-flash",
          previous_interaction_id: virtualId,
          input: "What is the secret code?",
        }),
      }),
      workerEnv,
      undefined,
      auth
    );

    expect(res2.status).toBe(200);
    expect(res2.headers.get("x-kc-l2-replayed")).toBe("true");
    const replayedCall = upstreamBodies[upstreamBodies.length - 1];
    expect(replayedCall.apiKey).toBe(key2Raw);
    expect(replayedCall.body.previous_interaction_id).toBeUndefined();
    expect(Array.isArray(replayedCall.body.input)).toBe(true);
    expect((replayedCall.body.input as unknown[]).length).toBeGreaterThanOrEqual(2);
  });

  it("never replays antigravity-preview-latest remote sessions (stays strict L1 pinned)", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const tenantId = await createUser({ github: true, eligible: true });
    const k1Id = await addProviderKey(tenantId, { provider: "google", pool: "PRIVATE", plaintext: key1Raw });
    await addProviderKey(tenantId, { provider: "google", pool: "PRIVATE", plaintext: key2Raw });

    const auth = await makeAuthContext(tenantId, workerEnv);
    const registry = new ModelRegistry(DEFAULT_MODEL_DEFINITIONS);
    const handler = new InteractionsHandler({ modelRegistry: registry });

    const res1 = await handler.handleCreate(
      new Request("https://api.example.com/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent: "antigravity-preview-latest",
          environment: "remote",
          input: "Start remote sandbox",
        }),
      }),
      workerEnv,
      undefined,
      auth
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get("x-kc-virtual-interaction-id")).toBeNull();
    const json1 = (await res1.json()) as { id: string };

    // Remove whichever key was pinned from KeyPoolDO + revoke in D1 (leaving the other key alive)
    const affinityRow = await workerEnv.DB.prepare(
      "SELECT key_id FROM interaction_affinity WHERE interaction_id = ?"
    )
      .bind(json1.id)
      .first<{ key_id: string }>();
    expect(affinityRow?.key_id).toBeTruthy();
    const kpStub = workerEnv.KEY_POOL.get(workerEnv.KEY_POOL.idFromName(tenantId.id)) as unknown as {
      removeKey: (id: string) => Promise<void>;
    };
    await kpStub.removeKey(affinityRow!.key_id);
    await workerEnv.DB.prepare("UPDATE api_keys SET status = 'REVOKED' WHERE id = ?")
      .bind(affinityRow!.key_id)
      .run();

    await expect(
      handler.handleCreate(
        new Request("https://api.example.com/v1beta/interactions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agent: "antigravity-preview-latest",
            environment: "remote",
            previous_interaction_id: json1.id,
            input: "Continue",
          }),
        }),
        workerEnv,
        undefined,
        auth
      )
    ).rejects.toBeInstanceOf(PinnedKeyUnavailableError);
  });
});
