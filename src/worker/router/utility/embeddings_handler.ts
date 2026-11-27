/**
 * Key Collective v2 — Embeddings Handler (FR-34, TC-V45-16, T-M3.4.2)
 *
 * Supports:
 * - POST /v1/embeddings (OpenAI-compat, upstream Bearer)
 * - POST /v1beta/models/:model:embedContent & :batchEmbedContents (native Gemini, x-goog-api-key)
 * Settles CU with `modality: "embedding"`.
 */

import { LeaseOrchestrator } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { classifyUpstreamResponse } from "../../../proxy/upstream/classify";
import { ModelNotFoundError, NoAvailableProviderError } from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";

export interface EmbeddingsHandlerDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
}

const MAX_ATTEMPTS = 3;

export class EmbeddingsHandler {
  private readonly deps: EmbeddingsHandlerDeps;
  private readonly orchestrator: LeaseOrchestrator;

  constructor(deps: EmbeddingsHandlerDeps) {
    this.deps = deps;
    this.orchestrator = deps.leaseOrchestrator ?? new LeaseOrchestrator();
  }

  public async handleOpenAiEmbeddings(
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
      return Response.json({ error: { message: "Invalid JSON body", type: "invalid_request_error" } }, { status: 400 });
    }

    const modelId =
      typeof payload.model === "string" && payload.model.trim()
        ? payload.model.trim()
        : "gemini-embedding-001";

    return this.dispatchEmbedding(
      "https://generativelanguage.googleapis.com/v1beta/openai/embeddings",
      rawBody,
      payload,
      modelId,
      "openai",
      env,
      ctx,
      authContext
    );
  }

  public async handleNativeEmbed(
    request: Request,
    modelId: string,
    method: "embedContent" | "batchEmbedContents",
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const rawBody = await request.text();
    let payload: Record<string, unknown>;
    try {
      payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      return Response.json({ error: { code: 400, message: "Invalid JSON body", status: "INVALID_ARGUMENT" } }, { status: 400 });
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelId
    )}:${method}`;

    return this.dispatchEmbedding(
      url,
      rawBody,
      payload,
      modelId,
      "native",
      env,
      ctx,
      authContext
    );
  }

  private async dispatchEmbedding(
    upstreamUrl: string,
    rawBody: string,
    payload: Record<string, unknown>,
    modelId: string,
    authMode: "openai" | "native",
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const modelDef = this.deps.modelRegistry.resolveModel(modelId);
    if (!modelDef || modelDef.modality !== "embedding") {
      throw new ModelNotFoundError(modelId);
    }

    const estPromptTokens = Math.max(1, Math.ceil(JSON.stringify(payload).length / 4));
    const estCu = calculateCu(modelDef, { promptTokens: estPromptTokens, completionTokens: 0 });
    const startedAt = (this.deps.timeProvider ?? Date.now)();

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const lease = await this.orchestrator.acquire("google", {
        tenantId: authContext.tenantId,
        env,
        estimateCu: estCu,
        model: modelDef.id,
      });
      if (!lease) {
        if (attempt === 1) {
          throw new NoAvailableProviderError(`No available Google keys for '${modelDef.id}'`);
        }
        break;
      }

      const apiKey = await resolveLeasedKey(lease, env);
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (authMode === "openai") {
        headers["authorization"] = `Bearer ${apiKey}`;
      } else {
        headers["x-goog-api-key"] = apiKey;
      }

      const upstreamRes = await fetch(upstreamUrl, {
        method: "POST",
        headers,
        body: rawBody,
      });

      if (!upstreamRes.ok) {
        const errBody = await upstreamRes.text();
        let parsedErr: unknown = errBody;
        try {
          parsedErr = JSON.parse(errBody);
        } catch {
          // Keep raw string
        }
        const classified = classifyUpstreamResponse({
          status: upstreamRes.status,
          headers: upstreamRes.headers,
          body: parsedErr,
          nowMs: (this.deps.timeProvider ?? Date.now)(),
        });
        const settleWork = this.orchestrator.settle(
          lease,
          classified.outcome,
          { tenantId: authContext.tenantId, env, model: modelDef.id },
          0n,
          classified.cooldownUntilMs
        );
        if (ctx) ctx.waitUntil(settleWork);
        else await settleWork;

        if (classified.shouldFallback && attempt < MAX_ATTEMPTS) {
          continue;
        }
        return new Response(errBody, {
          status: upstreamRes.status,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }

      const responseText = await upstreamRes.text();
      const latencyMs = Math.max(0, (this.deps.timeProvider ?? Date.now)() - startedAt);
      let promptTokens = estPromptTokens;
      try {
        const parsed = JSON.parse(responseText) as { usage?: { prompt_tokens?: number } };
        if (typeof parsed.usage?.prompt_tokens === "number") {
          promptTokens = parsed.usage.prompt_tokens;
        }
      } catch {
        // Fallback to estimated tokens
      }

      const actualCu = calculateCu(modelDef, { promptTokens, completionTokens: 0 });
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
            requestId: `kc_emb_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            tenantId: authContext.tenantId,
            keyId: lease.keyId,
            provider: "google",
            modelId: modelDef.id,
            promptTokens,
            completionTokens: 0,
            cachedTokens: 0,
            reasoningTokens: 0,
            costCu: actualCu,
            latencyMs,
            statusCode: 200,
            modality: "embedding",
          });
        }
        const authRepo = this.deps.getAuthTokensRepo?.(env);
        if (authRepo && actualCu > 0n) {
          await authRepo.recordSpend(authContext.token.id, authContext.tenantId, actualCu);
        }
      })();
      if (ctx) ctx.waitUntil(work);
      else await work;

      return new Response(responseText, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-kc-model-used": modelDef.id,
          "x-kc-provider": "google",
          "x-kc-cu": actualCu.toString(),
        },
      });
    }

    throw new NoAvailableProviderError(`All attempts exhausted for '${modelDef.id}'`);
  }
}
