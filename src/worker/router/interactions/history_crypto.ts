/**
 * Key Collective v4.5 — Interactions L2 Virtual Turn History Codec
 *
 * Encrypts and decrypts bounded conversation turn histories with per-tenant
 * HKDF-derived AES-256-GCM subkeys so no tenant can decrypt another's history.
 */

import { decrypt, deriveTenantKey, encrypt } from "../../../crypto/encryption";
import type { KeyInput } from "../../../crypto/encryption/types";

export const MAX_HISTORY_BYTES = 256 * 1024;

export interface EncryptedTurnHistory {
  encryptedHistoryB64: string;
  historyNonceB64: string;
  byteLength: number;
}

async function resolveTenantHistoryKey(
  masterKey: KeyInput,
  tenantId: string
): Promise<CryptoKey> {
  if (typeof masterKey === "string" || masterKey instanceof Uint8Array) {
    return deriveTenantKey(masterKey, tenantId);
  }
  return masterKey;
}

/**
 * Serializes and encrypts turn history for a tenant.
 * Returns null if the UTF-8 JSON payload exceeds MAX_HISTORY_BYTES (256 KB).
 */
export async function encryptTurnHistory(
  turns: unknown,
  tenantId: string,
  masterKey: KeyInput
): Promise<EncryptedTurnHistory | null> {
  const serialized = JSON.stringify(turns ?? []);
  const encoded = new TextEncoder().encode(serialized);
  if (encoded.byteLength > MAX_HISTORY_BYTES) {
    return null;
  }

  const tenantKey = await resolveTenantHistoryKey(masterKey, tenantId);
  const encrypted = await encrypt(encoded, tenantKey);

  return {
    encryptedHistoryB64: encrypted.ciphertextB64,
    historyNonceB64: encrypted.nonceB64,
    byteLength: encoded.byteLength,
  };
}

/**
 * Decrypts and parses a tenant's encrypted turn history.
 * Throws DecryptionError if the tenant key or ciphertext/nonce is invalid.
 */
export async function decryptTurnHistory<T = unknown>(
  encryptedHistoryB64: string,
  historyNonceB64: string,
  tenantId: string,
  masterKey: KeyInput
): Promise<T> {
  const tenantKey = await resolveTenantHistoryKey(masterKey, tenantId);
  const decoded = await decrypt(encryptedHistoryB64, tenantKey, historyNonceB64);
  return JSON.parse(decoded) as T;
}
