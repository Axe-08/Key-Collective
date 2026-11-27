/**
 * Key Collective v4.5 — PoolCoordinatorDO ADR-006 Co-Tripping & Cluster Billing (T-M5.4.1..3, TC-V45-23, AC-06)
 */

import { describe, expect, it, vi } from "vitest";
import { env, runInDurableObject } from "cloudflare:test";
import { PoolCoordinatorDO } from "../../src/pool/coordinator_do";
import { LeaseOrchestrator } from "../../src/router/leases/orchestrator";
import type { WorkerEnv } from "../../src/worker/auth/types";

declare module "cloudflare:test" {
  interface ProvidedEnv {
    POOL_COORDINATOR: DurableObjectNamespace;
  }
}

function getCoordinatorStub(name: string): DurableObjectStub {
  return env.POOL_COORDINATOR.get(env.POOL_COORDINATOR.idFromName(name));
}

describe("PoolCoordinatorDO ADR-006 Co-Tripping & Cluster Billing (TC-V45-23, AC-06)", () => {
  it("clusters co-tripping keys across 3 consecutive 5-min windows and enforces shared RPM cap", async () => {
    const stub = getCoordinatorStub("test-coord-co-tripping");
    await runInDurableObject(stub, async (coord: PoolCoordinatorDO) => {
      const baseNow = Date.UTC(2030, 1, 10, 12, 0, 0);
      coord.setClockForTest(baseNow);

      for (const [keyId, owner] of [
        ["k_proj_a1", "tenant_a"],
        ["k_proj_a2", "tenant_b"],
        ["k_solo_1", "tenant_c"],
        ["k_solo_2", "tenant_d"],
        ["k_solo_3", "tenant_e"],
      ] as const) {
        await coord.upsertKey({
          keyId,
          owner,
          provider: "google",
          status: "ACTIVE",
          rpmLimit: 2,
          rpdLimit: 1000,
        });
      }

      // Pause solo keys so lease() targets k_proj_a1 / k_proj_a2 after clustering
      await coord.setStatus("k_solo_1", "COOLDOWN", baseNow + 7_200_000);
      await coord.setStatus("k_solo_2", "COOLDOWN", baseNow + 7_200_000);
      await coord.setStatus("k_solo_3", "COOLDOWN", baseNow + 7_200_000);

      // Record identical 429 trip bitsets for k_proj_a1 & k_proj_a2 across 3 consecutive 5-min windows
      // (2/5 active keys = 40% < 50% outage guard)
      const buckets = [1, 4, 9, 15, 22];
      for (let winIdx = 0; winIdx < 3; winIdx++) {
        const winStart = baseNow + winIdx * 300_000;
        for (const b of buckets) {
          const ts = winStart + b * 10_000;
          coord.recordTrip429("k_proj_a1", ts);
          coord.recordTrip429("k_proj_a2", ts);
        }
      }

      coord.setClockForTest(baseNow + 3 * 300_000 + 1_000);
      await coord.alarm();

      // Now k_proj_a1 and k_proj_a2 should share a cluster of size 2 with shared_rpm_cap = 2.
      const l1 = await coord.lease({
        tenant: "tenant_borrower",
        provider: "google",
        ownOnly: false,
      });
      expect(l1).not.toBeNull();
      expect(l1?.clusterSize).toBe(2);

      const l2 = await coord.lease({
        tenant: "tenant_borrower",
        provider: "google",
        ownOnly: false,
      });
      expect(l2).not.toBeNull();
      expect(l2?.clusterSize).toBe(2);

      // 3rd request in the same minute must be blocked by the shared cluster RPM cap (2)
      // even though the second key in the cluster may still have individual minute_count < 2.
      const l3 = await coord.lease({
        tenant: "tenant_borrower",
        provider: "google",
        ownOnly: false,
      });
      expect(l3).toBeNull();
    });
  });

  it("divides lender CU credit by clusterSize while charging borrower full CU (AC-06)", async () => {
    const accrueDebt = vi.fn(async () => undefined);
    const credit = vi.fn(async () => undefined);
    const coordSettle = vi.fn(async () => ({
      settled: true,
      duplicate: false,
      ownerTenantId: "lender_1",
      borrowed: true,
    }));

    const orchestrator = new LeaseOrchestrator();
    const fakeEnv = {
      POOL_COORDINATOR: {
        idFromName: () => "coord_id",
        get: () => ({ settle: coordSettle }),
      },
      TENANT_QUOTA: {
        idFromName: (t: string) => t,
        get: (id: string) => (id === "borrower_1" ? { accrueDebt } : { credit }),
      },
    } as unknown as WorkerEnv;

    const res = await orchestrator.settle(
      {
        leaseId: "lease_cluster_1",
        keyId: "k_proj_a1",
        source: "borrowed",
        ownerTenantId: "lender_1",
        provider: "google",
        clusterSize: 2,
      },
      "ok",
      { tenantId: "borrower_1", env: fakeEnv, model: "gemini-3.8-flash" },
      100n
    );

    expect(res.settled).toBe(true);
    expect(accrueDebt).toHaveBeenCalledWith(100n, "lease_cluster_1", "borrower_1");
    expect(credit).toHaveBeenCalledWith(50n, "lease_cluster_1", "lender_1");
  });
});
