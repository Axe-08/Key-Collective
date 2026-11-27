import { describe, it, expect } from "vitest";
import {
  encryptTurnHistory,
  decryptTurnHistory,
  MAX_HISTORY_BYTES,
} from "../../../src/worker/router/interactions/history_crypto";

const MASTER_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("HKDF Virtual History Codec (T-M5.3.1 / T-M5.3.2, AC-07)", () => {
  it("encrypts and decrypts turn history for the owning tenant", async () => {
    const turns = [
      { role: "user", content: "Hello" },
      { role: "model", content: "Hi there!" },
    ];
    const enc = await encryptTurnHistory(turns, "tenant_a", MASTER_KEY);
    expect(enc).not.toBeNull();
    expect(enc!.byteLength).toBeGreaterThan(0);

    const dec = await decryptTurnHistory(
      enc!.encryptedHistoryB64,
      enc!.historyNonceB64,
      "tenant_a",
      MASTER_KEY
    );
    expect(dec).toEqual(turns);
  });

  it("enforces AC-07 strict tenant HKDF subkey isolation (cross-tenant decrypt fails)", async () => {
    const enc = await encryptTurnHistory(
      [{ role: "user", content: "Secret" }],
      "tenant_a",
      MASTER_KEY
    );
    await expect(
      decryptTurnHistory(
        enc!.encryptedHistoryB64,
        enc!.historyNonceB64,
        "tenant_b",
        MASTER_KEY
      )
    ).rejects.toThrow();
  });

  it("returns null when serialized history exceeds 256 KB cap", async () => {
    const oversized = [{ role: "user", content: "x".repeat(MAX_HISTORY_BYTES + 100) }];
    const enc = await encryptTurnHistory(oversized, "tenant_a", MASTER_KEY);
    expect(enc).toBeNull();
  });
});
