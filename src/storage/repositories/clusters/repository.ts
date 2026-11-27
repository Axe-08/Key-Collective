/**
 * Key Collective v2 — Quota Cluster Repository (T-M5.2.2)
 */

import type {
  ClusterMemberInput,
  KeyClusterSummary,
  QuotaClusterRecord,
  UpsertClusterInput,
} from "./types";

interface ClusterRow {
  cluster_id: string;
  provider: string;
  cluster_size: number;
  shared_rpm_cap: number;
  updated_at: number;
}

interface MemberRow {
  cluster_id: string;
  key_id: string;
  tenant_id: string;
}

export class ClusterRepository {
  private readonly db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
  }

  public async upsertCluster(input: UpsertClusterInput): Promise<void> {
    const size = input.members.length;
    await this.db
      .prepare(
        `INSERT INTO quota_clusters (cluster_id, provider, cluster_size, shared_rpm_cap, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cluster_id) DO UPDATE SET
           provider = excluded.provider,
           cluster_size = excluded.cluster_size,
           shared_rpm_cap = excluded.shared_rpm_cap,
           updated_at = excluded.updated_at`
      )
      .bind(input.clusterId, input.provider, size, input.sharedRpmCap, input.updatedAt)
      .run();

    await this.db
      .prepare(`DELETE FROM quota_cluster_members WHERE cluster_id = ?`)
      .bind(input.clusterId)
      .run();

    for (const member of input.members) {
      await this.db
        .prepare(
          `INSERT INTO quota_cluster_members (cluster_id, key_id, tenant_id)
           VALUES (?, ?, ?)`
        )
        .bind(input.clusterId, member.keyId, member.tenantId)
        .run();
    }
  }

  public async listClusters(): Promise<QuotaClusterRecord[]> {
    const clustersRes = await this.db
      .prepare(
        `SELECT cluster_id, provider, cluster_size, shared_rpm_cap, updated_at
         FROM quota_clusters
         ORDER BY updated_at DESC`
      )
      .all<ClusterRow>();

    const membersRes = await this.db
      .prepare(`SELECT cluster_id, key_id, tenant_id FROM quota_cluster_members`)
      .all<MemberRow>();

    const memberMap = new Map<string, ClusterMemberInput[]>();
    for (const m of membersRes.results) {
      const list = memberMap.get(m.cluster_id) ?? [];
      list.push({ keyId: m.key_id, tenantId: m.tenant_id });
      memberMap.set(m.cluster_id, list);
    }

    return clustersRes.results.map((c) => ({
      clusterId: c.cluster_id,
      provider: c.provider,
      clusterSize: c.cluster_size,
      sharedRpmCap: c.shared_rpm_cap,
      updatedAt: c.updated_at,
      members: memberMap.get(c.cluster_id) ?? [],
    }));
  }

  public async getKeyClustersForTenant(
    tenantId: string
  ): Promise<Map<string, KeyClusterSummary>> {
    const res = await this.db
      .prepare(
        `SELECT m.key_id, c.cluster_id, c.cluster_size
         FROM quota_cluster_members m
         JOIN quota_clusters c ON c.cluster_id = m.cluster_id
         WHERE m.tenant_id = ?`
      )
      .bind(tenantId)
      .all<{ key_id: string; cluster_id: string; cluster_size: number }>();

    const map = new Map<string, KeyClusterSummary>();
    for (const row of res.results) {
      map.set(row.key_id, {
        clusterId: row.cluster_id,
        clusterSize: row.cluster_size,
      });
    }
    return map;
  }
}
