/**
 * Key Collective v2/v4 — Dashboard Keys Query Handler
 *
 * Invariants (GEMINI.md Constitution):
 * - Per-Tenant Isolation: Scoped by tenantId.
 * - Strict TypeScript (zero `any`).
 */

import { ApiKeyRepository } from "../../../../storage/repositories/api_keys/repository";
import {
  ClusterRepository,
  type KeyClusterSummary,
} from "../../../../storage/repositories/clusters";
import type { WorkerEnv } from "../../../auth/index";
import { normaliseKeyStatus, normalisePoolType } from "../../../../contracts/keys";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../../router/registry/catalog";
import { computeKeyCuBudget } from "../../../../credits/key_budget";
import { toEpochMs } from "../../../../utils/time";
import { Logger } from "../../../../utils/logger";

export interface FormattedKeyItem {
  id: string;
  key_prefix: string;
  key_suffix: string;
  provider: string;
  label: string;
  rpm_limit: number | null;
  rpd_limit: number | null;
  priority: number;
  status: string;
  requests_this_min: number;
  requests_today: number;
  total_requests: number;
  avg_latency_ms: number;
  cooldown_until: number | null;
  created_at: number | null;
  pool_type: "PRIVATE" | "COMMUNITY";
  community_routing_status: "OBSERVATION" | "ACTIVE" | "QUARANTINED" | "REVOKED" | null;
  observation_until: number | null;
  dispatches_today: number;
  dispatches_communal: number;
  tenant_id?: string;
  is_owner: boolean;
  quota_cluster_id?: string | null;
  cluster_size?: number | null;
  cu_today?: string;
  cu_budget_today?: string;
}

interface ApiKeyRow {
  id: string;
  tenant_id: string;
  label: string;
  provider: string;
  key_prefix: string;
  key_suffix: string;
  rpm_limit: number;
  rpd_limit: number;
  priority: number;
  status: string;
  circuit_open_until: string | null;
  created_at: string;
  pool_type: "PRIVATE" | "COMMUNITY" | null;
  community_routing_status: "OBSERVATION" | "ACTIVE" | "QUARANTINED" | "REVOKED" | null;
  observation_until: string | null;
}

interface CoordinatorCounterEntry {
  dispatchedToday: number;
  dispatchedCommunal: number;
  status?: string;
  observationUntil?: number | null;
}

