/**
 * Key Collective v2 — Quota Cluster Repository Types (T-M5.2.2)
 */

export interface ClusterMemberInput {
  keyId: string;
  tenantId: string;
}

export interface UpsertClusterInput {
  clusterId: string;
  provider: string;
  sharedRpmCap: number;
  updatedAt: number;
  members: readonly ClusterMemberInput[];
}

export interface QuotaClusterRecord {
  clusterId: string;
  provider: string;
  clusterSize: number;
  sharedRpmCap: number;
  updatedAt: number;
  members: ClusterMemberInput[];
}

export interface KeyClusterSummary {
  clusterId: string;
  clusterSize: number;
}
