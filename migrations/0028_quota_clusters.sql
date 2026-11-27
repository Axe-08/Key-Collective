-- Migration 0028: ADR-006 Runtime Quota Co-Tripping Clusters (FR-39, IR-23)

CREATE TABLE IF NOT EXISTS quota_clusters (
  cluster_id      TEXT PRIMARY KEY,
  provider        TEXT NOT NULL,
  cluster_size    INTEGER NOT NULL,
  shared_rpm_cap  INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quota_cluster_members (
  cluster_id  TEXT NOT NULL,
  key_id      TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  PRIMARY KEY (cluster_id, key_id)
);

CREATE INDEX IF NOT EXISTS idx_quota_cluster_members_tenant
  ON quota_cluster_members (tenant_id, key_id);

CREATE INDEX IF NOT EXISTS idx_quota_cluster_members_key
  ON quota_cluster_members (key_id);