export async function handleGetKeys(
  env: WorkerEnv,
  tenantId: string
): Promise<Response> {
  const isUnauthenticated = !tenantId || tenantId === "anonymous" || tenantId === "guest";
  if (isUnauthenticated) {
    return Response.json(
      { error: "Unauthorized" },
      {
        status: 401,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  }

  if (!env.DB || typeof env.DB.prepare !== "function") {
    return Response.json([]);
  }

  const degraded: string[] = [];
  const logger = new Logger({ traceId: "key-list", tenantId });
  const isGlobal = tenantId === "admin";

  const keyRows = await new ApiKeyRepository(env.DB).listForDashboard<ApiKeyRow>(isGlobal ? null : tenantId);

  const metricsQuery = isGlobal
    ? `SELECT key_id, COUNT(*) as total_reqs, AVG(latency_ms) as avg_lat
       FROM cost_ledger
       GROUP BY key_id`
    : `SELECT key_id, COUNT(*) as total_reqs, AVG(latency_ms) as avg_lat
       FROM cost_ledger
       WHERE tenant_id = ?
       GROUP BY key_id`;

  const metricsResult = isGlobal
    ? await env.DB.prepare(metricsQuery).all<{
        key_id: string;
        total_reqs: number;
        avg_lat: number | null;
      }>()
    : await env.DB.prepare(metricsQuery).bind(tenantId).all<{
        key_id: string;
        total_reqs: number;
        avg_lat: number | null;
      }>();

  const metricsMap = new Map<string, { total_reqs: number; avg_lat: number }>();
  if (metricsResult.results) {
    for (const m of metricsResult.results) {
      metricsMap.set(m.key_id, {
        total_reqs: m.total_reqs || 0,
        avg_lat: Math.round(m.avg_lat || 0),
      });
    }
  }

  const rows = keyRows || [];
  const keyIds = rows.map((r) => r.id);
  const coordCounterMap = new Map<string, CoordinatorCounterEntry>();
  const cuSummaryMap = new Map<
    string,
    { cuServedToday: string; customRpdLimits: Record<string, number> }
  >();

  const coordinatorNs = env.POOL_COORDINATOR as
    | {
        idFromName?: (n: string) => unknown;
        get?: (id: unknown) => {
          getKeysCounterMap?: (
            ids?: string[]
          ) => Promise<Record<string, CoordinatorCounterEntry>>;
          getKeyCuSummaries?: (
            ids: string[]
          ) => Promise<
            Record<string, { cuServedToday: string; customRpdLimits: Record<string, number> }>
          >;
        };
      }
    | undefined;

  if (
    keyIds.length > 0 &&
    coordinatorNs &&
    typeof coordinatorNs.idFromName === "function" &&
    typeof coordinatorNs.get === "function"
  ) {
    for (const shard of ["google", "groq"]) {
      try {
        const stub = coordinatorNs.get(coordinatorNs.idFromName(`pool:${shard}`));
        if (typeof stub.getKeysCounterMap === "function") {
          const map = await stub.getKeysCounterMap(keyIds);
          for (const [kId, entry] of Object.entries(map)) {
            coordCounterMap.set(kId, entry);
          }
        }
        if (typeof stub.getKeyCuSummaries === "function") {
          const cuMap = await stub.getKeyCuSummaries(keyIds);
          for (const [kId, summary] of Object.entries(cuMap)) {
            cuSummaryMap.set(kId, summary);
          }
        }
      } catch (err) {
        // Degraded: dispatch counters for this shard read as 0.
        degraded.push(`coordinator:${shard}`);
        logger.warn("key_counters_read_failed", { shard, error: err });
      }
    }
  }

  const clusterMap = new Map<string, KeyClusterSummary>();
  try {
    const clusterRepo = new ClusterRepository(env.DB);
    if (isGlobal) {
      const allClusters = await clusterRepo.listClusters();
      for (const c of allClusters) {
        for (const m of c.members) {
          clusterMap.set(m.keyId, {
            clusterId: c.clusterId,
            clusterSize: c.clusterSize,
          });
        }
      }
    } else {
      const tenantClusters = await clusterRepo.getKeyClustersForTenant(tenantId);
      for (const [kId, summary] of tenantClusters.entries()) {
        clusterMap.set(kId, summary);
      }
    }
  } catch (err: unknown) {
    logger.warn("key_clusters_read_failed", { error: err });
  }

  const formattedKeys: FormattedKeyItem[] = rows.map((row) => {
    const metric = metricsMap.get(row.id);
    const coordEntry = coordCounterMap.get(row.id);
    const cuSummary = cuSummaryMap.get(row.id);
    const clusterInfo = clusterMap.get(row.id);
    const normStatus = normaliseKeyStatus(row.status, row.community_routing_status);

    const isOwner = isGlobal ? true : row.tenant_id === tenantId;

    const keyPrefix = (row.key_prefix || "").slice(0, 6);
    const keySuffix = (row.key_suffix || "").slice(-4);

    const createdMs = toEpochMs(row.created_at);
    const normalizedRpdLimit = row.rpd_limit > 0 ? row.rpd_limit : null;
    const cuBudget = computeKeyCuBudget(
      DEFAULT_MODEL_DEFINITIONS,
      row.provider,
      cuSummary?.customRpdLimits ?? {},
      normalizedRpdLimit
    );

    const formattedKey: FormattedKeyItem = {
      id: row.id,
      key_prefix: keyPrefix,
      key_suffix: keySuffix,
      provider: row.provider === "google" ? "gemini" : row.provider,
      label: row.label,
      rpm_limit: row.rpm_limit > 0 ? row.rpm_limit : null,
      rpd_limit: normalizedRpdLimit,
      priority: row.priority,
      status: normStatus,
      requests_this_min: 0,
      requests_today: metric?.total_reqs ?? 0,
      total_requests: metric?.total_reqs ?? 0,
      avg_latency_ms: metric?.avg_lat ?? 0,
      cooldown_until: toEpochMs(row.circuit_open_until),
      created_at: createdMs,
      pool_type: normalisePoolType(row.pool_type),
      community_routing_status:
        normalisePoolType(row.pool_type) === "COMMUNITY"
          ? (row.community_routing_status ?? "OBSERVATION")
          : null,
      observation_until:
        normalisePoolType(row.pool_type) === "COMMUNITY"
          ? toEpochMs(row.observation_until)
          : null,
      dispatches_today: coordEntry?.dispatchedToday ?? 0,
      dispatches_communal: coordEntry?.dispatchedCommunal ?? 0,
      cu_today: cuSummary?.cuServedToday ?? "0",
      cu_budget_today: cuBudget.totalCuBudget.toString(10),
      ...(clusterInfo && clusterInfo.clusterSize > 1
        ? {
            quota_cluster_id: clusterInfo.clusterId,
            cluster_size: clusterInfo.clusterSize,
          }
        : {}),
      ...(isGlobal ? { tenant_id: row.tenant_id } : {}),
      is_owner: isOwner,
      ...(clusterInfo
        ? { quota_cluster_id: clusterInfo.clusterId, cluster_size: clusterInfo.clusterSize }
        : {}),
    };

    return formattedKey;
  });

  return Response.json(formattedKeys, {
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      ...(degraded.length > 0 ? { "x-kc-degraded": degraded.join(",") } : {}),
    },
  });
}
