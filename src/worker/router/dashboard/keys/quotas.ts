/**
 * Key Collective v4.6 — Per-Key Global RPD & Per-Model Quota Endpoints
 *
 * - GET /api/keys/:id/quotas
 * - PATCH /api/keys/:id/quotas
 */

import { z } from "zod";
import { ApiKeyRepository } from "../../../../storage/repositories/api_keys/repository";
import { DEFAULT_MODEL_DEFINITIONS } from "../../../../router/registry/catalog";
import { canonicalCatalogProvider, computeKeyCuBudget } from "../../../../credits/key_budget";
import type { WorkerEnv } from "../../../auth/index";
import { Logger } from "../../../../utils/logger";

const PatchKeyQuotasSchema = z.object({
  rpd_limit: z.number().int().positive().nullable().optional(),
  model_limits: z.record(z.string(), z.number().int().min(0).nullable()).optional(),
  model_rpm_limits: z.record(z.string(), z.number().int().min(0).nullable()).optional(),
});

interface CoordinatorModelStat {
  model: string;
  dispatchesToday: number;
  cuServed: string;
  customRpmLimit: number | null;
  customRpdLimit: number | null;
  cooldownUntil: number | null;
  rpdExhaustedUntil: number | null;
}

interface CoordinatorQuotaStub {
  getKeyQuotas?: (keyId: string) => Promise<{
    found: boolean;
    rpdLimit: number | null;
    dispatchesToday: number;
    modelStats: CoordinatorModelStat[];
  }>;
  updateKeyQuotas?: (
    keyId: string,
    owner: string,
    patch: {
      rpdLimit?: number | null;
      modelLimits?: Record<string, number | null>;
      modelRpmLimits?: Record<string, number | null>;
    }
  ) => Promise<{
    found: boolean;
    rpdLimit: number | null;
    dispatchesToday: number;
    modelStats: CoordinatorModelStat[];
  }>;
  upsertKey?: (req: {
    keyId: string;
    owner: string;
    provider: string;
    status: string;
    rpmLimit: number;
    rpdLimit: number | null;
  }) => Promise<void>;
}

function extractKeyId(pathname: string): string | null {
  const m = pathname.match(/^\/api\/keys\/([^/]+)\/quotas$/);
  return m ? decodeURIComponent(m[1]) : null;
}

function getCoordinatorStub(env: WorkerEnv, provider: string): CoordinatorQuotaStub | null {
  const ns = env.POOL_COORDINATOR as unknown as
    | { idFromName?: (name: string) => unknown; get?: (id: unknown) => CoordinatorQuotaStub }
    | undefined;
  if (!ns || typeof ns.idFromName !== "function" || typeof ns.get !== "function") {
    return null;
  }
  const shard = canonicalCatalogProvider(provider) === "groq" ? "groq" : "google";
  return ns.get(ns.idFromName(`pool:${shard}`));
}

function buildQuotasResponse(
  keyId: string,
  provider: string,
  rpdLimit: number | null,
  dispatchesToday: number,
  modelStats: CoordinatorModelStat[]
) {
  const statsByModel = new Map(modelStats.map((s) => [s.model, s]));
  const customLimits: Record<string, number | null> = {};
  const customRpmLimits: Record<string, number | null> = {};
  for (const s of modelStats) {
    if (s.customRpdLimit !== null) {
      customLimits[s.model] = s.customRpdLimit;
    }
    if (s.customRpmLimit !== null) {
      customRpmLimits[s.model] = s.customRpmLimit;
    }
  }
  const budget = computeKeyCuBudget(
    DEFAULT_MODEL_DEFINITIONS,
    provider,
    customLimits,
    rpdLimit,
    customRpmLimits
  );

  let cuToday = 0n;
  for (const s of modelStats) {
    cuToday += BigInt(parseInt(s.cuServed, 10) || 0);
  }

  return {
    key_id: keyId,
    provider: canonicalCatalogProvider(provider) === "google" ? "gemini" : provider,
    rpd_limit: rpdLimit,
    dispatches_today: dispatchesToday,
    cu_today: cuToday.toString(10),
    cu_budget_today: budget.totalCuBudget.toString(10),
    models: budget.entries.map((entry) => {
      const stat = statsByModel.get(entry.model);
      return {
        model: entry.model,
        modality: entry.modality,
        dispatches_today: stat?.dispatchesToday ?? 0,
        cu_served: stat?.cuServed ?? "0",
        catalog_rpm_limit: entry.catalogRpmLimit,
        custom_rpm_limit: entry.customRpmLimit,
        effective_rpm_limit: entry.effectiveRpmLimit,
        catalog_rpd_limit: entry.catalogRpdLimit,
        custom_rpd_limit: entry.customRpdLimit,
        effective_rpd_limit: entry.effectiveRpdLimit,
        cu_base: entry.cuBase.toString(10),
        cu_budget: entry.cuBudget.toString(10),
        cooldown_until: stat?.cooldownUntil ?? null,
        rpd_exhausted_until: stat?.rpdExhaustedUntil ?? null,
      };
    }),
  };
}

