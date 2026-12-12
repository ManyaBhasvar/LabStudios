import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DatabaseError, sanitizeDatabaseError } from "@/lib/database/errors";

export const REQUIRED_TABLES = [
  "agents",
  "runs",
  "run_steps",
  "run_events",
  "checkpoints",
  "evidence",
  "artifacts",
  "approvals",
] as const;

export interface InfrastructureHealthResult {
  status: "healthy" | "unhealthy";
  database: "connected" | "unavailable" | "misconfigured";
  schema: "ready" | "incomplete" | "unknown";
  checkedAt: string;
}

const DEFAULT_HEALTH_TIMEOUT_MS = 4000;

async function withTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new DatabaseError("TIMEOUT", "Database health check timed out.", 504));
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve(promise), timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function checkInfrastructureHealth(options?: {
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
}): Promise<InfrastructureHealthResult> {
  const checkedAt = new Date().toISOString();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;

  let client: ReturnType<typeof createServerSupabaseClient>;
  try {
    client = createServerSupabaseClient(options?.env);
  } catch {
    return {
      status: "unhealthy",
      database: "misconfigured",
      schema: "unknown",
      checkedAt,
    };
  }

  try {
    const checks = await withTimeout(
      Promise.all(
        REQUIRED_TABLES.map((table) =>
          client
            .from(table)
            .select("*", { count: "exact", head: true })
            .limit(1)
        )
      ),
      timeoutMs
    );

    const anyFailed = checks.some((result) => result.error !== null);
    if (anyFailed) {
      return {
        status: "unhealthy",
        database: "connected",
        schema: "incomplete",
        checkedAt,
      };
    }

    return {
      status: "healthy",
      database: "connected",
      schema: "ready",
      checkedAt,
    };
  } catch (error) {
    const safeErr = sanitizeDatabaseError(error);
    return {
      status: "unhealthy",
      database:
        safeErr.code === "CONFIGURATION_ERROR" ? "misconfigured" : "unavailable",
      schema: "unknown",
      checkedAt,
    };
  }
}
