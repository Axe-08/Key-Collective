/**
 * Key Collective v2 — Interaction Affinity Repository
 *
 * Encapsulates tenant-scoped D1 operations for Interactions API L1 pinning,
 * L2 encrypted history replay, and atomic poll-once settlement (`settled` flag).
 */

import type {
  InteractionAffinityDbRow,
  InteractionAffinityRecord,
  PutInteractionAffinityInput,
} from "./types";

function mapRow(row: InteractionAffinityDbRow): InteractionAffinityRecord {
  return {
    interactionId: row.interaction_id,
    virtualId: row.virtual_id,
    tenantId: row.tenant_id,
    provider: row.provider,
    keyId: row.key_id,
    model: row.model,
    encryptedHistoryB64: row.encrypted_history_b64,
    historyNonceB64: row.history_nonce_b64,
    historyBytes: row.history_bytes,
    settled: row.settled === 1,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export class InteractionAffinityRepository {
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  public async putAffinity(input: PutInteractionAffinityInput): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO interaction_affinity (
          interaction_id, virtual_id, tenant_id, provider, key_id, model,
          encrypted_history_b64, history_nonce_b64, history_bytes, settled,
          created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(interaction_id) DO UPDATE SET
          virtual_id = excluded.virtual_id,
          key_id = excluded.key_id,
          model = excluded.model,
          encrypted_history_b64 = excluded.encrypted_history_b64,
          history_nonce_b64 = excluded.history_nonce_b64,
          history_bytes = excluded.history_bytes,
          expires_at = excluded.expires_at`
      )
      .bind(
        input.interactionId,
        input.virtualId ?? null,
        input.tenantId,
        input.provider ?? "google",
        input.keyId,
        input.model,
        input.encryptedHistoryB64 ?? null,
        input.historyNonceB64 ?? null,
        input.historyBytes ?? 0,
        input.settled ? 1 : 0,
        input.createdAt,
        input.expiresAt
      )
      .run();
  }

  public async getByInteractionId(
    interactionId: string,
    tenantId: string
  ): Promise<InteractionAffinityRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT interaction_id, virtual_id, tenant_id, provider, key_id, model,
                encrypted_history_b64, history_nonce_b64, history_bytes, settled,
                created_at, expires_at
         FROM interaction_affinity
         WHERE interaction_id = ? AND tenant_id = ?
         LIMIT 1`
      )
      .bind(interactionId, tenantId)
      .first<InteractionAffinityDbRow>();
    return row ? mapRow(row) : null;
  }

  public async getByVirtualId(
    virtualId: string,
    tenantId: string
  ): Promise<InteractionAffinityRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT interaction_id, virtual_id, tenant_id, provider, key_id, model,
                encrypted_history_b64, history_nonce_b64, history_bytes, settled,
                created_at, expires_at
         FROM interaction_affinity
         WHERE virtual_id = ? AND tenant_id = ?
         LIMIT 1`
      )
      .bind(virtualId, tenantId)
      .first<InteractionAffinityDbRow>();
    return row ? mapRow(row) : null;
  }

  /**
   * Atomically flips `settled` from 0 to 1 for a tenant's interaction.
   * Returns `true` only on the first terminal settlement, preventing duplicate CU charges on polls.
   */
  public async markSettledOnce(interactionId: string, tenantId: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE interaction_affinity
         SET settled = 1
         WHERE interaction_id = ? AND tenant_id = ? AND settled = 0`
      )
      .bind(interactionId, tenantId)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  }

  public async deleteByInteractionId(interactionId: string, tenantId: string): Promise<boolean> {
    const res = await this.db
      .prepare(
        `DELETE FROM interaction_affinity
         WHERE interaction_id = ? AND tenant_id = ?`
      )
      .bind(interactionId, tenantId)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  }

  public async purgeExpired(nowMs: number): Promise<number> {
    const res = await this.db
      .prepare(`DELETE FROM interaction_affinity WHERE expires_at < ?`)
      .bind(nowMs)
      .run();
    return res.meta?.changes ?? 0;
  }
}
