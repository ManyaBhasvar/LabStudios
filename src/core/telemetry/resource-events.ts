import { buildRunEvent, type PendingRunEvent } from "@/core/telemetry/events";

export function buildResourceReservedEvent(params: {
  operationKey: string;
  operationType: string;
  modelAttempts: number;
  toolAttempts: number;
  searches: number;
  webpageReads: number;
}): PendingRunEvent {
  return buildRunEvent(
    "resource_reserved",
    `Reserved capacity for "${params.operationKey}" (${params.operationType}).`,
    { ...params }
  );
}

export function buildResourceUsageRecordedEvent(params: {
  operationKey: string;
  modelAttemptsUsed: number;
  toolAttemptsUsed: number;
  totalTokens: number;
}): PendingRunEvent {
  return buildRunEvent(
    "resource_usage_recorded",
    `Recorded verified usage for "${params.operationKey}".`,
    { ...params }
  );
}

export function buildResourceUsageUncertainEvent(params: {
  operationKey: string;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("resource_usage_uncertain", params.reason, {
    operationKey: params.operationKey,
  });
}

export function buildResourceWarningEvent(params: {
  metric: string;
  current: number;
  limit: number;
  reason: string;
}): PendingRunEvent {
  return buildRunEvent("resource_warning", params.reason, {
    metric: params.metric,
    current: params.current,
    limit: params.limit,
  });
}

export function buildQuotaExceededEvent(params: {
  scope: "run" | "session" | "global";
  metric: string;
  reason: string;
}): PendingRunEvent {
  const eventType =
    params.scope === "session"
      ? "session_quota_exceeded"
      : params.scope === "global"
        ? "global_capacity_exceeded"
        : "budget_exceeded";

  return buildRunEvent(eventType, params.reason, {
    scope: params.scope,
    metric: params.metric,
  });
}