export async function handleGetKeyQuotas(
  pathname: string,
  env: WorkerEnv,
  tenantId: string
): Promise<Response> {
  const keyId = extractKeyId(pathname);
  if (!keyId) {
    return Response.json({ error: "invalid_key_id" }, { status: 400 });
  }
  if (!env.DB) {
    return Response.json({ error: "db_unavailable" }, { status: 503 });
  }
  const repo = new ApiKeyRepository(env.DB);
  const meta = await repo.getCoordinatorMeta(keyId, tenantId === "*" ? null : tenantId);
  if (!meta) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const storedRpd = meta.rpd_limit > 0 ? meta.rpd_limit : null;
  const stub = getCoordinatorStub(env, meta.provider);
  if (stub && typeof stub.getKeyQuotas === "function") {
    try {
      const coord = await stub.getKeyQuotas(keyId);
      if (coord.found) {
        return Response.json(
          buildQuotasResponse(
            keyId,
            meta.provider,
            coord.rpdLimit,
            coord.dispatchesToday,
            coord.modelStats
          )
        );
      }
    } catch (err) {
      new Logger({ traceId: keyId, tenantId }).warn("get_key_quotas_coord_failed", {
        keyId,
        error: err,
      });
    }
  }

  return Response.json(buildQuotasResponse(keyId, meta.provider, storedRpd, 0, []));
}

export async function handlePatchKeyQuotas(
  pathname: string,
  request: Request,
  env: WorkerEnv,
  tenantId: string
): Promise<Response> {
  const keyId = extractKeyId(pathname);
  if (!keyId) {
    return Response.json({ error: "invalid_key_id" }, { status: 400 });
  }
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = PatchKeyQuotasSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: "invalid_payload", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  if (!env.DB) {
    return Response.json({ error: "db_unavailable" }, { status: 503 });
  }

  const repo = new ApiKeyRepository(env.DB);
  const meta = await repo.getCoordinatorMeta(keyId, tenantId === "*" ? null : tenantId);
  if (!meta) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  const canonProv = canonicalCatalogProvider(meta.provider);
  const validModels = new Set(
    DEFAULT_MODEL_DEFINITIONS.filter(
      (m) => m.isActive && canonicalCatalogProvider(m.provider) === canonProv
    ).map((m) => m.id)
  );
  for (const limitsMap of [parsed.data.model_limits, parsed.data.model_rpm_limits]) {
    if (limitsMap) {
      for (const modelId of Object.keys(limitsMap)) {
        if (!validModels.has(modelId)) {
          return Response.json(
            { error: "unknown_model_for_provider", model: modelId },
            { status: 400 }
          );
        }
      }
    }
  }

  if (parsed.data.rpd_limit !== undefined) {
    const storedRpd = parsed.data.rpd_limit === null ? 0 : parsed.data.rpd_limit;
    await env.DB.prepare("UPDATE api_keys SET rpd_limit = ? WHERE id = ?")
      .bind(storedRpd, keyId)
      .run();
  }

  const stub = getCoordinatorStub(env, meta.provider);
  if (stub) {
    if (typeof stub.getKeyQuotas === "function") {
      const existing = await stub.getKeyQuotas(keyId);
      if (!existing.found && typeof stub.upsertKey === "function") {
        await stub.upsertKey({
          keyId,
          owner: meta.tenant_id,
          provider: meta.provider,
          status: "ACTIVE",
          rpmLimit: meta.rpm_limit,
          rpdLimit: parsed.data.rpd_limit !== undefined ? parsed.data.rpd_limit : meta.rpd_limit > 0 ? meta.rpd_limit : null,
        });
      }
    }
    if (typeof stub.updateKeyQuotas === "function") {
      const updated = await stub.updateKeyQuotas(keyId, meta.tenant_id, {
        rpdLimit: parsed.data.rpd_limit,
        modelLimits: parsed.data.model_limits,
        modelRpmLimits: parsed.data.model_rpm_limits,
      });
      if (updated.found) {
        return Response.json(
          buildQuotasResponse(
            keyId,
            meta.provider,
            updated.rpdLimit,
            updated.dispatchesToday,
            updated.modelStats
          )
        );
      }
    }
  }

  const fallbackRpd =
    parsed.data.rpd_limit !== undefined
      ? parsed.data.rpd_limit
      : meta.rpd_limit > 0
        ? meta.rpd_limit
        : null;
  return Response.json(buildQuotasResponse(keyId, meta.provider, fallbackRpd, 0, []));
}
