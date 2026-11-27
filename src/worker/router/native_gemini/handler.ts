/**
 * Key Collective v2 — Native Gemini Handler (FR-31, AC-22, T-M2.4.2)
 *
 * Proxies `:generateContent` and `:streamGenerateContent` on `/v1beta/models/:model:*`
 * using `x-goog-api-key` upstream only, key-pool fallback on 429/5xx, and
 * `usageMetadata` CU settlement via `ctx.waitUntil()`.
 */

import { LeaseOrchestrator } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { classifyUpstreamResponse } from "../../../proxy/upstream/classify";
import { ModelNotFoundError, NoAvailableProviderError, ProviderRoutingError } from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";

export interface NativeGeminiHandlerDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
}

interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  cachedContentTokenCount?: number;
  thoughtsTokenCount?: number;
}

const MAX_ATTEMPTS = 3;

function estimateNativeTokens(payload: Record<string, unknown>): number {
  const text = JSON.stringify({
    systemInstruction: payload.systemInstruction,
    contents: payload.contents,
  });
  return Math.max(1, Math.ceil(text.length / 4));
}

export class NativeGeminiHandler {
  private readonly deps: NativeGeminiHandlerDeps;
  private readonly orchestrator: LeaseOrchestrator;

  constructor(deps: NativeGeminiHandlerDeps) {
    this.deps = deps;
    this.orchestrator = deps.leaseOrchestrator ?? new LeaseOrchestrator();
  }

