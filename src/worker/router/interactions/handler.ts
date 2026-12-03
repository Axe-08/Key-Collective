/**
 * Key Collective v2 — Interactions API Handler (Layer 1 Pinning & Managed Agents)
 *
 * Implements POST /v1beta/interactions, GET /v1beta/interactions/:id, and
 * DELETE /v1beta/interactions/:id with tenant-scoped `interaction_affinity`
 * lookup, Layer-1 key pinning via `LeaseOrchestrator.acquirePinned`, and
 * idempotent terminal CU settlement (`markSettledOnce`) for background agents
 * such as `antigravity-preview-*` (`FR-32`, `AC-23`, `TC-V45-13..15, 25`).
 */

import { LeaseOrchestrator, type Lease } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { classifyUpstreamResponse } from "../../../proxy/upstream/classify";
import {
  ModelNotFoundError,
  NoAvailableProviderError,
  PinnedKeyUnavailableError,
} from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import {
  InteractionAffinityRepository,
  type InteractionAffinityRecord,
} from "../../../storage/repositories/interactions";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";
import { decryptTurnHistory, encryptTurnHistory } from "./history_crypto";

export interface InteractionsHandlerDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
}

interface InteractionUsage {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_cached_tokens?: number;
  total_reasoning_tokens?: number;
}

interface InteractionResponsePayload {
  id?: string;
  status?: string;
  model?: string;
  agent?: string;
  outputs?: unknown;
  usage?: InteractionUsage;
}

function isL1OnlyManagedAgent(
  requestedModelOrAgent: string,
  payload: Record<string, unknown>
): boolean {
  return requestedModelOrAgent.startsWith("antigravity-") || payload.environment === "remote";
}

function extractUserTurnEntries(input: unknown): unknown[] {
  if (Array.isArray(input)) {
    return input;
  }
  if (typeof input === "string") {
    return [{ role: "user", content: input }];
  }
  if (input !== undefined && input !== null) {
    return [input];
  }
  return [];
}

function extractModelTurnEntries(outputs: unknown): unknown[] {
  if (Array.isArray(outputs)) {
    return outputs.map((o) => ({
      role: "model",
      ...(typeof o === "object" && o !== null ? (o as Record<string, unknown>) : { content: o }),
    }));
  }
  if (outputs !== undefined && outputs !== null) {
    return [{ role: "model", content: outputs }];
  }
  return [];
}

const AFFINITY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const INTERACTIONS_UPSTREAM_BASE = "https://generativelanguage.googleapis.com/v1beta/interactions";

export class InteractionsHandler {
  private readonly deps: InteractionsHandlerDeps;
  private readonly orchestrator: LeaseOrchestrator;

  constructor(deps: InteractionsHandlerDeps) {
    this.deps = deps;
    this.orchestrator = deps.leaseOrchestrator ?? new LeaseOrchestrator();
  }

  private getAffinityRepo(env: WorkerEnv): InteractionAffinityRepository | undefined {
    return env.DB ? new InteractionAffinityRepository(env.DB) : undefined;
  }

