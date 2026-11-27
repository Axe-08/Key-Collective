/**
 * Key Collective v2 — Interactions API Handler (Layer 1 Pinning & Managed Agents)
 *
 * Implements POST /v1beta/interactions, GET /v1beta/interactions/:id, and
 * DELETE /v1beta/interactions/:id with tenant-scoped `interaction_affinity`
 * lookup, Layer-1 key pinning via `LeaseOrchestrator.acquirePinned`, and
 * idempotent terminal CU settlement (`markSettledOnce`) for background agents
 * such as `antigravity-preview-*` (`FR-32`, `AC-23`, `TC-V45-13..15, 25`).
 */

import { LeaseOrchestrator } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { classifyUpstreamResponse } from "../../../proxy/upstream/classify";
import { ModelNotFoundError, NoAvailableProviderError } from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import { InteractionAffinityRepository } from "../../../storage/repositories/interactions";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";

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
  usage?: InteractionUsage;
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

    let lease;
    if (prevId) {
      const record = affinityRepo
        ? await affinityRepo.getByInteractionId(prevId, authContext.tenantId)
        : null;
      if (!record) {
        return Response.json(
          { error: { code: 404, message: `Interaction '${prevId}' not found`, status: "NOT_FOUND" } },
          { status: 404 }
        );
      }
      lease = await this.orchestrator.acquirePinned(record.keyId, "google", {
        tenantId: authContext.tenantId,
        env,
        estimateCu: estCu,
        model: modelDef.id,
      });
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
    const apiKey = await resolveLeasedKey(lease, env);
    const upstreamRes = await fetch(INTERACTIONS_UPSTREAM_BASE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: rawBody,
    });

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

    if (interactionId && affinityRepo) {
      await affinityRepo.putAffinity({
        interactionId,
        tenantId: authContext.tenantId,
        provider: "google",
        keyId: lease.keyId,
        model: modelDef.id,
        settled: false,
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
