import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { InteractionAffinityRepository } from "../../../src/storage/repositories/interactions";

describe("InteractionAffinityRepository (T-M2.1.3)", () => {
  let repo: InteractionAffinityRepository;
  const now = 1_760_000_000_000;

  beforeEach(async () => {
    const db = (env as unknown as WorkerEnv).DB!;
    await db.prepare("DELETE FROM interaction_affinity").run();
    repo = new InteractionAffinityRepository(db);
  });

  it("inserts and retrieves affinity scoped by tenantId, returning null cross-tenant", async () => {
    await repo.putAffinity({
      interactionId: "int_abc_1",
      virtualId: "kc_int_v1",
      tenantId: "tenant_a",
      provider: "google",
      keyId: "key_g1",
      model: "gemini-3.8-flash",
      encryptedHistoryB64: null,
      historyNonceB64: null,
      historyBytes: 0,
      createdAt: now,
      expiresAt: now + 3_600_000,
    });

    const own = await repo.getByInteractionId("int_abc_1", "tenant_a");
    expect(own).not.toBeNull();
    expect(own?.keyId).toBe("key_g1");
    expect(own?.settled).toBe(false);

    const cross = await repo.getByInteractionId("int_abc_1", "tenant_b");
    expect(cross).toBeNull();

    const byVirtual = await repo.getByVirtualId("kc_int_v1", "tenant_a");
    expect(byVirtual?.interactionId).toBe("int_abc_1");
    expect(await repo.getByVirtualId("kc_int_v1", "tenant_b")).toBeNull();
  });

  it("markSettledOnce flips settled=0->1 atomically exactly once", async () => {
    await repo.putAffinity({
      interactionId: "int_ag_1",
      tenantId: "tenant_a",
      provider: "google",
      keyId: "key_g1",
      model: "antigravity-preview-latest",
      createdAt: now,
      expiresAt: now + 3_600_000,
    });

    expect(await repo.markSettledOnce("int_ag_1", "tenant_a")).toBe(true);
    expect(await repo.markSettledOnce("int_ag_1", "tenant_a")).toBe(false);

    const row = await repo.getByInteractionId("int_ag_1", "tenant_a");
    expect(row?.settled).toBe(true);
  });

  it("deletes by interactionId (tenant-scoped) and purges expired records", async () => {
    await repo.putAffinity({
      interactionId: "int_exp",
      tenantId: "tenant_a",
      provider: "google",
      keyId: "key_g1",
      model: "gemini-3.8-flash",
      createdAt: now - 10_000,
      expiresAt: now - 1,
    });
    await repo.putAffinity({
      interactionId: "int_live",
      tenantId: "tenant_a",
      provider: "google",
      keyId: "key_g2",
      model: "gemini-3.8-flash",
      createdAt: now,
      expiresAt: now + 60_000,
    });

    const purged = await repo.purgeExpired(now);
    expect(purged).toBe(1);
    expect(await repo.getByInteractionId("int_exp", "tenant_a")).toBeNull();
    expect(await repo.getByInteractionId("int_live", "tenant_a")).not.toBeNull();

    // Cross-tenant delete is ignored
    expect(await repo.deleteByInteractionId("int_live", "tenant_b")).toBe(false);
    expect(await repo.deleteByInteractionId("int_live", "tenant_a")).toBe(true);
    expect(await repo.getByInteractionId("int_live", "tenant_a")).toBeNull();
  });
});
