/**
 * Key Collective v2 — Cloudflare-Native LLM Router
 * Cascade Router Subsystem: Fallback Escalation & Upstream Dispatcher
 *
 * Conforms to:
 * - LLD 2.3: Upstream execution, key acquisition, fallback escalation on error.
 * - Golden Test tc-01: Routes requests to provider keys with success 200 response and cost calculation.
 *
 * Invariants Enforced (GEMINI.md Constitution):
 * - TypeScript (strict mode, no `any`).
 * - Fixed-Point CreditUnits: All costs in int64 / bigint credit units. Zero floating-point math.
 * - Non-blocking hot path: Non-blocking KeyPool usage and telemetry recording.
 */

import type { RouteRequest } from "../../contracts/router";
import type { KeyPoolContract } from "../../contracts/key_pool";
import { calculateCu, type IModelRegistry } from "../registry/index";
import {
  classifyUpstreamError,
  type UpstreamClient,
  type UpstreamChatRequest,
} from "../../proxy/upstream/index";
import { evaluateFallbackCompatibility } from "../../proxy/adapters/compatibility";
import type { ModelDef } from "../../types/models";
import {
  DomainError,
  DemoUnavailableError,
  EyeForEyeError,
  isEyeForEyeError,
  QuotaJailError,
  isQuotaJailError,
  UnsupportedFallbackCapabilityError,
  ProviderUnavailableError,
  FallbackExhaustedError,
  NoCapacityError,
  ProviderRoutingError,
  type FallbackAttempt,
} from "../../errors";
import type {
  Lease,
  LeaseAcquireContext,
  LeaseProvider,
} from "../leases/orchestrator";
import type {
  CascadeRouteRequest,
  CascadeRouteResponse,
  CascadeRouterOptions,
} from "./types";
import { resolveLeasedKey } from "../../worker/router/core/key_resolver";
import { Logger } from "../../utils/logger";

/**
 * Execution context required to run cascade routing with fallbacks.
 */
export interface FallbackExecutionContext {
  registry: IModelRegistry;
  upstreamClient: UpstreamClient;
  keyPool?: KeyPoolContract;
  leaseProvider?: LeaseProvider;
  leaseContext?: LeaseAcquireContext;
  useLeases?: boolean;
  maxFallbacks: number;
  options: CascadeRouterOptions;
}

/**
 * Executes multi-model cascade routing across ordered candidate models.
 * Automatically acquires credentials from KeyPool (legacy) or LeaseProvider (leases),
 * executes upstream chat calls, and escalates to fallback candidates if errors arise.
 *
 * @param request Inbound route request
 * @param candidates Non-empty ordered array of candidate models
 * @param context Dependencies and configuration for fallback execution
 * @returns Detailed route response upon success
 * @throws FallbackExhaustedError (HTTP 502) if all candidates fail
 */
