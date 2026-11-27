/**
 * @file worker_teardown_hygiene.test.ts
 * T-M0.2.1: Deterministic worker lifecycle and teardown hygiene check for the
 * shared `singleWorker: true` runtime (`vitest.workers.config.ts`).
 *
 * Ensures that previous test files do not leak an activated `fetchMock`,
 * disabled network access, or lingering `MockAgent` origin clients/interceptors
 * across file boundaries, and that `SELF.fetch` error responses settle
 * cleanly under `isolatedStorage: true`.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchMock, SELF } from "cloudflare:test";
import { createApiKey, createUser } from "../../helpers/world";

interface FetchMockEntrySnapshot {
  isMockActive: unknown;
  netConnect: unknown;
  clientCount: number;
  pendingCount: number;
}

function snapshotFetchMockState(): FetchMockEntrySnapshot {
  const symbols = Object.getOwnPropertySymbols(fetchMock);
  const internal = fetchMock as unknown as Record<symbol, unknown>;
  const findSym = (label: string): symbol | undefined =>
    symbols.find((sym) => sym.toString() === label);

  const activeSym = findSym("Symbol(is mock active)");
  const netSym = findSym("Symbol(net connect)");
  const clientsSym = findSym("Symbol(clients)");
  const clients = clientsSym
    ? (internal[clientsSym] as Map<string, unknown> | undefined)
    : undefined;

  return {
    isMockActive: activeSym ? internal[activeSym] : undefined,
    netConnect: netSym ? internal[netSym] : undefined,
    clientCount: clients ? clients.size : 0,
    pendingCount: fetchMock.pendingInterceptors().length,
  };
}

let entrySnapshot: FetchMockEntrySnapshot;

beforeAll(() => {
  entrySnapshot = snapshotFetchMockState();
});

afterAll(() => {
  fetchMock.deactivate();
  fetchMock.enableNetConnect();
});

describe("T-M0.2.1 singleWorker teardown hygiene", () => {
  it("enters with fetchMock deactivated, netConnect enabled, and zero leaked clients", () => {
    expect(entrySnapshot.isMockActive).toBe(false);
    expect(entrySnapshot.netConnect).toBe(true);
    expect(entrySnapshot.clientCount).toBe(0);
    expect(entrySnapshot.pendingCount).toBe(0);
  });

  it("completes SELF.fetch 503 no_capacity teardown cleanly without stalling", async () => {
    fetchMock.activate();
    fetchMock.disableNetConnect();

    const user = await createUser({ github: true, eligible: true });
    const apiKey = await createApiKey(user);

    const res = await SELF.fetch("https://api.test/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "auto",
        messages: [{ role: "user", content: "teardown hygiene ping" }],
      }),
    });
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(503);
    expect(body.error.code).toBe("no_capacity");
  });
});
