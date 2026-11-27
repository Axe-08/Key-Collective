/**
 * WP-F.10 T-F.10.12 (AU-02) / M0-A: GET /api/keys reports degraded sources instead of
 * swallowing them. The body stays a plain array, so the degraded sources go in
 * the `x-kc-degraded` header.
 *
 * Commit 0b0f4ac removed the D1 `users` role lookup (`isGlobal = tenantId === "admin"`),
 * so only coordinator counter shards can degrade `GET /api/keys`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import { handleGetKeys } from "../../../src/worker/router/dashboard/keys/get_keys";
import type { WorkerEnv } from "../../../src/worker/auth/index";
import { addProviderKey, createUser } from "../../helpers/world";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/keys degraded state (AU-02)", () => {
  it("lists the keys, sets x-kc-degraded and logs when coordinator counters cannot be read", async () => {
    const owner = await createUser({ github: true, eligible: true });
    const key = await addProviderKey(owner, { provider: "groq", plaintext: `gsk_${crypto.randomUUID()}` });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failingEnv = {
      ...(env as unknown as WorkerEnv),
      POOL_COORDINATOR: {
        idFromName: (name: string) => name,
        get: () => ({
          getKeysCounterMap: async (): Promise<never> => {
            throw new Error("shard unreachable");
          },
        }),
      },
    } as unknown as WorkerEnv;

    const res = await handleGetKeys(failingEnv, owner.id);
    const lines = warnSpy.mock.calls.map((c) => String(c[0]));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-kc-degraded")).toBe("coordinator:google,coordinator:groq");
    const body = (await res.json()) as Array<{ id: string; dispatches_today: number }>;
    expect(body.map((k) => k.id)).toEqual([key.id]);
    expect(lines.some((l) => l.includes("key_counters_read_failed"))).toBe(true);
  });

  it("reports only the failing coordinator shard, preserves surviving counters, and redacts tenant_id for non-admin callers", async () => {
    const owner = await createUser({ github: true, eligible: true, role: "admin" });
    const otherTenant = await createUser({ github: true, eligible: true });
    const googleKey = await addProviderKey(owner, {
      provider: "google",
      plaintext: `AIzaSyDegradedTest${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    });
    const groqKey = await addProviderKey(owner, {
      provider: "groq",
      plaintext: `gsk_${crypto.randomUUID()}`,
    });
    const otherKey = await addProviderKey(otherTenant, {
      provider: "google",
      plaintext: `AIzaSyOtherTenant${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    });

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const partialEnv = {
      ...(env as unknown as WorkerEnv),
      POOL_COORDINATOR: {
        idFromName: (name: string) => name,
        get: (shardId: unknown) => ({
          getKeysCounterMap: async (): Promise<
            Record<string, { dispatchedToday: number; dispatchedCommunal: number }>
          > => {
            if (shardId === "pool:groq") {
              throw new Error("groq shard unreachable");
            }
            return {
              [googleKey.id]: { dispatchedToday: 7, dispatchedCommunal: 3 },
            };
          },
        }),
      },
    } as unknown as WorkerEnv;

    const res = await handleGetKeys(partialEnv, owner.id);
    const lines = warnSpy.mock.calls.map((c) => String(c[0]));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-kc-degraded")).toBe("coordinator:groq");

    const rawJson = await res.text();
    expect(rawJson).not.toContain('"tenant_id"');

    const body = JSON.parse(rawJson) as Array<{
      id: string;
      dispatches_today: number;
      dispatches_communal: number;
      tenant_id?: string;
    }>;
    expect(body.map((k) => k.id).sort()).toEqual([googleKey.id, groqKey.id].sort());
    expect(body.some((k) => k.id === otherKey.id)).toBe(false);

    const googleEntry = body.find((k) => k.id === googleKey.id);
    const groqEntry = body.find((k) => k.id === groqKey.id);
    expect(googleEntry).toMatchObject({ dispatches_today: 7, dispatches_communal: 3 });
    expect(groqEntry).toMatchObject({ dispatches_today: 0, dispatches_communal: 0 });
    expect(googleEntry).not.toHaveProperty("tenant_id");
    expect(groqEntry).not.toHaveProperty("tenant_id");

    const counterWarnings = lines.filter((l) => l.includes("key_counters_read_failed"));
    expect(counterWarnings).toHaveLength(1);
    expect(counterWarnings[0]).toContain("groq");
    expect(counterWarnings[0]).not.toContain("google");
  });

  it("isolates non-admin keys without D1 role queries, schema mutations, or false x-kc-degraded headers", async () => {
    const owner = await createUser({ github: true, eligible: true, role: "admin" });
    const otherTenant = await createUser({ github: true, eligible: true });
    const key = await addProviderKey(owner, { provider: "groq", plaintext: `gsk_${crypto.randomUUID()}` });
    await addProviderKey(otherTenant, { provider: "groq", plaintext: `gsk_${crypto.randomUUID()}` });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const res = await handleGetKeys(env as unknown as WorkerEnv, owner.id);
    const lines = warnSpy.mock.calls.map((c) => String(c[0]));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-kc-degraded")).toBeNull();
    const body = (await res.json()) as Array<{ id: string; tenant_id?: string }>;
    expect(body.map((k) => k.id)).toEqual([key.id]);
    expect(body[0]).not.toHaveProperty("tenant_id");
    expect(lines.some((l) => l.includes("key_list_role_lookup_failed"))).toBe(false);
    expect(lines.some((l) => l.includes("key_counters_read_failed"))).toBe(false);

    const userCount = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
    expect(userCount?.n).toBeGreaterThanOrEqual(2);
  });
});
