/**
 * Regression test for GitHub Issue #10:
 * handleGoogleAuth must not swallow UNIQUE(email) collisions and issue a kc_pending
 * cookie for a non-existent users row (which caused HTTP 500 in POST /api/auth/consent).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import { defaultMainWorker } from "../../../src/worker/index";
import type { WorkerEnv } from "../../../src/worker/auth/index";
import * as verifyModule from "../../../src/auth/google/verify_id_token";
import { createUser } from "../../helpers/world";

const workerEnv = { ...env, TENANT_QUOTA: undefined } as unknown as WorkerEnv;

afterEach(() => {
  vi.restoreAllMocks();
});

function extractCookie(res: Response, name: string): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(new RegExp(`(?:^|,\\s*)${name}=([^;]+)`));
  return match ? `${name}=${match[1]}` : null;
}

describe("handleGoogleAuth email collision handling (#10)", () => {
  it("reclaims email from a stale PENDING_CONSENT row so consent succeeds with 200", async () => {
    const email = `stale-${crypto.randomUUID()}@example.com`;
    const legacy = await createUser({
      id: `usr_goog_legacy_${crypto.randomUUID()}`,
      email,
      registrationStatus: "PENDING_CONSENT",
    });
    const newUid = `uid_${crypto.randomUUID().replace(/-/g, "")}`;

    vi.spyOn(verifyModule, "verifyFirebaseIdToken").mockResolvedValue({
      uid: newUid,
      email,
    });

    const authRes = await defaultMainWorker.fetch(
      new Request("https://console.test/api/auth/google", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idToken: "mock.firebase.jwt" }),
      }),
      workerEnv
    );

    expect(authRes.status).toBe(200);
    expect(await authRes.json()).toEqual({ next: "consent" });

    const pendingCookie = extractCookie(authRes, "kc_pending");
    expect(pendingCookie).toBeTruthy();

    const consentRes = await defaultMainWorker.fetch(
      new Request("https://console.test/api/auth/consent", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: pendingCookie!,
        },
        body: JSON.stringify({ c1: true, c2: true, c3: true }),
      }),
      workerEnv
    );

    expect(consentRes.status).toBe(200);
    expect(await consentRes.json()).toEqual({ success: true, status: "ACTIVE" });

    const legacyRow = await env.DB.prepare("SELECT email FROM users WHERE id = ?")
      .bind(legacy.id)
      .first<{ email: string | null }>();
    expect(legacyRow?.email).toBeNull();

    const newRow = await env.DB.prepare("SELECT email, registration_status FROM users WHERE id = ?")
      .bind(`usr_goog_${newUid}`)
      .first<{ email: string | null; registration_status: string }>();
    expect(newRow).toEqual({ email, registration_status: "ACTIVE" });
  });

  it("returns 409 EMAIL_CONFLICT when an ACTIVE account already owns the email under another ID", async () => {
    const email = `active-${crypto.randomUUID()}@example.com`;
    await createUser({
      id: `usr_goog_active_${crypto.randomUUID()}`,
      email,
      registrationStatus: "ACTIVE",
    });
    const newUid = `uid_${crypto.randomUUID().replace(/-/g, "")}`;

    vi.spyOn(verifyModule, "verifyFirebaseIdToken").mockResolvedValue({
      uid: newUid,
      email,
    });

    const authRes = await defaultMainWorker.fetch(
      new Request("https://console.test/api/auth/google", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idToken: "mock.firebase.jwt" }),
      }),
      workerEnv
    );

    expect(authRes.status).toBe(409);
    const body = (await authRes.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("EMAIL_CONFLICT");
    expect(extractCookie(authRes, "kc_pending")).toBeNull();
  });
});