  public async handle(
    request: Request,
    modelId: string,
    isStream: boolean,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const modelDef = this.deps.modelRegistry.resolveModel(modelId);
    if (!modelDef || modelDef.provider !== "google") {
      throw new ModelNotFoundError(modelId);
    }

    const rawBody = await request.text();
    let parsedPayload: Record<string, unknown>;
    try {
      parsedPayload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      return Response.json(
        { error: { code: 400, message: "Invalid JSON body", status: "INVALID_ARGUMENT" } },
        { status: 400 }
      );
    }

    const estimatedPromptTokens = estimateNativeTokens(parsedPayload);
    const estimatedCu = calculateCu(modelDef, {
      promptTokens: estimatedPromptTokens,
      completionTokens: 0,
    });

    const method = isStream ? "streamGenerateContent" : "generateContent";
    const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelDef.id
    )}:${method}${isStream ? "?alt=sse" : ""}`;

    const requestId = `kc_req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const startedAt = (this.deps.timeProvider ?? Date.now)();
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const lease = await this.orchestrator.acquire("google", {
        tenantId: authContext.tenantId,
        env,
        estimateCu: estimatedCu,
        model: modelDef.id,
      });

      if (!lease) {
        if (attempt === 1 && !lastError) {
          throw new NoAvailableProviderError(
            `No available Google API keys for model '${modelDef.id}'`
          );
        }
        break;
      }

      const apiKey = await resolveLeasedKey(lease, env);
      const upstreamRes = await fetch(upstreamUrl, {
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
        const nowMs = (this.deps.timeProvider ?? Date.now)();
        const classified = classifyUpstreamResponse({
          status: upstreamRes.status,
          headers: upstreamRes.headers,
          body: parsedErr,
          nowMs,
        });
        const cooldownUntil = classified.cooldownUntilMs;

        const settlePromise = this.orchestrator.settle(
          lease,
          classified.outcome,
          { tenantId: authContext.tenantId, env, model: modelDef.id },
          0n,
          cooldownUntil
        );
        if (ctx) ctx.waitUntil(settlePromise);
        else await settlePromise;

        lastError = new ProviderRoutingError(
          `Upstream Google error (${upstreamRes.status})`,
          "google",
          {
            modelId: modelDef.id,
            statusCode: upstreamRes.status === 504 ? 504 : upstreamRes.status === 400 ? 400 : 502,
          }
        );

        if (classified.shouldFallback && attempt < MAX_ATTEMPTS) {
          continue;
        }
        return new Response(errBody, {
          status: upstreamRes.status,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }

      const latencyMs = Math.max(0, (this.deps.timeProvider ?? Date.now)() - startedAt);

      if (isStream && upstreamRes.body) {
        return this.buildStreamingResponse(
          upstreamRes.body,
          modelDef,
          lease,
          authContext,
          env,
          ctx,
          requestId,
          latencyMs
        );
      }

      const responseText = await upstreamRes.text();
      let usage: GeminiUsageMetadata = {};
      try {
        const parsed = JSON.parse(responseText) as { usageMetadata?: GeminiUsageMetadata };
        if (parsed.usageMetadata) {
          usage = parsed.usageMetadata;
        }
      } catch {
        // Non-JSON or missing usageMetadata falls back to estimated prompt tokens.
      }

      const promptTokens = usage.promptTokenCount ?? estimatedPromptTokens;
      const completionTokens = usage.candidatesTokenCount ?? 0;
      const cachedTokens = usage.cachedContentTokenCount ?? 0;
      const reasoningTokens = usage.thoughtsTokenCount ?? 0;
      const actualCu = calculateCu(modelDef, {
        promptTokens,
        completionTokens,
        cachedTokens,
        reasoningTokens,
      });

      const settleWork = this.settleSuccess(
        lease,
        modelDef.id,
        actualCu,
        promptTokens,
        completionTokens,
        cachedTokens,
        reasoningTokens,
        latencyMs,
        requestId,
        authContext,
        env
      );
      if (ctx) ctx.waitUntil(settleWork);
      else await settleWork;

      return new Response(responseText, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-kc-request-id": requestId,
          "x-kc-model-used": modelDef.id,
          "x-kc-provider": "google",
          "x-kc-cu": actualCu.toString(),
        },
      });
    }

    throw (
      lastError ??
      new NoAvailableProviderError(`All attempts exhausted for model '${modelDef.id}'`)
    );
  }

  private buildStreamingResponse(
    upstreamBody: ReadableStream<Uint8Array>,
    modelDef: ReturnType<IModelRegistry["resolveModel"]> & object,
    lease: Awaited<ReturnType<LeaseOrchestrator["acquire"]>> & object,
    authContext: AuthenticatedContext,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    requestId: string,
    latencyMs: number
  ): Response {
    const decoder = new TextDecoder();
    let buffer = "";
    let latestUsage: GeminiUsageMetadata = {};
    let settled = false;

    const finalize = () => {
      if (settled) return;
      settled = true;
      const promptTokens = latestUsage.promptTokenCount ?? 0;
      const completionTokens = latestUsage.candidatesTokenCount ?? 0;
      const cachedTokens = latestUsage.cachedContentTokenCount ?? 0;
      const reasoningTokens = latestUsage.thoughtsTokenCount ?? 0;
      const actualCu = calculateCu(modelDef, {
        promptTokens,
        completionTokens,
        cachedTokens,
        reasoningTokens,
      });
      const work = this.settleSuccess(
        lease,
        modelDef.id,
        actualCu,
        promptTokens,
        completionTokens,
        cachedTokens,
        reasoningTokens,
        latencyMs,
        requestId,
        authContext,
        env
      );
      if (ctx) ctx.waitUntil(work);
    };

    const transform = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith("data:")) {
            const dataStr = trimmed.slice(5).trim();
            if (dataStr && dataStr !== "[DONE]") {
              try {
                const parsed = JSON.parse(dataStr) as { usageMetadata?: GeminiUsageMetadata };
                if (parsed.usageMetadata) {
                  latestUsage = parsed.usageMetadata;
                }
              } catch {
                // Ignore partial JSON lines
              }
            }
          }
        }
        controller.enqueue(chunk);
      },
      flush() {
        finalize();
      },
    });

    const readable = upstreamBody.pipeThrough(transform);
    return new Response(readable, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        "x-kc-request-id": requestId,
        "x-kc-model-used": modelDef.id,
        "x-kc-provider": "google",
      },
    });
  }

  private async settleSuccess(
    lease: Awaited<ReturnType<LeaseOrchestrator["acquire"]>> & object,
    modelId: string,
    actualCu: bigint,
    promptTokens: number,
    completionTokens: number,
    cachedTokens: number,
    reasoningTokens: number,
    latencyMs: number,
    requestId: string,
    authContext: AuthenticatedContext,
    env: WorkerEnv
  ): Promise<void> {
    await this.orchestrator.settle(
      lease,
      "ok",
      { tenantId: authContext.tenantId, env, model: modelId },
      actualCu
    );

    const ledgerRepo = this.deps.getCostLedgerRepo?.(env);
    if (ledgerRepo) {
      await ledgerRepo.recordEvent({
        requestId,
        tenantId: authContext.tenantId,
        keyId: lease.keyId,
        provider: "google",
        modelId,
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
  }
}