export async function executeCascadeRouting(
  request: RouteRequest | CascadeRouteRequest,
  candidates: ModelDef[],
  context: FallbackExecutionContext
): Promise<CascadeRouteResponse> {
  const reqOptions = request as CascadeRouteRequest;
  const maxFallbacks = reqOptions.maxFallbacks ?? context.maxFallbacks;
  const useLeases = Boolean(
    context.useLeases && (context.leaseProvider ?? context.options.leaseProvider)
  );
  const leaseProvider = context.leaseProvider ?? context.options.leaseProvider;

  // On the lease path, allow scanning across all candidate models so if the cheapest provider
  // has 0 keys (e.g. a Groq-only tenant calling `auto` when 6 Gemini models sort cheaper),
  // we skip the empty provider and reach the tenant's Groq model without exhausting early.
  const candidatesToTry = useLeases
    ? candidates
    : candidates.slice(0, 1 + maxFallbacks);

  const attempts: FallbackAttempt[] = [];
  const emptyProviders = new Set<string>();
  let lastQuotaJailError: QuotaJailError | null = null;
  let upstreamAttempts = 0;
  const maxUpstreamAttempts = 1 + maxFallbacks;

  // 1. Iterate through candidates with fallback escalation
  for (let i = 0; i < candidatesToTry.length; i++) {
    if (useLeases && upstreamAttempts >= maxUpstreamAttempts) {
      break;
    }

    const candidate = candidatesToTry[i];
    const nextCandidate = candidatesToTry[i + 1];

    // Check external abort signal
    if (reqOptions.signal?.aborted) {
      throw new DOMException("Request was aborted", "AbortError");
    }

    // On the lease path, if a provider already returned null lease (no keys available),
    // skip remaining models of that same provider without re-querying the DOs.
    if (useLeases && emptyProviders.has(candidate.provider)) {
      continue;
    }

    if (i > 0) {
      const msgJson = JSON.stringify(reqOptions.messages ?? "");
      const hasPdfOrVideo = /data:(application\/pdf|video\/)/i.test(msgJson);
      const hasAudio = /data:audio\//i.test(msgJson);
      const hasImages = /data:image\/|image_url/i.test(msgJson) && !hasPdfOrVideo;
      const estimatedTokens =
        reqOptions.estimatedPromptTokens ?? Math.max(1, Math.ceil(msgJson.length / 4));
      const compatProfile = {
        estimatedTokens,
        hasPdfOrVideo,
        hasAudio,
        hasImages,
        requiresTools: Array.isArray(reqOptions.tools) && reqOptions.tools.length > 0,
        requiresJsonSchema: false,
        strictMode: false,
        sourceProvider: candidatesToTry[0]?.provider,
      };
      const compat = evaluateFallbackCompatibility(compatProfile, candidate);
      if (!compat.compatible) {
        const hasLaterCompatible = candidatesToTry.slice(i + 1).some((later) =>
          evaluateFallbackCompatibility(compatProfile, later).compatible
        );
        if (!hasLaterCompatible) {
          throw new UnsupportedFallbackCapabilityError(compat.detail, {
            reason: compat.reason,
            targetModel: candidate.id,
            targetProvider: candidate.provider,
          });
        }
        continue;
      }
    }

    let apiKey = reqOptions.apiKey;
    let keyId: string | undefined;
    let activeLease: Lease | undefined;
    let activeLeaseCtx: LeaseAcquireContext | undefined;

    if (useLeases && leaseProvider && !apiKey) {
      const estTokens = BigInt(Math.max(0, reqOptions.estimatedPromptTokens ?? 0));
      const estCu =
        (candidate.cuBase ?? 10n) +
        ((estTokens + 999n) / 1000n) * (candidate.cuInPer1k ?? 1n);

      activeLeaseCtx = reqOptions.leaseContext ??
        context.leaseContext ??
        context.options.leaseContext ?? {
          tenantId: reqOptions.tenantId ?? "default",
          env: {},
          estimateCu: estCu,
        };
      if (activeLeaseCtx.estimateCu === undefined) {
        activeLeaseCtx = { ...activeLeaseCtx, estimateCu: estCu };
      }

      try {
        const lease = await leaseProvider.acquire(candidate.provider, activeLeaseCtx);
        if (!lease) {
          emptyProviders.add(candidate.provider);
          const attempt: FallbackAttempt = {
            provider: candidate.provider,
            modelId: candidate.id,
            error: `No lease available for provider '${candidate.provider}'`,
          };
          attempts.push(attempt);
          context.options.onFallback?.(attempt, nextCandidate);
          continue;
        }
        activeLease = lease;
        keyId = lease.keyId;
        apiKey = lease.keyId;

        if (activeLeaseCtx?.env?.DB && lease.keyId.startsWith("key_")) {
          try {
            apiKey = await resolveLeasedKey(
              lease,
              activeLeaseCtx.env,
              context.options.masterKey
            );
          } catch (decryptErr) {
            await leaseProvider.settle(lease, "key_invalid", activeLeaseCtx);
            const attempt: FallbackAttempt = {
              provider: candidate.provider,
              modelId: candidate.id,
              error: `Key decryption failed: ${decryptErr instanceof Error ? decryptErr.message : String(decryptErr)}`,
            };
            attempts.push(attempt);
            context.options.onFallback?.(attempt, nextCandidate);
            continue;
          }
        }
      } catch (leaseErr) {
        const isProvUnavailable =
          leaseErr instanceof ProviderUnavailableError ||
          (typeof leaseErr === "object" &&
            leaseErr !== null &&
            (leaseErr as Record<string, unknown>).name === "ProviderUnavailableError");
        const isEyeForEye = isEyeForEyeError(leaseErr);
        const isQuotaJail = isQuotaJailError(leaseErr);
        if (isQuotaJail) {
          lastQuotaJailError = leaseErr;
          emptyProviders.add(candidate.provider);
        }
        const errMsg = isProvUnavailable
          ? "provider_unavailable"
          : isEyeForEye
          ? "eye_for_eye"
          : isQuotaJail
          ? "quota_jail"
          : leaseErr instanceof Error
          ? leaseErr.message
          : String(leaseErr);
        const attempt: FallbackAttempt = {
          provider: candidate.provider,
          modelId: candidate.id,
          error:
            isProvUnavailable || isEyeForEye || isQuotaJail
              ? errMsg
              : `Lease acquisition failed: ${errMsg}`,
        };
        attempts.push(attempt);
        context.options.onFallback?.(attempt, nextCandidate);
        continue;
      }
    } else if (!apiKey && context.keyPool) {
      // 3. Legacy path: Acquire key from KeyPool if available and no explicit key supplied
      try {
        keyId = await context.keyPool.getKey(candidate.provider);
        apiKey = keyId;
      } catch (keyErr) {
        const errMsg = keyErr instanceof Error ? keyErr.message : String(keyErr);
        const attempt: FallbackAttempt = {
          provider: candidate.provider,
          modelId: candidate.id,
          error: `Key acquisition failed: ${errMsg}`,
        };
        attempts.push(attempt);
        context.options.onFallback?.(attempt, nextCandidate);
        continue; // Escalate immediately to next candidate model
      }
    }

    upstreamAttempts += 1;

    // 4. Construct upstream chat request
    const maxTokens =
      reqOptions.maxTokens ??
      reqOptions.max_tokens ??
      reqOptions.max_completion_tokens ??
      context.options.defaultMaxTokens;

    const rawExtraBodyParams: Record<string, unknown> = {
      ...context.options.extraBodyParams,
      ...reqOptions.extraBodyParams,
      ...(reqOptions.tools ? { tools: reqOptions.tools } : {}),
      ...(reqOptions.functions ? { functions: reqOptions.functions } : {}),
      ...(reqOptions.tool_choice ? { tool_choice: reqOptions.tool_choice } : {}),
      ...(reqOptions.function_call ? { function_call: reqOptions.function_call } : {}),
      ...(reqOptions.response_format
        ? { response_format: reqOptions.response_format }
        : {}),
    };
    // Prevent raw body.messages in extraBodyParams from overriding sanitizedMessages below.
    delete rawExtraBodyParams.messages;

    // Gemini 3/4 reject reasoning_effort="none"; strip it rather than tripping upstream keys.
    if (
      candidate.provider === "google" &&
      /^gemini-[34]\b/.test(candidate.id) &&
      rawExtraBodyParams.reasoning_effort === "none"
    ) {
      delete rawExtraBodyParams.reasoning_effort;
    }

    // Strip Google-only extra_content.google metadata (e.g., thought_signature) when falling back to non-Google providers.
    const sanitizedMessages =
      candidate.provider === "google"
        ? request.messages
        : request.messages.map((msg) => {
            if (!msg || typeof msg !== "object" || !Array.isArray((msg as { tool_calls?: unknown }).tool_calls)) {
              return msg;
            }
            const msgRec = msg as Record<string, unknown>;
            const toolCalls = (msgRec.tool_calls as Array<Record<string, unknown>>).map((tc) => {
              if (!tc || typeof tc !== "object" || !("extra_content" in tc)) {
                return tc;
              }
              const ec = tc.extra_content;
              if (ec && typeof ec === "object" && "google" in (ec as Record<string, unknown>)) {
                const restEc = { ...(ec as Record<string, unknown>) };
                delete restEc.google;
                const nextTc = { ...tc };
                if (Object.keys(restEc).length === 0) {
                  delete nextTc.extra_content;
                } else {
                  nextTc.extra_content = restEc;
                }
                return nextTc;
              }
              return tc;
            });
            return { ...msgRec, tool_calls: toolCalls } as typeof msg;
          });

    const chatRequest: UpstreamChatRequest = {
      provider: candidate.provider,
      model: candidate.id,
      messages: sanitizedMessages,
      stream: request.stream,
      apiKey,
      keyId,
      recordPoolUsage: !useLeases,
      temperature: reqOptions.temperature ?? context.options.defaultTemperature,
      maxTokens,
      headers: reqOptions.headers,
      timeoutMs: reqOptions.timeoutMs,
      extraBodyParams: rawExtraBodyParams,
    };

    // 5. Execute call via UpstreamClient
    try {
      const chatRes = await context.upstreamClient.chat(chatRequest);

      // 6. Cost in credit units (deprecated, defaults to 0n)
      const costCu = chatRes.costCu ?? 0n;

      if (useLeases && activeLease && activeLeaseCtx && leaseProvider) {
        // For non-streaming requests, settle immediately (idempotent if also settled in postWork)
        if (!request.stream) {
          const actualCu = chatRes.usage
            ? calculateCu(candidate, chatRes.usage)
            : (candidate.cuBase ?? 10n);
          await leaseProvider.settle(activeLease, "ok", activeLeaseCtx, actualCu);
        }
      } else if (context.keyPool && keyId) {
        // 7. Legacy: Record KeyPool usage (non-blocking hot path)
        if (costCu > 0n) {
          await context.keyPool.recordUsage(keyId, costCu).catch(() => {});
        }
      }

      // 8. Build success response
      const successResponse: CascadeRouteResponse = {
        content: chatRes.content,
        costCu,
        model: candidate.id,
        provider: candidate.provider,
        modelDef: candidate,
        attempts,
        usage: chatRes.usage,
        response: chatRes.response,
        isSelfKey: activeLease ? activeLease.source !== "borrowed" : false,
        lease: activeLease,
        leaseContext: activeLeaseCtx,
        keyId: activeLease?.keyId ?? keyId,
      };

      context.options.onSuccess?.(successResponse);
      return successResponse;
    } catch (upstreamErr) {
      // Respect external cancellation without fallback loop
      if (
        upstreamErr instanceof Error &&
        (upstreamErr.name === "AbortError" || reqOptions.signal?.aborted)
      ) {
        throw upstreamErr;
      }

      const classification = classifyUpstreamError(upstreamErr);

      if (classification.outcome === "model_unavailable") {
        new Logger({ traceId: "cascade-fallback", tenantId: reqOptions.tenantId ?? "unknown" }).warn(
          "upstream model unavailable; falling back to next candidate",
          {
            outcome: "model_unavailable",
            provider: candidate.provider,
            modelId: candidate.id,
            keyId: activeLease?.keyId ?? keyId,
            nextModelId: nextCandidate?.id,
          }
        );
      }

      if (useLeases && activeLease && activeLeaseCtx && leaseProvider) {
        const relativeDurationMs =
          classification.retryAfterSeconds !== undefined
            ? classification.retryAfterSeconds * 1000
            : undefined;
        await leaseProvider
          .settle(activeLease, classification.outcome, activeLeaseCtx, 0n, relativeDurationMs)
          .catch(() => {});
      }

      if (!classification.shouldFallback) {
        if (upstreamErr instanceof DomainError && upstreamErr.statusCode === 400) {
          throw upstreamErr;
        }
        throw new ProviderRoutingError(candidate.provider, "Upstream unavailable", {
          modelId: candidate.id,
          upstreamStatusCode: 400,
          statusCode: 400,
        });
      }

      const errMsg =
        upstreamErr instanceof Error ? upstreamErr.message : String(upstreamErr);

      const attempt: FallbackAttempt = {
        provider: candidate.provider,
        modelId: candidate.id,
        error: errMsg,
      };
      attempts.push(attempt);
      context.options.onFallback?.(attempt, nextCandidate);

      // Loop continues to attempt nextCandidate
    }
  }

  // 9. All candidate routes exhausted
  if (reqOptions.tenantId === "sys_demo") {
    throw new DemoUnavailableError();
  }
  if (
    lastQuotaJailError &&
    attempts.every(
      (a) =>
        a.error === "quota_jail" ||
        a.error.includes("quota_jail") ||
        a.error.startsWith("No lease available")
    )
  ) {
    throw lastQuotaJailError;
  }
  const eyeAttempt = attempts.find(
    (a) => a.error === "eye_for_eye" || a.error.includes("eye_for_eye")
  );
  if (
    eyeAttempt &&
    attempts.every(
      (a) =>
        a.error === "eye_for_eye" ||
        a.error.includes("eye_for_eye") ||
        a.error.startsWith("No lease available")
    )
  ) {
    throw new EyeForEyeError(eyeAttempt.provider);
  }
  const provUnavailableAttempt = attempts.find(
    (a) =>
      a.error === "provider_unavailable" ||
      a.error.includes("provider_unavailable")
  );
  if (
    provUnavailableAttempt &&
    attempts.every(
      (a) =>
        a.error === "provider_unavailable" ||
        a.error.includes("provider_unavailable") ||
        a.error.startsWith("No lease available")
    )
  ) {
    throw new ProviderUnavailableError(provUnavailableAttempt.provider);
  }
  // QA-08: no upstream was reached because no candidate had a key to lease. That is a
  // capacity condition (503, retry later), not an upstream or internal failure.
  if (
    attempts.length > 0 &&
    attempts.every((a) => a.error.startsWith("No lease available"))
  ) {
    throw new NoCapacityError(attempts);
  }
  throw new FallbackExhaustedError(
    attempts,
    `Cascade routing exhausted all ${attempts.length} candidate route(s) without success`
  );
}
