/**
 * Key Collective v4.5 — Admin Clusters & Key Cluster Notices (T-M5.6.1)
 */

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { handleAdminRequest } from "../../../src/worker/gateway/admin_handler";
import { handleGetKeys } from "../../../src/worker/router/dashboard/keys/get_keys";
import { ClusterRepository } from "../../../src/storage/repositories/clusters";
import { addProviderKey, createUser } from "../../helpers/world";

describe("Admin Clusters & Key Cluster Notices (T-M5.6.1 / T-M5.6.2)", () => {
  it("exposes detected clusters via GET /api/admin/clusters", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const u1 = await createUser({ github: true, eligible: true });
    const u2 = await createUser({ github: true, eligible: true });
    const k1 = await addProviderKey(u1, { provider: "google", pool: "COMMUNITY", plaintext: "AIzaCluster1" });
    const k2 = await addProviderKey(u2, { provider: "google", pool: "COMMUNITY", plaintext: "AIzaCluster2" });

    const repo = new ClusterRepository(workerEnv.DB);
    await repo.upsertCluster({
      clusterId: "cl_admin_test",
      provider: "google",
      sharedRpmCap: 15,
      updatedAt: Date.now(),
      members: [
        { keyId: k1.id, tenantId: u1.id },
        { keyId: k2.id, tenantId: u2.id },
      ],
    });

    const res = await handleAdminRequest(
      new Request("https://admin.keycollective.test/api/admin/clusters"),
      workerEnv,
      async () => new Response("Not Found", { status: 404 })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      clusters: Array<{ clusterId: string; clusterSize: number; sharedRpmCap: number; members: unknown[] }>;
    };
    const found = json.clusters.find((c) => c.clusterId === "cl_admin_test");
    expect(found).toBeDefined();
    expect(found?.clusterSize).toBe(2);
    expect(found?.sharedRpmCap).toBe(15);
    expect(found?.members).toHaveLength(2);
  });

  it("annotates clustered keys in GET /api/keys with quota_cluster_id and cluster_size", async () => {
    const workerEnv = env as unknown as WorkerEnv;
    const u1 = await createUser({ github: true, eligible: true });
    const u2 = await createUser({ github: true, eligible: true });
    const k1 = await addProviderKey(u1, { provider: "google", pool: "COMMUNITY", plaintext: "AIzaKeyNotice1" });
    const k2 = await addProviderKey(u2, { provider: "google", pool: "COMMUNITY", plaintext: "AIzaKeyNotice2" });

    const repo = new ClusterRepository(workerEnv.DB);
    await repo.upsertCluster({
      clusterId: "cl_key_notice",
      provider: "google",
      sharedRpmCap: 15,
      updatedAt: Date.now(),
      members: [
        { keyId: k1.id, tenantId: u1.id },
        { keyId: k2.id, tenantId: u2.id },
      ],
    });

    const res = await handleGetKeys(workerEnv, u1.id);
    expect(res.status).toBe(200);
    const keys = (await res.json()) as Array<{
      id: string;
      quota_cluster_id?: string | null;
      cluster_size?: number | null;
    }>;
    const item = keys.find((k) => k.id === k1.id);
    expect(item?.quota_cluster_id).toBe("cl_key_notice");
    expect(item?.cluster_size).toBe(2);
  });
});
