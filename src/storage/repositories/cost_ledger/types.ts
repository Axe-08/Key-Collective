/**
 * Key Collective v2 — Cost Ledger Types, DTOs & Invariants
 *
 * Invariants (GEMINI.md Constitution):
 * - Strict mode TypeScript, no `any`.
 * - Fixed-Point CreditUnits: All costs in `int64` / `bigint` credit units (1 USD = 1,000,000 CU).
 *   Zero floating-point math for financials.
 * - Per-Tenant Isolation: Explicit `tenant_id` boundaries on all models.
 */

import type { ModelModality, ModelProvider } from "../../../types/models";

/**
 * CostLedgerEvent records the financial impact, Credit Units, and token telemetry of a request.
 * Enforces zero floating-point math using fixed-point credit units and bigints for CU.
 */
export interface CostLedgerEvent<TCost = bigint> {
  /** Unique event identifier */
  id: string;
  /** Request correlation ID */
  requestId: string;
  /** Tenant owning the transaction */
  tenantId: string;
  /** API key used */
  keyId: string;
  /** Provider invoked */
  provider: ModelProvider;
  /** Model invoked */
  modelId: string;
  /** Prompt / input tokens consumed */
  promptTokens: number;
  /** Completion / output tokens consumed */
  completionTokens: number;
  /** Cached tokens read from prompt cache */
  cachedTokens: number;
  /** Reasoning / thought tokens consumed */
  reasoningTokens: number;
  /** Total transaction cost in int64 credit units (deprecated, omitted in Phase 6) */
  costCu?: TCost;
  /** Total upstream latency in milliseconds */
  latencyMs: number;
  /** HTTP status code returned by upstream */
  statusCode: number;
  /** Creation timestamp */
  createdAt: string;
  /** Credit Units consumed */
  cu?: bigint;
  /** Whether token usage was estimated */
  usageEstimated?: number;
  /** Whether tokens were borrowed from community */
  borrowed?: number;
  /** Lender tenant ID if borrowed */
  lenderTenantId?: string | null;
  /** Request modality (chat, embedding, decision, stt, tts, live, agent) */
  modality?: ModelModality;
  /** Audio duration in seconds for STT/TTS/Live */
  audioSeconds?: number;
  /** Question count for Decision API */
  questionCount?: number;
}

/**
 * Input payload for recording a single transaction in the cost ledger.
 */
export interface CostLedgerEventInput {
  /** Optional event ID. If omitted, a cryptographically secure UUID is generated. */
  id?: string;
  /** Request correlation ID */
  requestId: string;
  /** Tenant ID initiating the request */
  tenantId: string;
  /** Key ID used for upstream dispatch */
  keyId: string;
  /** Model provider invoked */
  provider: ModelProvider | string;
  /** Model ID invoked */
  modelId: string;
  /** Number of prompt/input tokens */
  promptTokens?: number;
  /** Number of completion/output tokens */
  completionTokens?: number;
  /** Number of cached tokens read from cache */
  cachedTokens?: number;
  /** Number of reasoning/thought tokens */
  reasoningTokens?: number;
  /** Transaction cost in int64 credit units (deprecated, optional in Phase 6) */
  costCu?: bigint | number;
  /** Upstream latency in milliseconds */
  latencyMs?: number;
  /** HTTP status code returned by upstream */
  statusCode: number;
  /** ISO-8601 creation timestamp or Date instance (defaults to current time) */
  createdAt?: string | Date;
  /** Credit Units consumed (optional, calculated from tokens if omitted) */
  cu?: bigint | number;
  /** Whether usage was estimated (defaults to 0) */
  usageEstimated?: number;
  /** Whether request used borrowed community tokens (defaults to 0) */
  borrowed?: number;
  /** Lender tenant ID if borrowed */
  lenderTenantId?: string | null;
  /** Request modality (chat, embedding, decision, stt, tts, live, agent) */
  modality?: ModelModality;
  /** Audio duration in seconds for STT/TTS/Live */
  audioSeconds?: number;
  /** Question count for Decision API */
  questionCount?: number;
}

/**
 * Aggregated daily spend metrics for a specific tenant, day, provider, and model.
 * Conforms to D1 daily_spend_rollup & daily_cu_rollup schema.
 */