  public async handleCreate(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const rawBody = await request.text();
    let payload: Record<string, unknown>;
    try {
      payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      return Response.json(
        { error: { code: 400, message: "Invalid JSON body", status: "INVALID_ARGUMENT" } },
        { status: 400 }
      );
    }

    const requestedModelOrAgent =
      (typeof payload.model === "string" && payload.model.trim()) ||
      (typeof payload.agent === "string" && payload.agent.trim()) ||
      "gemini-3.8-flash";

    const modelDef = this.deps.modelRegistry.resolveModel(requestedModelOrAgent);
    if (!modelDef || modelDef.provider !== "google") {
      throw new ModelNotFoundError(requestedModelOrAgent);
    }

    const prevId =
      typeof payload.previous_interaction_id === "string" &&
      payload.previous_interaction_id.trim().length > 0
        ? payload.previous_interaction_id.trim()
        : undefined;

    const affinityRepo = this.getAffinityRepo(env);
    const estCu = calculateCu(modelDef, { promptTokens: 256, completionTokens: 0 });
    const l1Only = isL1OnlyManagedAgent(requestedModelOrAgent, payload);
    const shouldStore = payload.store !== false;

    let prevRecord: InteractionAffinityRecord | null = null;
    let lease: Lease | null = null;
    let needsReplay = false;
    let replayed = false;
    let pinError: PinnedKeyUnavailableError | null = null;

    if (prevId) {
      prevRecord = affinityRepo
        ? prevId.startsWith("kc_int_")
          ? await affinityRepo.getByVirtualId(prevId, authContext.tenantId)
          : await affinityRepo.getByInteractionId(prevId, authContext.tenantId)
        : null;
      if (!prevRecord) {
        return Response.json(
          { error: { code: 404, message: `Interaction '${prevId}' not found`, status: "NOT_FOUND" } },
          { status: 404 }
        );
      }

      const encryptionSecret =
        typeof env.KC_MASTER_KEY === "string" && env.KC_MASTER_KEY.length > 0
          ? env.KC_MASTER_KEY
          : null;
      const isL2Eligible =
        !l1Only &&
        shouldStore &&
        prevId.startsWith("kc_int_") &&
        Boolean(
          prevRecord.encryptedHistoryB64 &&
            prevRecord.historyNonceB64 &&
            encryptionSecret
        );

      try {
        lease = await this.orchestrator.acquirePinned(prevRecord.keyId, "google", {
          tenantId: authContext.tenantId,
          env,
          estimateCu: estCu,
          model: modelDef.id,
        });
      } catch (err) {
        if (err instanceof PinnedKeyUnavailableError && isL2Eligible) {
          pinError = err;
          needsReplay = true;
        } else {
          throw err;
        }
      }
    } else {
      lease = await this.orchestrator.acquire("google", {
        tenantId: authContext.tenantId,
        env,
        estimateCu: estCu,
        model: modelDef.id,
      });
      if (!lease) {
        throw new NoAvailableProviderError(
          `No available Google API keys for '${modelDef.id}'`
        );
      }
    }

    const startedAt = (this.deps.timeProvider ?? Date.now)();
    let upstreamRes: Response | null = null;

    if (!needsReplay && lease) {
      let forwardBody = rawBody;
      if (prevId && prevRecord && prevId.startsWith("kc_int_")) {
        const rewrittenPayload = {
          ...payload,
          previous_interaction_id: prevRecord.interactionId,
        };
        forwardBody = JSON.stringify(rewrittenPayload);
      }
      const apiKey = await resolveLeasedKey(lease, env);
      upstreamRes = await fetch(INTERACTIONS_UPSTREAM_BASE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: forwardBody,
      });

      const canL2Fallback =
        prevRecord !== null &&
        !l1Only &&
        shouldStore &&
        typeof env.KC_MASTER_KEY === "string" &&
        env.KC_MASTER_KEY.length > 0 &&
        Boolean(prevRecord.encryptedHistoryB64 && prevRecord.historyNonceB64) &&
        (upstreamRes.status === 429 ||
          upstreamRes.status === 401 ||
          upstreamRes.status === 403 ||
          upstreamRes.status === 404);

      if (!upstreamRes.ok && canL2Fallback) {
        const errBody = await upstreamRes.text();
        await this.settleError(lease, upstreamRes, errBody, modelDef.id, authContext, env, ctx);
        needsReplay = true;
        upstreamRes = null;
      }
    }

    let priorTurns: unknown[] = [];
    if (
      prevRecord?.encryptedHistoryB64 &&
      prevRecord.historyNonceB64 &&
      typeof env.KC_MASTER_KEY === "string" &&
      env.KC_MASTER_KEY.length > 0 &&
      !l1Only
    ) {
      try {
        priorTurns = await decryptTurnHistory<unknown[]>(
          prevRecord.encryptedHistoryB64,
          prevRecord.historyNonceB64,
          authContext.tenantId,
          env.KC_MASTER_KEY
        );
      } catch {
        priorTurns = [];
      }
    }

