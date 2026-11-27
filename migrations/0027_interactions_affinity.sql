-- Migration 0027: Interactions API Layer 1 + Layer 2 Affinity & Encrypted History (FR-32, IR-22)

CREATE TABLE IF NOT EXISTS interaction_affinity (
  interaction_id        TEXT PRIMARY KEY,
  virtual_id            TEXT,
  tenant_id             TEXT NOT NULL,
  provider              TEXT NOT NULL DEFAULT 'google',
  key_id                TEXT NOT NULL,
  model                 TEXT NOT NULL,
  encrypted_history_b64 TEXT,
  history_nonce_b64     TEXT,
  history_bytes         INTEGER NOT NULL DEFAULT 0,
  settled               INTEGER NOT NULL DEFAULT 0,
  created_at            INTEGER NOT NULL,
  expires_at            INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_interaction_affinity_tenant
  ON interaction_affinity (tenant_id, created_at);

CREATE INDEX IF NOT EXISTS idx_interaction_affinity_virtual
  ON interaction_affinity (virtual_id);

CREATE INDEX IF NOT EXISTS idx_interaction_affinity_expires
  ON interaction_affinity (expires_at);
