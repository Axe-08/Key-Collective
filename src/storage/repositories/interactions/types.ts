/**
 * Key Collective v2 — Interaction Affinity Repository Types
 */

export interface InteractionAffinityRecord {
  interactionId: string;
  virtualId: string | null;
  tenantId: string;
  provider: string;
  keyId: string;
  model: string;
  encryptedHistoryB64: string | null;
  historyNonceB64: string | null;
  historyBytes: number;
  settled: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface PutInteractionAffinityInput {
  interactionId: string;
  virtualId?: string | null;
  tenantId: string;
  provider?: string;
  keyId: string;
  model: string;
  encryptedHistoryB64?: string | null;
  historyNonceB64?: string | null;
  historyBytes?: number;
  settled?: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface InteractionAffinityDbRow {
  interaction_id: string;
  virtual_id: string | null;
  tenant_id: string;
  provider: string;
  key_id: string;
  model: string;
  encrypted_history_b64: string | null;
  history_nonce_b64: string | null;
  history_bytes: number;
  settled: number;
  created_at: number;
  expires_at: number;
}
