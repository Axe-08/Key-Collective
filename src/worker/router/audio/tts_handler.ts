/**
 * Key Collective v2 — Text-to-Speech Handler (`POST /v1/audio/speech`)
 *
 * Implements `FR-36`, `TC-V45-19` (`T-M4.5.2`):
 * - Groq `canopylabs/orpheus-*` primary -> Google TTS (`gemini-3.8-flash-lite-tts`, `gemini-3.8-flash-tts`) fallback.
 * - Normalizes Google `AUDIO` JSON response to binary `audio/wav`.
 * - Settles CU with `modality: "tts"`.
 */

import { LeaseOrchestrator } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { classifyUpstreamResponse } from "../../../proxy/upstream/classify";
import {
  buildGoogleTtsPayload,
  extractGoogleTtsAudioBytes,
} from "../../../proxy/adapters/tts";
import { NoAvailableProviderError } from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";

export interface TtsHandlerDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
}

const TTS_CASCADE = [
  "canopylabs/orpheus-v1-english",
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
];

export class TtsHandler {
  private readonly deps: TtsHandlerDeps;
  private readonly orchestrator: LeaseOrchestrator;

  constructor(deps: TtsHandlerDeps) {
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
        { error: { message: "Invalid JSON body", type: "invalid_request_error" } },
        { status: 400 }
      );
    }

    const inputText = typeof payload.input === "string" ? payload.input : "";
    if (!inputText.trim()) {
      return Response.json(
        { error: { message: "Missing 'input' text for speech synthesis", type: "invalid_request_error" } },
        { status: 400 }
      );
    }

    const requestedModel =
      typeof payload.model === "string" && payload.model.trim()
        ? payload.model.trim()
        : "canopylabs/orpheus-v1-english";
    const voice = typeof payload.voice === "string" ? payload.voice : undefined;

    const candidates = [
      requestedModel,
      ...TTS_CASCADE.filter((id) => id !== requestedModel),
    ];
    const promptTokens = Math.max(1, Math.ceil(inputText.length / 4));
    const startedAt = (this.deps.timeProvider ?? Date.now)();

    for (const candidateId of candidates) {
      const modelDef = this.deps.modelRegistry.resolveModel(candidateId);
      if (!modelDef || modelDef.modality !== "tts") continue;

      const lease = await this.orchestrator.acquire(modelDef.provider, {
        tenantId: authContext.tenantId,
        env,
        estimateCu: modelDef.cuBase ?? 10n,
        model: modelDef.id,
      });
      if (!lease) continue;

      const apiKey = await resolveLeasedKey(lease, env);
      let upstreamRes: Response;

      if (modelDef.provider === "groq") {
        upstreamRes = await fetch("https://api.groq.com/openai/v1/audio/speech", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: modelDef.id,
            input: inputText,
            voice: voice ?? "troy",
            response_format: typeof payload.response_format === "string" ? payload.response_format : "wav",
          }),
        });
      } else {
        const googleBody = buildGoogleTtsPayload(inputText, voice && voice !== "alloy" ? voice : "Kore");
        upstreamRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            modelDef.id
          )}:generateContent`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify(googleBody),
          }
        );
      }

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

        if (classified.shouldFallback) {
          continue;
        }
        return new Response(errBody, {
          status: upstreamRes.status,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }

      const latencyMs = Math.max(0, (this.deps.timeProvider ?? Date.now)() - startedAt);
      let audioBytes: Uint8Array;
      let contentType: string;

      if (modelDef.provider === "groq") {
        audioBytes = new Uint8Array(await upstreamRes.arrayBuffer());
        contentType = upstreamRes.headers.get("content-type") ?? "audio/wav";
      } else {
        const json = (await upstreamRes.json()) as Parameters<typeof extractGoogleTtsAudioBytes>[0];
        const extracted = extractGoogleTtsAudioBytes(json);
        if (!extracted) {
          continue;
        }
        audioBytes = extracted.bytes;
        contentType = extracted.mimeType;
      }

      const audioSeconds = Math.max(1, Math.ceil(inputText.split(/\s+/).length / 3));
      const actualCu = calculateCu(modelDef, {
        promptTokens,
        completionTokens: 0,
        audioSeconds,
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
            requestId: `kc_tts_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            tenantId: authContext.tenantId,
            keyId: lease.keyId,
            provider: modelDef.provider,
            modelId: modelDef.id,
            promptTokens,
            completionTokens: 0,
            cachedTokens: 0,
            reasoningTokens: 0,
            costCu: actualCu,
            cu: actualCu,
            latencyMs,
            statusCode: 200,
            modality: "tts",
            audioSeconds,
          });
        }
        const authRepo = this.deps.getAuthTokensRepo?.(env);
        if (authRepo && actualCu > 0n) {
          await authRepo.recordSpend(authContext.token.id, authContext.tenantId, actualCu);
        }
      })();
      if (ctx) ctx.waitUntil(work);
      else await work;

      return new Response(audioBytes, {
        status: 200,
        headers: {
          "content-type": contentType,
          "x-kc-model-used": modelDef.id,
          "x-kc-provider": modelDef.provider,
          "x-kc-cu": actualCu.toString(),
        },
      });
    }

    throw new NoAvailableProviderError("No available TTS providers or keys");
  }
}
