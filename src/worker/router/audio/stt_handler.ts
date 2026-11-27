/**
 * Key Collective v2 — Speech-to-Text Handler (`POST /v1/audio/transcriptions`)
 *
 * Implements `FR-35`, `TC-V45-18`, `TC-V45-21` (`T-M4.4.2`):
 * - Pre-buffer `Content-Length` check (`> MAX_AUDIO_UPLOAD_BYTES` -> HTTP 413).
 * - Groq Whisper primary -> Google `gemini-3.5-transcribe` (`inlineData`) fallback.
 * - Settles `audioSeconds` CU with `modality: "stt"`.
 */

import { LeaseOrchestrator } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { classifyUpstreamResponse } from "../../../proxy/upstream/classify";
import {
  buildGoogleSttPayload,
  normalizeGoogleSttResponse,
} from "../../../proxy/adapters/stt";
import { NoAvailableProviderError } from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";

export const MAX_AUDIO_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

export interface SttHandlerDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
}

const STT_CASCADE = ["whisper-large-v3-turbo", "whisper-large-v3", "gemini-3.5-transcribe"];

export class SttHandler {
  private readonly deps: SttHandlerDeps;
  private readonly orchestrator: LeaseOrchestrator;

  constructor(deps: SttHandlerDeps) {
    this.deps = deps;
    this.orchestrator = deps.leaseOrchestrator ?? new LeaseOrchestrator();
  }

  public async handle(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContextLike | undefined,
    authContext: AuthenticatedContext
  ): Promise<Response> {
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = parseInt(contentLengthHeader, 10);
      if (!Number.isNaN(declaredBytes) && declaredBytes > MAX_AUDIO_UPLOAD_BYTES) {
        return Response.json(
          {
            error: {
              message: `Audio payload exceeds ${MAX_AUDIO_UPLOAD_BYTES} bytes limit`,
              type: "invalid_request_error",
              code: "payload_too_large",
            },
          },
          { status: 413 }
        );
      }
    }

    const formData = await request.formData();
    const fileEntry = formData.get("file");
    if (!fileEntry || typeof fileEntry === "string") {
      return Response.json(
        { error: { message: "Missing 'file' field in multipart upload", type: "invalid_request_error" } },
        { status: 400 }
      );
    }

    const fileBlob = fileEntry as Blob;
    const audioBuffer = new Uint8Array(await fileBlob.arrayBuffer());
    if (audioBuffer.byteLength > MAX_AUDIO_UPLOAD_BYTES) {
      return Response.json(
        { error: { message: "Audio payload exceeds 25 MiB limit", code: "payload_too_large" } },
        { status: 413 }
      );
    }

    const requestedModel = String(formData.get("model") ?? "whisper-large-v3-turbo").trim();
    const language = formData.get("language") ? String(formData.get("language")) : undefined;
    const prompt = formData.get("prompt") ? String(formData.get("prompt")) : undefined;
    const mimeType = fileBlob.type || "audio/mpeg";
    const fileName = "name" in fileBlob && typeof fileBlob.name === "string" ? fileBlob.name : "audio.mp3";

    const candidates = [
      requestedModel,
      ...STT_CASCADE.filter((id) => id !== requestedModel),
    ];

    const startedAt = (this.deps.timeProvider ?? Date.now)();

    for (const candidateId of candidates) {
      const modelDef = this.deps.modelRegistry.resolveModel(candidateId);
      if (!modelDef || modelDef.modality !== "stt") continue;

      const lease = await this.orchestrator.acquire(modelDef.provider, {
        tenantId: authContext.tenantId,
        env,
        estimateCu: modelDef.cuBase ?? 4n,
        model: modelDef.id,
      });
      if (!lease) continue;

      const apiKey = await resolveLeasedKey(lease, env);
      let upstreamRes: Response;

      if (modelDef.provider === "groq") {
        const outForm = new FormData();
        outForm.append("file", new Blob([audioBuffer], { type: mimeType }), fileName);
        outForm.append("model", modelDef.id);
        if (language) outForm.append("language", language);
        if (prompt) outForm.append("prompt", prompt);

        upstreamRes = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}` },
          body: outForm,
        });
      } else {
        const googleBody = buildGoogleSttPayload(audioBuffer, mimeType, language, prompt);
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
          // Keep string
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
      const rawJson = (await upstreamRes.json()) as Record<string, unknown>;
      const normalized =
        modelDef.provider === "groq"
          ? rawJson
          : normalizeGoogleSttResponse(
              rawJson as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
            );

      const audioSeconds =
        typeof rawJson.duration === "number"
          ? Math.max(1, Math.ceil(rawJson.duration))
          : Math.max(1, Math.ceil(audioBuffer.byteLength / 16_000));

      const actualCu = calculateCu(modelDef, {
        promptTokens: 0,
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
            requestId: `kc_stt_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
            tenantId: authContext.tenantId,
            keyId: lease.keyId,
            provider: modelDef.provider,
            modelId: modelDef.id,
            promptTokens: 0,
            completionTokens: 0,
            cachedTokens: 0,
            reasoningTokens: 0,
            costCu: actualCu,
            cu: actualCu,
            latencyMs,
            statusCode: 200,
            modality: "stt",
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

      return Response.json(normalized, {
        status: 200,
        headers: {
          "x-kc-model-used": modelDef.id,
          "x-kc-provider": modelDef.provider,
          "x-kc-cu": actualCu.toString(),
        },
      });
    }

    throw new NoAvailableProviderError("No available STT providers or keys");
  }
}
