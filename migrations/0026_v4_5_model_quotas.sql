-- Migration 0026: v4.5 model quota & multimodal ledger columns (T-M1.4.2)
-- Additive columns on cost_ledger for tracking modality, audio duration, and question counts.

ALTER TABLE cost_ledger ADD COLUMN modality TEXT DEFAULT 'chat';
ALTER TABLE cost_ledger ADD COLUMN audio_seconds INTEGER DEFAULT 0;
ALTER TABLE cost_ledger ADD COLUMN question_count INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_cost_ledger_modality_time ON cost_ledger (modality, created_at);
