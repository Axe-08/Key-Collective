/**
 * Key Collective v4.5 — PoolCoordinatorDO Per-(Key, Model) RPD Isolation Evals (TC-V45-03)
 */

import { describe, expect, it } from "vitest";
import { env, runInDurableObject } from "cloudflare:test";
import { PoolCoordinatorDO } from "../../src/pool/coordinator_do";

declare module "cloudflare:test" {
  interface ProvidedEnv {
    POOL_COORDINATOR: DurableObjectNamespace;
  }
}

function getCoordinatorStub(name: string): DurableObjectStub {
  return env.POOL_COORDINATOR.get(env.POOL_COORDINATOR.idFromName(name));
}

describe("PoolCoordinatorDO Per-Model RPD & Classification (TC-V45-03)", () => {
  it("isolates 429 rpd_exhausted to (key_id, model) and classifies against catalog rpdLimit instead of 1500", async () => {
    const stub = getCoordinatorStub("test-coord-per-model-rpd");
    await runInDurableObject(stub, async (coord: PoolCoordinatorDO) => {
      const baseNow = Date.UTC(2030, 0, 15, 10, 0, 0);
      coord.setClockForTest(baseNow);

      await coord.upsertKey({
        keyId: "key_google_1",
        owner: "owner_alice",
        provider: "google",
        status: "ACTIVE",
        rpmLimit: 30,
        rpdLimit: 1500,
      });
      await coord.upsertKey({
        keyId: "key_borrower_guard",
        owner: "borrower_bob",
        provider: "google",
        status: "ACTIVE",
        rpmLimit: 30,
        rpdLimit: 1500,
      });

      // Pause borrower's own key so leases select key_google_1 deterministically.
      await coord.setStatus("key_borrower_guard", "COOLDOWN", baseNow + 3_600_000);

      // Dispatch 20 requests on gemini-3.8-flash (free-tier rpdLimit = 20).
      let lastLeaseId = "";
      for (let i = 0; i < 20; i++) {
        coord.setClockForTest(baseNow + i * 61_000);
        const l = await coord.lease({
          tenant: "borrower_bob",
          ownOnly: false,
          estimateCu: 33,
          provider: "google",
          model: "gemini-3.8-flash",
        });
        expect(l).not.toBeNull();
        expect(l?.keyId).toBe("key_google_1");
        lastLeaseId = l!.leaseId;
        if (i < 19) {
          await coord.settle(lastLeaseId, "ok", 33, undefined, "gemini-3.8-flash");
        }
      }

      // 20th dispatch reports rpd_exhausted on gemini-3.8-flash.
      const exhaustedSettle = await coord.settle(
        lastLeaseId,
        "rpd_exhausted",
        0,
        baseNow + 20 * 61_000 + 3_600_000,
        "gemini-3.8-flash"
      );
      expect(exhaustedSettle.settled).toBe(true);
      expect(exhaustedSettle.classification?.result).toBe("HERO");
      expect(exhaustedSettle.classification?.drainState).toBe("OK");
      expect(exhaustedSettle.classification?.kcSeenPct).toBe(100);

      // Next lease for gemini-3.8-flash must return null (model is cooled down on key_google_1).
      coord.setClockForTest(baseNow + 21 * 61_000);
      const flashRetry = await coord.lease({
        tenant: "borrower_bob",
        ownOnly: false,
        estimateCu: 33,
        provider: "google",
        model: "gemini-3.8-flash",
      });
      expect(flashRetry).toBeNull();

      // Sibling models on the exact same key remain immediately leaseable!
      const flashLiteLease = await coord.lease({
        tenant: "borrower_bob",
        ownOnly: false,
        estimateCu: 11,
        provider: "google",
        model: "gemini-3.5-flash-lite",
      });
      expect(flashLiteLease?.keyId).toBe("key_google_1");

      const gemmaLease = await coord.lease({
        tenant: "borrower_bob",
        ownOnly: false,
        estimateCu: 6,
        provider: "google",
        model: "gemma-4-31b-it",
      });
      expect(gemmaLease?.keyId).toBe("key_google_1");
    });
  });

  it("applies short 15s per-model cooldown on 503 upstream_error without marking key status COOLDOWN", async () => {
    const stub = getCoordinatorStub("test-coord-503-model-cd");
    await runInDurableObject(stub, async (coord: PoolCoordinatorDO) => {
      const baseNow = Date.UTC(2030, 0, 15, 11, 0, 0);
      coord.setClockForTest(baseNow);

      await coord.upsertKey({
        keyId: "key_gemma_1",
        owner: "owner_alice",
        provider: "google",
        status: "ACTIVE",
        rpmLimit: 30,
        rpdLimit: 14400,
      });

      const l = await coord.lease({
        tenant: "owner_alice",
        ownOnly: true,
        estimateCu: 4,
        provider: "google",
        model: "gemma-4-26b-a4b-it",
      });
      expect(l?.keyId).toBe("key_gemma_1");

      await coord.settle(l!.leaseId, "upstream_error", 0, undefined, "gemma-4-26b-a4b-it");

      // Immediately cooled down for gemma-4-26b-a4b-it at +5s
      coord.setClockForTest(baseNow + 5_000);
      const blocked = await coord.lease({
        tenant: "owner_alice",
        ownOnly: true,
        estimateCu: 4,
        provider: "google",
        model: "gemma-4-26b-a4b-it",
      });
      expect(blocked).toBeNull();

      // Sibling model works during the 15s cooldown
      const sibling = await coord.lease({
        tenant: "owner_alice",
        ownOnly: true,
        estimateCu: 11,
        provider: "google",
        model: "gemini-3.5-flash-lite",
      });
      expect(sibling?.keyId).toBe("key_gemma_1");

      // Expires cleanly after 15s
      coord.setClockForTest(baseNow + 15_001);
      const recovered = await coord.lease({
        tenant: "owner_alice",
        ownOnly: true,
        estimateCu: 4,
        provider: "google",
        model: "gemma-4-26b-a4b-it",
      });
      expect(recovered?.keyId).toBe("key_gemma_1");
    });
  });
});
