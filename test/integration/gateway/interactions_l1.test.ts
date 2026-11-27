import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env, fetchMock } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { AuthMiddleware } from "../../../src/worker/auth/middleware";
import { InteractionsHandler } from "../../../src/worker/router/interactions";
import { ModelRegistry } from "../../../src/router/registry/registry";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../src/router/registry/catalog";
import { CostLedgerRepository } from "../../../src/storage/repositories/cost_ledger";
import { addProviderKey, createApiKey, createUser } from "../../helpers/world";

let upstreamKeysSeen: string[] = [];
let getPollCount = 0;
let mode: "standard" | "antigravity" = "standard";

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: "/v1beta/interactions", method: "POST" })
    .reply((opts) => {
      const headers = new Headers(opts.headers as HeadersInit);
      upstreamKeysSeen.push(headers.get("x-goog-api-key") ?? "");
      if (mode === "antigravity") {
        return {
          statusCode: 200,
          data: JSON.stringify({
            id: "ag_int_remote_1",
            status: "in_progress",
            agent: "antigravity-preview-latest",
          }),
          responseOptions: { headers: { "content-type": "application/json" } },
        };
      }
      const body = JSON.parse(String(opts.body ?? "{}")) as { previous_interaction_id?: string };
      return {
        statusCode: 200,
        data: JSON.stringify({
          id: body.previous_interaction_id ? "int_turn_2" : "int_turn_1",
          status: "completed",
          model: "gemini-3.8-flash",
          usage: { total_input_tokens: 500, total_output_tokens: 200 },
        }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: /^\/v1beta\/interactions\/[^/]+$/, method: "GET" })
    .reply((opts) => {
      const headers = new Headers(opts.headers as HeadersInit);
      upstreamKeysSeen.push(headers.get("x-goog-api-key") ?? "");
      getPollCount += 1;
      if (mode === "antigravity") {
        if (getPollCount === 1) {
          return {
            statusCode: 200,
            data: JSON.stringify({ id: "ag_int_remote_1", status: "in_progress" }),
            responseOptions: { headers: { "content-type": "application/json" } },
          };
        }
        return {
          statusCode: 200,
          data: JSON.stringify({
            id: "ag_int_remote_1",
            status: "completed",
            usage: { total_input_tokens: 1000, total_output_tokens: 500 },
          }),
          responseOptions: { headers: { "content-type": "application/json" } },
        };
      }
      return {
        statusCode: 200,
        data: JSON.stringify({ id: "int_turn_1", status: "completed" }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();

  fetchMock
    .get("https://generativelanguage.googleapis.com")
    .intercept({ path: /^\/v1beta\/interactions\/[^/]+$/, method: "DELETE" })
    .reply((opts) => {
      const headers = new Headers(opts.headers as HeadersInit);
      upstreamKeysSeen.push(headers.get("x-goog-api-key") ?? "");
      return {
        statusCode: 200,
        data: JSON.stringify({ deleted: true }),
        responseOptions: { headers: { "content-type": "application/json" } },
      };
    })
    .persist();
});

beforeEach(() => {
  upstreamKeysSeen = [];
  getPollCount = 0;
  mode = "standard";
});

describe("Interactions API Layer 1 & Antigravity Pinning (T-M2.5.1 / T-M2.5.2)", () => {
  it("TC-V45-13 & TC-V45-14: pins previous_interaction_id, GET, and DELETE to same key and blocks cross-tenant with 404", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const owner = await createUser({ github: true, eligible: true });
    const other = await createUser({ github: true, eligible: true });
    const ownerToken = await createApiKey(owner);
    const otherToken = await createApiKey(other);
    await addProviderKey(owner, { provider: "google", pool: "PRIVATE", plaintext: "AIzaIntOwnerKey1" });
    await addProviderKey(owner, { provider: "google", pool: "PRIVATE", plaintext: "AIzaIntOwnerKey2" });

    const authOwner = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/interactions", {
        headers: { "x-goog-api-key": ownerToken },
      }),
      workerEnv
    );
    const authOther = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/interactions", {
        headers: { "x-goog-api-key": otherToken },
      }),
      workerEnv
    );

    const handler = new InteractionsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p) };

    const res1 = await handler.handleCreate(
      new Request("https://api.test/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gemini-3.8-flash", input: "Start session" }),
      }),
      workerEnv,
      ctx,
      authOwner
    );
    expect(res1.status).toBe(200);
    const firstKey = upstreamKeysSeen[0];
    expect(firstKey).toMatch(/^AIzaIntOwnerKey/);

    // Follow-up turn pins to the exact same key
    const res2 = await handler.handleCreate(
      new Request("https://api.test/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "gemini-3.8-flash",
          previous_interaction_id: "int_turn_1",
          input: "Follow up",
        }),
      }),
      workerEnv,
      ctx,
      authOwner
    );
    expect(res2.status).toBe(200);
    expect(upstreamKeysSeen[1]).toBe(firstKey);

    // Cross-tenant GET returns 404
    const resCross = await handler.handleGet("int_turn_1", workerEnv, ctx, authOther);
    expect(resCross.status).toBe(404);

    // Owner GET & DELETE route to firstKey
    const resGet = await handler.handleGet("int_turn_1", workerEnv, ctx, authOwner);
    expect(resGet.status).toBe(200);
    expect(upstreamKeysSeen[2]).toBe(firstKey);

    const resDel = await handler.handleDelete("int_turn_1", workerEnv, ctx, authOwner);
    expect(resDel.status).toBe(200);
    expect(upstreamKeysSeen[3]).toBe(firstKey);

    // Subsequent GET after DELETE returns 404
    const resAfterDel = await handler.handleGet("int_turn_1", workerEnv, ctx, authOwner);
    expect(resAfterDel.status).toBe(404);
    await Promise.all(waitUntilPromises);
  });

  it("TC-V45-15: returns 409 interaction_key_unavailable when pinned key is quarantined or removed", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const owner = await createUser({ github: true, eligible: true });
    const token = await createApiKey(owner);
    const keyRow = await addProviderKey(owner, {
      provider: "google",
      pool: "PRIVATE",
      plaintext: "AIzaWillQuarantineKey",
    });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/interactions", {
        headers: { "x-goog-api-key": token },
      }),
      workerEnv
    );
    const handler = new InteractionsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
    });

    const res1 = await handler.handleCreate(
      new Request("https://api.test/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gemini-3.8-flash", input: "Turn 1" }),
      }),
      workerEnv,
      undefined,
      auth
    );
    expect(res1.status).toBe(200);

    // Quarantine/delete key in KeyPoolDO
    const kpStub = workerEnv.KEY_POOL!.get(workerEnv.KEY_POOL!.idFromName(owner.id)) as unknown as {
      removeKey(id: string): Promise<void>;
    };
    await kpStub.removeKey(keyRow.id);

    await expect(
      handler.handleCreate(
        new Request("https://api.test/v1beta/interactions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: "gemini-3.8-flash",
            previous_interaction_id: "int_turn_1",
            input: "Turn 2",
          }),
        }),
        workerEnv,
        undefined,
        auth
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "interaction_key_unavailable" });
  });

  it("TC-V45-25: Antigravity remote background agent pins L1 and settles CU exactly once on terminal poll", async () => {
    mode = "antigravity";
    const workerEnv = env as unknown as WorkerEnv;
    const owner = await createUser({ github: true, eligible: true });
    const token = await createApiKey(owner);
    await addProviderKey(owner, {
      provider: "google",
      pool: "PRIVATE",
      plaintext: "AIzaAntigravityKey1",
    });

    const auth = await new AuthMiddleware().authenticate(
      new Request("https://api.test/v1beta/interactions", {
        headers: { "x-goog-api-key": token },
      }),
      workerEnv
    );
    const handler = new InteractionsHandler({
      modelRegistry: new ModelRegistry(DEFAULT_MODEL_DEFINITIONS),
      getCostLedgerRepo: (e) => (e.DB ? new CostLedgerRepository(e.DB) : undefined),
    });
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => waitUntilPromises.push(p) };

    // 1. Start background agent -> status: in_progress (no CU billed yet)
    const startRes = await handler.handleCreate(
      new Request("https://api.test/v1beta/interactions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agent: "antigravity-preview-latest",
          agent_config: { type: "experimental", environment: "remote" },
          background: true,
          input: "Inspect repo",
        }),
      }),
      workerEnv,
      ctx,
      auth
    );
    expect(startRes.status).toBe(200);
    await Promise.all(waitUntilPromises);

    const countBefore = await workerEnv.DB!.prepare(
      "SELECT COUNT(*) AS c FROM cost_ledger WHERE tenant_id = ?"
    )
      .bind(owner.id)
      .first<{ c: number }>();
    expect(countBefore?.c ?? 0).toBe(0);

    // 2. Poll 1 -> still in_progress (no CU billed)
    const poll1 = await handler.handleGet("ag_int_remote_1", workerEnv, ctx, auth);
    expect(poll1.status).toBe(200);
    await Promise.all(waitUntilPromises);
    const countPoll1 = await workerEnv.DB!.prepare(
      "SELECT COUNT(*) AS c FROM cost_ledger WHERE tenant_id = ?"
    )
      .bind(owner.id)
      .first<{ c: number }>();
    expect(countPoll1?.c ?? 0).toBe(0);

    // 3. Poll 2 -> completed -> settles CU ONCE
    const poll2 = await handler.handleGet("ag_int_remote_1", workerEnv, ctx, auth);
    expect(poll2.status).toBe(200);
    await Promise.all(waitUntilPromises);

    // 4. Poll 3 -> completed again -> NO duplicate CU charge
    const poll3 = await handler.handleGet("ag_int_remote_1", workerEnv, ctx, auth);
    expect(poll3.status).toBe(200);
    await Promise.all(waitUntilPromises);

    const ledgerRows = await workerEnv.DB!.prepare(
      "SELECT model_id, prompt_tokens, completion_tokens FROM cost_ledger WHERE tenant_id = ?"
    )
      .bind(owner.id)
      .all<{ model_id: string; prompt_tokens: number; completion_tokens: number }>();
    expect(ledgerRows.results).toHaveLength(1);
    expect(ledgerRows.results[0].model_id).toBe("antigravity-preview-latest");
    expect(ledgerRows.results[0].prompt_tokens).toBe(1000);
    expect(ledgerRows.results[0].completion_tokens).toBe(500);
  });
});
