import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_SESSION_QUOTA_LIMITS,
  type SessionQuotaLimits,
} from "@/core/resources/limits";
import {
  countActiveRunsForOwner,
  countRecentRunsForOwner,
  getCurrentUsageWindow,
} from "@/lib/database/usage";

export interface SessionQuotaCheckResult {
  allowed: boolean;
  metric?:
    | "maxActiveRunsPerOwner"
    | "maxRunsPerHour"
    | "maxModelAttemptsPerMinute"
    | "maxSearchRequestsPerMinute"
    | "maxWebpageReadsPerMinute";
  reason?: string;
}

export async function checkSessionRunCreationQuota(params: {
  client: SupabaseClient;
  ownerId: string;
  limits?: SessionQuotaLimits;
}): Promise<SessionQuotaCheckResult> {
  const { client, ownerId, limits = DEFAULT_SESSION_QUOTA_LIMITS } = params;

  const activeRuns = await countActiveRunsForOwner(client, ownerId);
  if (activeRuns >= limits.maxActiveRunsPerOwner) {
    return {
      allowed: false,
      metric: "maxActiveRunsPerOwner",
      reason: `Workspace active run limit reached (${activeRuns}/${limits.maxActiveRunsPerOwner}). Complete, pause, or stop an active run first.`,
    };
  }

  const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
  const recentRuns = await countRecentRunsForOwner(client, ownerId, oneHourAgo);
  if (recentRuns >= limits.maxRunsPerHour) {
    return {
      allowed: false,
      metric: "maxRunsPerHour",
      reason: `Workspace hourly run creation limit reached (${recentRuns}/${limits.maxRunsPerHour}).`,
    };
  }

  return { allowed: true };
}

export async function checkSessionRateWindowQuota(params: {
  client: SupabaseClient;
  ownerId: string;
  limits?: SessionQuotaLimits;
  requestedModelAttempts?: number;
  requestedSearches?: number;
  requestedWebpageReads?: number;
}): Promise<SessionQuotaCheckResult> {
  const {
    client,
    ownerId,
    limits = DEFAULT_SESSION_QUOTA_LIMITS,
    requestedModelAttempts = 0,
    requestedSearches = 0,
    requestedWebpageReads = 0,
  } = params;

  const currentWindow = await getCurrentUsageWindow(
    client,
    "owner_session",
    ownerId
  );
  if (!currentWindow) {
    return { allowed: true };
  }

  const sameMinute =
    Date.now() - new Date(currentWindow.window_start).getTime() < 60_000;
  if (!sameMinute) {
    return { allowed: true };
  }

  if (
    currentWindow.model_attempts + requestedModelAttempts >
    limits.maxModelAttemptsPerMinute
  ) {
    return {
      allowed: false,
      metric: "maxModelAttemptsPerMinute",
      reason: `Session model request quota reached (${currentWindow.model_attempts}/${limits.maxModelAttemptsPerMinute} per minute).`,
    };
  }

  if (
    currentWindow.search_requests + requestedSearches >
    limits.maxSearchRequestsPerMinute
  ) {
    return {
      allowed: false,
      metric: "maxSearchRequestsPerMinute",
      reason: `Session search quota reached (${currentWindow.search_requests}/${limits.maxSearchRequestsPerMinute} per minute).`,
    };
  }

  if (
    currentWindow.webpage_reads + requestedWebpageReads >
    limits.maxWebpageReadsPerMinute
  ) {
    return {
      allowed: false,
      metric: "maxWebpageReadsPerMinute",
      reason: `Session webpage extraction quota reached (${currentWindow.webpage_reads}/${limits.maxWebpageReadsPerMinute} per minute).`,
    };
  }

  return { allowed: true };
}
