import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import type { WorkerEnv } from "../../../src/worker/auth/types";
import { LeaseOrchestrator } from "../../../src/router/leases/orchestrator";
import { PinnedKeyUnavailableError } from "../../../src/errors/routing_errors";
import { addProviderKey, createUser } from "../../helpers/world";

describe("Pinned Key Leasing (T-M2.3.1 - T-M2.3.3)", () => {
  let workerEnv: WorkerEnv;
  let orchestrator: LeaseOrchestrator;

  beforeEach(() => {
    workerEnv = env as unknown as WorkerEnv;
    orchestrator = new LeaseOrchestrator();
  });

  it("acquires and settles a pinned PRIVATE key via KeyPoolDO.leasePrivateById", async () => {
    const owner = await createUser({ github: true, eligible: true });
    const keyRow = await addProviderKey(owner, {
      provider: "google",
      pool: "PRIVATE",
      plaintext: "AIzaPinnedPrivateTestKey123",
    });

    const lease = await orchestrator.acquirePinned(keyRow.id, "google", {
      tenantId: owner.id,
      env: workerEnv,
      estimateCu: 15n,
      model: "antigravity-preview-latest",
    });

    expect(lease.keyId).toBe(keyRow.id);
    expect(lease.source).toBe("private");
    expect(lease.ownerTenantId).toBe(owner.id);

    const settled = await orchestrator.settle(
      lease,
      "ok",
      { tenantId: owner.id, env: workerEnv, model: "antigravity-preview-latest" },
      15n
    );
    expect(settled.settled).toBe(true);
  });

  it("acquires a pinned COMMUNITY key via PoolCoordinatorDO.leaseSpecific and settles borrower/lender credit", async () => {
    const lender = await createUser({ github: true, eligible: true });
    const borrower = await createUser({ github: true, eligible: true });

    const lenderKey = await addProviderKey(lender, {
      provider: "google",
      pool: "COMMUNITY",
      plaintext: "AIzaPinnedCommunityLenderKey456",
    });
    // Borrower also needs an active community key to pass eye-for-eye in enforce mode if enabled
    await addProviderKey(borrower, {
      provider: "google",
      pool: "COMMUNITY",
      plaintext: "AIzaPinnedBorrowerOwnKey789",
    });

    const coord = workerEnv.POOL_COORDINATOR!.get(
      workerEnv.POOL_COORDINATOR!.idFromName("pool:google")
    ) as unknown as {
      upsertKey(input: {
        keyId: string;
        owner: string;
        provider: string;
        status: string;
        rpmLimit: number;
        rpdLimit: number;
      }): Promise<void>;
    };
    await coord.upsertKey({
      keyId: lenderKey.id,
      owner: lender.id,
      provider: "google",
      status: "ACTIVE",
      rpmLimit: 15,
      rpdLimit: 500,
    });

    const lease = await orchestrator.acquirePinned(lenderKey.id, "google", {
      tenantId: borrower.id,
      env: workerEnv,
      estimateCu: 20n,
      model: "gemini-3.8-flash",
    });

    expect(lease.keyId).toBe(lenderKey.id);
    expect(lease.source).toBe("borrowed");
    expect(lease.ownerTenantId).toBe(lender.id);

    const settled = await orchestrator.settle(
      lease,
      "ok",
      { tenantId: borrower.id, env: workerEnv, model: "gemini-3.8-flash" },
      20n
    );
    expect(settled.settled).toBe(true);

    const borrowerStub = workerEnv.TENANT_QUOTA!.get(
      workerEnv.TENANT_QUOTA!.idFromName(borrower.id)
    ) as unknown as { standing(id?: string): Promise<{ communityDebtCu: string }> };
    const standing = await borrowerStub.standing(borrower.id);
    expect(BigInt(standing.communityDebtCu)).toBeGreaterThanOrEqual(20n);
  });

  it("throws PinnedKeyUnavailableError (409 interaction_key_unavailable) when pinned key is missing or jailed", async () => {
    const tenant = await createUser({ github: true, eligible: true });

    await expect(
      orchestrator.acquirePinned("nonexistent_pinned_key", "google", {
        tenantId: tenant.id,
        env: workerEnv,
        estimateCu: 10n,
      })
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof PinnedKeyUnavailableError &&
        err.statusCode === 409 &&
        err.code === "interaction_key_unavailable"
      );
    });
  });
});