export interface DailySpendRollup<TCost = bigint> {
  /** Tenant ID owning the rollup */
  tenantId: string;
  /** Calendar date in ISO format YYYY-MM-DD */
  day: string;
  /** Model provider */
  provider: ModelProvider | string;
  /** Model ID */
  modelId: string;
  /** Total number of requests */
  totalRequests: number;
  /** Total tokens processed (prompt + completion + reasoning) */
  totalTokens: number;
  /** Total financial spend in int64 credit units (deprecated) */
  totalCostCu?: TCost;
  /** Total Credit Units */
  totalCu: bigint;
}

/**
 * Dedicated interface for Daily Credit Units rollup.
 */
export interface DailyCuRollup {
  tenantId: string;
  day: string;
  provider: ModelProvider | string;
  modelId: string;
  totalRequests: number;
  totalTokens: number;
  totalCu: bigint;
}

/**
 * Input payload for updating or incrementing a daily spend rollup.
 */
export interface DailySpendRollupInput {
  tenantId: string;
  day: string | Date;
  provider: ModelProvider | string;
  modelId: string;
  /** Requests delta to increment (defaults to 1) */
  requestsDelta?: number;
  /** Tokens delta to increment (defaults to 0) */
  tokensDelta?: number;
  /** Cost delta in int64 credit units to increment (deprecated, optional) */
  costCuDelta?: bigint | number;
  /** CU delta to increment */
  cuDelta?: bigint | number;
}

/**
 * Query filtering and pagination options for cost ledger event queries.
 */
export interface ListCostEventsOptions {
  /** Filter events created on or after this timestamp */
  since?: string | Date;
  /** Filter events created on or before this timestamp */
  until?: string | Date;
  /** Filter by model provider */
  provider?: string;
  /** Filter by model ID */
  modelId?: string;
  /** Filter by API key ID */
  keyId?: string;
  /** Maximum number of records to return (default 100, max 1000) */
  limit?: number;
  /** Number of records to skip for pagination */
  offset?: number;
  /** Sort order by created_at timestamp (default "DESC") */
  order?: "ASC" | "DESC";
}

/**
 * Query filtering options for daily spend rollup queries.
 */
export interface ListDailyRollupsOptions {
  /** Filter rollups on or after this date (YYYY-MM-DD) */
  startDate?: string | Date;
  /** Filter rollups on or before this date (YYYY-MM-DD) */
  endDate?: string | Date;
  /** Filter by model provider */
  provider?: string;
  /** Filter by model ID */
  modelId?: string;
  /** Maximum records to return */
  limit?: number;
  /** Offset for pagination */
  offset?: number;
  /** Sort order by day (default "DESC") */
  order?: "ASC" | "DESC";
}

/**
 * Aggregated summary of tenant spending across a timeframe.
 */
export interface TenantSpendSummary {
  tenantId: string;
  totalCostCu?: bigint;
  totalRequests: number;
  totalTokens: number;
  totalCu: bigint;
  periodStart?: string;
  periodEnd?: string;
}

/**
 * Internal interface representing raw database row from `cost_ledger`.
 */
export interface CostLedgerDbRow {
  id: string;
  request_id: string;
  tenant_id: string;
  key_id: string;
  provider: string;
  model_id: string;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  cost_amount?: number | string | bigint | null;
  latency_ms: number;
  status_code: number;
  created_at: string;
  cu?: number | string | bigint | null;
  usage_estimated?: number | null;
  borrowed?: number | null;
  lender_tenant_id?: string | null;
}

/**
 * Internal interface representing raw database row from `daily_spend_rollup`.
 */
export interface DailySpendRollupDbRow {
  tenant_id: string;
  day: string;
  provider: string;
  model_id: string;
  total_requests: number;
  total_tokens: number;
  total_cost_amount?: number | string | bigint | null;
  total_cu?: number | string | bigint | null;
}

/**
 * Internal interface representing SQL aggregation results.
 */
export interface AggregateDbRow {
  total_cost?: number | string | bigint | null;
  total_requests?: number | string | null;
  total_tokens?: number | string | null;
  total_cu?: number | string | bigint | null;
  count?: number | string | null;
}

/**
 * Internal interface representing daily reconciliation grouping rows.
 */
export interface ReconcileRollupDbRow {
  provider: string;
  model_id: string;
  total_requests: number;
  total_tokens: number;
  total_cost_amount?: number | string | bigint | null;
  total_cu?: number | string | bigint | null;
}
