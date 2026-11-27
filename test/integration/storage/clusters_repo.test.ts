import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { ClusterRepository } from "../../../src/storage/repositories/clusters";

describe("ClusterRepository (T-M5.2.2)", () => {
  let repo: ClusterRepository;
  const now = 1_760_000_000_000;

  beforeEach(async () => {
    const db = (env as unknown as WorkerEnv).DB!;
    await db.prepare("DELETE FROM quota_cluster_members").run();
    await db.prepare("DELETE FROM quota_clusters").run();
    repo = new ClusterRepository(db);
  });

  it("upserts clusters, lists all clusters, and returns tenant-scoped key cluster memberships", async () => {
    await repo.upsertCluster({
      clusterId: "cluster_g_1",
      provider: "google",
      sharedRpmCap: 15,
      updatedAt: now,
      members: [
        { keyId: "key_1", tenantId: "tenant_a" },
        { keyId: "key_2", tenantId: "tenant_b" },
      ],
    });

    const all = await repo.listClusters();
    expect(all).toHaveLength(1);
    expect(all[0].clusterId).toBe("cluster_g_1");
    expect(all[0].clusterSize).toBe(2);
    expect(all[0].members).toHaveLength(2);

    const tenantA = await repo.getKeyClustersForTenant("tenant_a");
    expect(tenantA.get("key_1")).toEqual({ clusterId: "cluster_g_1", clusterSize: 2 });
    expect(tenantA.has("key_2")).toBe(false);
  });
});
