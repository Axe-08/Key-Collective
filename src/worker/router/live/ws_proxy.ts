/**
 * Key Collective v4.5 — Live API WebSocket Proxy (T-M6.1.3, TC-V45-24)
 *
 * Bridges client WebSocket connections on GET /v1beta/live to Google's
 * BidiGenerateContent / BidiGenerateMusic endpoints with hidden x-goog-api-key
 * injection, usageMetadata accumulation, and single disconnect CU settlement.
 */

import { LeaseOrchestrator } from "../../../router/leases/orchestrator";
import { calculateCu, type IModelRegistry } from "../../../router/registry";
import { ModelNotFoundError, NoAvailableProviderError } from "../../../errors/routing_errors";
import type { CostLedgerRepository } from "../../../storage/repositories/cost_ledger";
import type { AuthTokensRepository } from "../../../storage/repositories/auth_tokens";
import type { AuthenticatedContext, WorkerEnv } from "../../auth/types";
import type { ExecutionContextLike } from "../../telemetry_emitter";
import { resolveLeasedKey } from "../core/key_resolver";

export interface LiveWebSocketDeps {
  modelRegistry: IModelRegistry;
  getCostLedgerRepo?: (env: WorkerEnv) => CostLedgerRepository | undefined;
  getAuthTokensRepo?: (env: WorkerEnv) => AuthTokensRepository | undefined;
  leaseOrchestrator?: LeaseOrchestrator;
  timeProvider?: () => number;
  connectUpstream?: (url: string, headers: HeadersInit) => Promise<WebSocket | null>;
}

const LIVE_WS_BASE =
  "https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService";

async function defaultConnectUpstream(url: string, headers: HeadersInit): Promise<WebSocket | null> {
  const reqHeaders = new Headers(headers);
  reqHeaders.set("Upgrade", "websocket");
  const resp = await fetch(url, { headers: reqHeaders });
  return resp.webSocket ?? null;
}

export async function handleLiveWebSocketUpgrade(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContextLike | undefined,
  authContext: AuthenticatedContext,
  deps: LiveWebSocketDeps
): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return Response.json(
      {
        error: {
          code: 426,
          message: "Expected Upgrade: websocket",
          status: "UPGRADE_REQUIRED",
        },
      },
      {
        status: 426,
        headers: { Upgrade: "websocket" },
      }
    );
  }

  const url = new URL(request.url);
  const requestedModel = (url.searchParams.get("model") ?? "gemini-3.8-live").trim();
  const modelDef = deps.modelRegistry.resolveModel(requestedModel);
  if (!modelDef || modelDef.provider !== "google") {
    throw new ModelNotFoundError(requestedModel);
  }

  const orchestrator = deps.leaseOrchestrator ?? new LeaseOrchestrator();
  const estCu = calculateCu(modelDef, { promptTokens: 256, completionTokens: 0 });
  const lease = await orchestrator.acquire("google", {
    tenantId: authContext.tenantId,
    env,
    estimateCu: estCu,
    model: modelDef.id,
  });
  if (!lease) {
    throw new NoAvailableProviderError(`No available Google API keys for '${modelDef.id}'`);
  }

  const apiKey = await resolveLeasedKey(lease, env);
  const serviceMethod =
    modelDef.id === "lyria-realtime-exp" ? "BidiGenerateMusic" : "BidiGenerateContent";
  const upstreamUrl = `${LIVE_WS_BASE}.${serviceMethod}`;
  const connect = deps.connectUpstream ?? defaultConnectUpstream;

  const startedAt = (deps.timeProvider ?? Date.now)();
  const upstreamWs = await connect(upstreamUrl, {
    "x-goog-api-key": apiKey,
  });

  if (!upstreamWs) {
    await orchestrator.settle(
      lease,
      "upstream_error",
      { tenantId: authContext.tenantId, env, model: modelDef.id },
      0n
    );
    return Response.json(
      { error: { code: 502, message: "Upstream WebSocket handshake failed", status: "BAD_GATEWAY" } },
      { status: 502 }
    );
  }

  const pair = new WebSocketPair();
  const [clientWs, serverWs] = Object.values(pair);

  serverWs.accept();
  if (!deps.connectUpstream) {
    upstreamWs.accept();
  }

  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  let settled = false;

  const finalizeSession = async () => {
    if (settled) return;
    settled = true;

    const now = (deps.timeProvider ?? Date.now)();
    const latencyMs = Math.max(0, now - startedAt);
    const actualPrompt = Math.max(1, promptTokens);
    const cuUsed = calculateCu(modelDef, {
      promptTokens: actualPrompt,
      completionTokens,
      cachedTokens,
    });

    await orchestrator.settle(
      lease,
      "ok",
      { tenantId: authContext.tenantId, env, model: modelDef.id },
      cuUsed
    );

    const ledgerRepo = deps.getCostLedgerRepo?.(env);
    if (ledgerRepo) {
      await ledgerRepo.recordEvent({
        id: crypto.randomUUID(),
        requestId: lease.leaseId,
        tenantId: authContext.tenantId,
        keyId: lease.keyId,
        provider: "google",
        modelId: modelDef.id,
        modality: "live",
        promptTokens: actualPrompt,
        completionTokens,
        cachedTokens,
        reasoningTokens: 0,
        audioSeconds: 0,
        questionCount: 0,
        cu: cuUsed,
        borrowed: lease.source === "borrowed" ? 1 : 0,
        lenderTenantId: lease.ownerTenantId,
        statusCode: 200,
        latencyMs,
        createdAt: new Date(now).toISOString(),
      });
    }
  };

  const scheduleFinalize = () => {
    const p = finalizeSession();
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(p);
    }
  };

  serverWs.addEventListener("message", (event) => {
    try {
      upstreamWs.send(event.data);
    } catch {
      // Upstream already closed
    }
  });

  upstreamWs.addEventListener("message", (event) => {
    if (typeof event.data === "string") {
      try {
        const frame = JSON.parse(event.data) as {
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            cachedContentTokenCount?: number;
          };
        };
        if (frame.usageMetadata) {
          if (typeof frame.usageMetadata.promptTokenCount === "number") {
            promptTokens = Math.max(promptTokens, frame.usageMetadata.promptTokenCount);
          }
          if (typeof frame.usageMetadata.candidatesTokenCount === "number") {
            completionTokens = Math.max(
              completionTokens,
              frame.usageMetadata.candidatesTokenCount
            );
          }
          if (typeof frame.usageMetadata.cachedContentTokenCount === "number") {
            cachedTokens = Math.max(cachedTokens, frame.usageMetadata.cachedContentTokenCount);
          }
        }
      } catch {
        // Non-JSON text frame; relay as-is
      }
    }
    try {
      serverWs.send(event.data);
    } catch {
      // Client already closed
    }
  });

  serverWs.addEventListener("close", (event) => {
    try {
      upstreamWs.close(event.code || 1000, event.reason || "client closed");
    } catch {
      // Ignore close errors
    }
    scheduleFinalize();
  });

  upstreamWs.addEventListener("close", (event) => {
    try {
      serverWs.close(event.code || 1000, event.reason || "upstream closed");
    } catch {
      // Ignore close errors
    }
    scheduleFinalize();
  });

  return new Response(null, { status: 101, webSocket: clientWs });
}
