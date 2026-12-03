/**
 * Key Collective v2 — Decisions Handler (FR-34, TC-V45-17, T-M3.5.2)
 *
 * Proxies POST /v1beta/decisions (`gemini-decision-1`, <= 1,000 questions/req)
 * using `x-goog-api-key` and settles token + `questionCount` CU with `modality: "decision"`.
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

export interface DecisionsHandlerDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
}

const MAX_QUESTIONS = 1000;
const MAX_ATTEMPTS = 3;

export class DecisionsHandler {
  private readonly deps: DecisionsHandlerDeps;
  private readonly orchestrator: LeaseOrchestrator;

  constructor(deps: DecisionsHandlerDeps) {
    this.deps = deps;
    this.orchestrator = deps.leaseOrchestrator ?? new LeaseOrchestrator();
  }

  public async handle(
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

    const questions = Array.isArray(payload.questions) ? payload.questions : [];
    if (questions.length > MAX_QUESTIONS) {
      return Response.json(
        {
          error: {
            code: 400,
            message: `Too many questions (${questions.length}); maximum is ${MAX_QUESTIONS}.`,
            status: "INVALID_ARGUMENT",
          },
        },
        { status: 400 }
      );
    }

    const modelId =
      typeof payload.model === "string" && payload.model.trim()
        ? payload.model.trim()
        : "gemini-decision-1";
    const modelDef = this.deps.modelRegistry.resolveModel(modelId);
    if (!modelDef || modelDef.modality !== "decision") {
      throw new ModelNotFoundError(modelId);
    }

    const questionCount = questions.length;
    const estPromptTokens = Math.max(1, Math.ceil(JSON.stringify(payload).length / 4));
    const estCu = calculateCu(modelDef, {
      promptTokens: estPromptTokens,
      completionTokens: 0,
      questionCount,
    });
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
      const upstreamRes = await fetch("https://generativelanguage.googleapis.com/v1beta/decisions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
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
        const parsed = JSON.parse(responseText) as { usageMetadata?: { promptTokenCount?: number } };
        if (typeof parsed.usageMetadata?.promptTokenCount === "number") {
          promptTokens = parsed.usageMetadata.promptTokenCount;
        }
      } catch {
        // Fallback to estimated tokens
      }

      const actualCu = calculateCu(modelDef, {
        promptTokens,
        completionTokens: 0,
        questionCount,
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
            requestId: `kc_dec_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            tenantId: authContext.tenantId,
            keyId: lease.keyId,
            provider: "google",
            modelId: modelDef.id,
            promptTokens,
            completionTokens: 0,
            cachedTokens: 0,
            reasoningTokens: 0,
            costCu: actualCu,
            cu: actualCu,
            latencyMs,
            statusCode: 200,
            modality: "decision",
            questionCount,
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
