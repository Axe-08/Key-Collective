import {
  applyD1Migrations,
  env,
  fetchMock,
  SELF,
  type D1Migration,
} from "cloudflare:test";
import { afterAll } from "vitest";

declare module "cloudflare:test" {
  interface ProvidedEnv {
    DB: D1Database;
    TEST_MIGRATIONS: D1Migration[];
  }
}

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

/**
 * In `singleWorker: true` + `isolatedStorage: true`, `@vitest/runner`'s
 * `onAfterTryTask` runs `workerdUnsafe.abortAllDurableObjects()` in the
 * microtask checkpoint immediately after a test returns. When `SELF.fetch`
 * fans out across multiple DO/D1 RPCs (such as 503 `no_capacity` across
 * `KeyPoolDO`, `PoolCoordinatorDO`, and `TenantQuotaDO`) without further I/O,
 * yielding one macrotask lets `workerd`'s event loop settle pending DO/RPC
 * teardown before `abortAllDurableObjects()` executes.
 */
const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
const originalSelfFetch = SELF.fetch.bind(SELF);

Object.defineProperty(SELF, "fetch", {
  configurable: true,
  writable: true,
  value: async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    try {
      return await originalSelfFetch(input, init);
    } finally {
      await new Promise<void>((resolve) => {
        nativeSetTimeout(resolve, 0);
      });
    }
  },
});

/**
 * Shared singleWorker safeguard: reset Miniflare's module-level Undici
 * `fetchMock` singleton so tests that omit `afterAll` cleanup cannot leak
 * active mock clients or `disableNetConnect()` across file boundaries.
 */
async function resetSharedFetchMock(): Promise<void> {
  fetchMock.deactivate();
  fetchMock.enableNetConnect();

  const clientsSym = Object.getOwnPropertySymbols(fetchMock).find(
    (sym) => sym.toString() === "Symbol(clients)"
  );
  const clients = clientsSym
    ? (
        fetchMock as unknown as Record<
          symbol,
          Map<string, { destroy?: () => Promise<void> }>
        >
      )[clientsSym]
    : undefined;

  if (clients) {
    for (const client of clients.values()) {
      await client.destroy?.();
    }
    clients.clear();
  }
}

afterAll(async () => {
  await resetSharedFetchMock();
});