    if (needsReplay) {
      lease = await this.orchestrator.acquire("google", {
        tenantId: authContext.tenantId,
        env,
        estimateCu: estCu,
        model: modelDef.id,
      });
      if (!lease) {
        if (pinError) {
          throw pinError;
        }
        throw new NoAvailableProviderError(
          `No available Google API keys for '${modelDef.id}'`
        );
      }
      const replayPayload: Record<string, unknown> = {
        ...payload,
        input: [...priorTurns, ...extractUserTurnEntries(payload.input)],
      };
      delete replayPayload.previous_interaction_id;
      const freshApiKey = await resolveLeasedKey(lease, env);
      upstreamRes = await fetch(INTERACTIONS_UPSTREAM_BASE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": freshApiKey,
        },
        body: JSON.stringify(replayPayload),
      });
      replayed = true;
    }

    if (!lease || !upstreamRes) {
      throw new NoAvailableProviderError(
        `No available Google API keys for '${modelDef.id}'`
      );
    }

    if (!upstreamRes.ok) {
      const errBody = await upstreamRes.text();
      await this.settleError(lease, upstreamRes, errBody, modelDef.id, authContext, env, ctx);
      return new Response(errBody, {
        status: upstreamRes.status,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    const responseText = await upstreamRes.text();
    const now = (this.deps.timeProvider ?? Date.now)();
    const latencyMs = Math.max(0, now - startedAt);

    let parsed: InteractionResponsePayload = {};
    try {
      parsed = JSON.parse(responseText) as InteractionResponsePayload;
    } catch {
      // Pass through raw response if non-JSON
    }

    const interactionId = parsed.id;
    const isInProgress = parsed.status === "in_progress";
    const virtualId =
      prevRecord?.virtualId ??
      (!l1Only && shouldStore && interactionId
        ? `kc_int_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`
        : undefined);

    if (interactionId && affinityRepo) {
      let encryptedHistoryB64: string | undefined;
      let historyNonceB64: string | undefined;
      if (
        !l1Only &&
        shouldStore &&
        typeof env.KC_MASTER_KEY === "string" &&
        env.KC_MASTER_KEY.length > 0
      ) {
        const nextTurns = [
          ...priorTurns,
          ...extractUserTurnEntries(payload.input),
          ...extractModelTurnEntries(parsed.outputs),
        ];
        const enc = await encryptTurnHistory(
          nextTurns,
          authContext.tenantId,
          env.KC_MASTER_KEY
        );
        if (enc) {
          encryptedHistoryB64 = enc.encryptedHistoryB64;
          historyNonceB64 = enc.historyNonceB64;
        }
      }

      await affinityRepo.putAffinity({
        interactionId,
        ...(virtualId ? { virtualId } : {}),
        tenantId: authContext.tenantId,
        provider: "google",
        keyId: lease.keyId,
        model: modelDef.id,
        settled: false,
        ...(encryptedHistoryB64 && historyNonceB64
          ? { encryptedHistoryB64, historyNonceB64 }
          : {}),
        createdAt: now,
        expiresAt: now + AFFINITY_TTL_MS,
      });
    }

    if (!isInProgress) {
      const shouldBill =
        interactionId && affinityRepo
          ? await affinityRepo.markSettledOnce(interactionId, authContext.tenantId)
          : true;
      if (shouldBill) {
        await this.billInteraction(
          lease,
          modelDef,
          parsed.usage,
          latencyMs,
          authContext,
          env,
          ctx
        );
      } else {
        await this.settleLeaseOnly(lease, modelDef.id, 0n, authContext, env, ctx);
      }
    } else {
      await this.settleLeaseOnly(lease, modelDef.id, 0n, authContext, env, ctx);
    }

    return new Response(responseText, {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-kc-model-used": modelDef.id,
        "x-kc-provider": "google",
        ...(virtualId ? { "x-kc-virtual-interaction-id": virtualId } : {}),
        ...(replayed ? { "x-kc-l2-replayed": "true" } : {}),
      },
    });
  }

  public async handleGet(
    interactionId: string,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const affinityRepo = this.getAffinityRepo(env);
    const record = affinityRepo
      ? await affinityRepo.getByInteractionId(interactionId, authContext.tenantId)
      : null;

    if (!record) {
      return Response.json(
        { error: { code: 404, message: `Interaction '${interactionId}' not found`, status: "NOT_FOUND" } },
        { status: 404 }
      );
    }

    const lease = await this.orchestrator.acquirePinned(record.keyId, "google", {
      tenantId: authContext.tenantId,
      env,
      estimateCu: 1n,
      model: record.model,
    });

    const startedAt = (this.deps.timeProvider ?? Date.now)();
    const apiKey = await resolveLeasedKey(lease, env);
    const upstreamRes = await fetch(
      `${INTERACTIONS_UPSTREAM_BASE}/${encodeURIComponent(interactionId)}`,
      {
        method: "GET",
        headers: { "x-goog-api-key": apiKey },
      }
    );

    if (!upstreamRes.ok) {
      const errBody = await upstreamRes.text();
      await this.settleError(lease, upstreamRes, errBody, record.model, authContext, env, ctx);
      return new Response(errBody, {
        status: upstreamRes.status,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    const responseText = await upstreamRes.text();
    const latencyMs = Math.max(0, (this.deps.timeProvider ?? Date.now)() - startedAt);
    let parsed: InteractionResponsePayload = {};
    try {
      parsed = JSON.parse(responseText) as InteractionResponsePayload;
    } catch {
      // Ignore parse error
    }

    const isTerminal = parsed.status !== "in_progress";
    const modelDef = this.deps.modelRegistry.resolveModel(record.model);

    if (isTerminal && parsed.usage && modelDef && affinityRepo) {
      const firstSettlement = await affinityRepo.markSettledOnce(
        interactionId,
        authContext.tenantId
      );
      if (firstSettlement) {
        await this.billInteraction(
          lease,
          modelDef,
          parsed.usage,
          latencyMs,
          authContext,
          env,
          ctx
        );
      } else {
        await this.settleLeaseOnly(lease, record.model, 0n, authContext, env, ctx);
      }
    } else {
      await this.settleLeaseOnly(lease, record.model, 0n, authContext, env, ctx);
    }

    return new Response(responseText, {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-kc-model-used": record.model,
        "x-kc-provider": "google",
      },
    });
  }

  public async handleDelete(
    interactionId: string,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const affinityRepo = this.getAffinityRepo(env);
    const record = affinityRepo
      ? await affinityRepo.getByInteractionId(interactionId, authContext.tenantId)
      : null;

    if (!record) {
      return Response.json(
        { error: { code: 404, message: `Interaction '${interactionId}' not found`, status: "NOT_FOUND" } },
        { status: 404 }
      );
    }

    const lease = await this.orchestrator.acquirePinned(record.keyId, "google", {
      tenantId: authContext.tenantId,
      env,
      estimateCu: 1n,
      model: record.model,
    });

    const apiKey = await resolveLeasedKey(lease, env);
    const upstreamRes = await fetch(
      `${INTERACTIONS_UPSTREAM_BASE}/${encodeURIComponent(interactionId)}`,
      {
        method: "DELETE",
        headers: { "x-goog-api-key": apiKey },
      }
    );

    const responseText = await upstreamRes.text();
    if (!upstreamRes.ok) {
      await this.settleError(lease, upstreamRes, responseText, record.model, authContext, env, ctx);
      return new Response(responseText, {
        status: upstreamRes.status,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    await affinityRepo?.deleteByInteractionId(interactionId, authContext.tenantId);
    await this.settleLeaseOnly(lease, record.model, 0n, authContext, env, ctx);

    return new Response(responseText, {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  private async settleError(
    lease: Awaited<ReturnType<LeaseOrchestrator["acquire"]>> & object,
    upstreamRes: Response,
    errBody: string,
    modelId: string,
    authContext: AuthenticatedContext,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined
  ): Promise<void> {
    let parsedErr: unknown = errBody;
    try {
      parsedErr = JSON.parse(errBody);
    } catch {
      // Keep string
    }
    const classified = classifyUpstreamResponse({
      status: upstreamRes.status,
      headers: upstreamRes.headers,
      body: parsedErr,
      nowMs: (this.deps.timeProvider ?? Date.now)(),
    });
    const work = this.orchestrator.settle(
      lease,
      classified.outcome,
      { tenantId: authContext.tenantId, env, model: modelId },
      0n,
      classified.cooldownUntilMs
    );
    if (ctx) ctx.waitUntil(work);
    else await work;
  }

  private async settleLeaseOnly(
    lease: Awaited<ReturnType<LeaseOrchestrator["acquire"]>> & object,
    modelId: string,
    cu: bigint,
    authContext: AuthenticatedContext,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined
  ): Promise<void> {
    const work = this.orchestrator.settle(
      lease,
      "ok",
      { tenantId: authContext.tenantId, env, model: modelId },
      cu
    );
    if (ctx) ctx.waitUntil(work);
    else await work;
  }

  private async billInteraction(
    lease: Awaited<ReturnType<LeaseOrchestrator["acquire"]>> & object,
    modelDef: ReturnType<IModelRegistry["resolveModel"]> & object,
    usage: InteractionUsage | undefined,
    latencyMs: number,
    authContext: AuthenticatedContext,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined
  ): Promise<void> {
    const promptTokens = usage?.total_input_tokens ?? 0;
    const completionTokens = usage?.total_output_tokens ?? 0;
    const cachedTokens = usage?.total_cached_tokens ?? 0;
    const reasoningTokens = usage?.total_reasoning_tokens ?? 0;
    const actualCu = calculateCu(modelDef, {
      promptTokens,
      completionTokens,
      cachedTokens,
      reasoningTokens,
    });

    const work = (async () => {
      await this.orchestrator.settle(
        lease,
        "ok",
        { tenantId: authContext.tenantId, env, model: modelDef.id },
        actualCu
      );
      const ledgerRepo = this.deps.getCostLedgerRepo?.(env);
      if (ledgerRepo) {
        await ledgerRepo.recordEvent({
          requestId: `kc_int_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
          tenantId: authContext.tenantId,
          keyId: lease.keyId,
          provider: "google",
          modelId: modelDef.id,
          promptTokens,
          completionTokens,
          cachedTokens,
          reasoningTokens,
          costCu: actualCu,
          latencyMs,
          statusCode: 200,
        });
      }
      const authRepo = this.deps.getAuthTokensRepo?.(env);
      if (authRepo && actualCu > 0n) {
        await authRepo.recordSpend(authContext.token.id, authContext.tenantId, actualCu);
      }
    })();

    if (ctx) ctx.waitUntil(work);
    else await work;
  }
}
