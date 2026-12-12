import { ToolError, normalizeToolError } from "@/tools/errors";
import type { ToolRiskLevel } from "@/tools/types";

export const DEFAULT_TOOL_TIMEOUT_MS = 20_000;
export const MIN_TOOL_TIMEOUT_MS = 100;
export const MAX_TOOL_TIMEOUT_MS = 60_000;

export interface ToolResilienceOptions {
  toolId: string;
  invocationId: string;
  riskLevel: ToolRiskLevel;
  timeoutMs?: number;
  callerSignal?: AbortSignal;
  baseBackoffMs?: number;
  randomFn?: () => number;
  onAttempt?: (attempt: number) => void;
}

export interface ToolResilienceResult<T> {
  result: T;
  attemptCount: number;
  durationMs: number;
}

function createAbortError(reason: "cancelled" | "timeout"): Error {
  const err = new Error(
    reason === "cancelled" ? "Tool cancelled" : "Tool timed out"
  );
  err.name = "AbortError";
  return err;
}

async function abortableSleep(
  delayMs: number,
  signal: AbortSignal,
  getReason: () => "cancelled" | "timeout" | null
): Promise<void> {
  if (signal.aborted) {
    throw createAbortError(getReason() ?? "cancelled");
  }
  if (delayMs <= 0) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);

    function onAbort() {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(createAbortError(getReason() ?? "cancelled"));
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function executeToolWithResilience<T>(
  operation: (context: {
    attempt: number;
    remainingMs: number;
    signal: AbortSignal;
  }) => Promise<T>,
  options: ToolResilienceOptions
): Promise<ToolResilienceResult<T>> {
  const startedAt = performance.now();
  const boundedTimeoutMs = Math.min(
    Math.max(options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS, MIN_TOOL_TIMEOUT_MS),
    MAX_TOOL_TIMEOUT_MS
  );
  // Read operations allow at most 1 retry; write/destructive operations never retry automatically.
  const maxRetries = options.riskLevel === "read" ? 1 : 0;
  const baseBackoffMs = options.baseBackoffMs ?? 250;
  const randomFn = options.randomFn ?? Math.random;

  if (options.callerSignal?.aborted) {
    throw new ToolError({
      code: "TOOL_CANCELLED",
      message: "Tool execution was cancelled before starting.",
      retryable: false,
      toolId: options.toolId,
      invocationId: options.invocationId,
    });
  }

  const deadlineController = new AbortController();
  let abortReason: "cancelled" | "timeout" | null = null;

  const onCallerAbort = () => {
    abortReason = "cancelled";
    deadlineController.abort();
  };

  if (options.callerSignal) {
    options.callerSignal.addEventListener("abort", onCallerAbort, {
      once: true,
    });
  }

  const deadlineTimer = setTimeout(() => {
    if (!abortReason) {
      abortReason = "timeout";
    }
    deadlineController.abort();
  }, boundedTimeoutMs);

  let attemptCount = 0;

  try {
    while (attemptCount <= maxRetries) {
      if (deadlineController.signal.aborted) {
        throw normalizeToolError(
          createAbortError(abortReason ?? "cancelled"),
          {
            toolId: options.toolId,
            invocationId: options.invocationId,
            cancelled: abortReason === "cancelled",
            timedOut: abortReason === "timeout",
          }
        );
      }

      const remainingMs = Math.floor(
        boundedTimeoutMs - (performance.now() - startedAt)
      );
      if (remainingMs <= 0) {
        abortReason = abortReason ?? "timeout";
        throw normalizeToolError(createAbortError("timeout"), {
          toolId: options.toolId,
          invocationId: contextInvocation(options),
          timedOut: true,
        });
      }

      attemptCount += 1;
      options.onAttempt?.(attemptCount);

      try {
        const result = await new Promise<T>((resolve, reject) => {
          const onAttemptAbort = () => {
            reject(createAbortError(abortReason ?? "cancelled"));
          };

          deadlineController.signal.addEventListener("abort", onAttemptAbort, {
            once: true,
          });

          operation({
            attempt: attemptCount,
            remainingMs,
            signal: deadlineController.signal,
          }).then(
            (value) => {
              deadlineController.signal.removeEventListener(
                "abort",
                onAttemptAbort
              );
              if (deadlineController.signal.aborted) {
                reject(createAbortError(abortReason ?? "cancelled"));
                return;
              }
              resolve(value);
            },
            (err) => {
              deadlineController.signal.removeEventListener(
                "abort",
                onAttemptAbort
              );
              reject(err);
            }
          );
        });

        return {
          result,
          attemptCount,
          durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      } catch (rawError) {
        const normalized = normalizeToolError(rawError, {
          toolId: options.toolId,
          invocationId: options.invocationId,
          cancelled: abortReason === "cancelled",
          timedOut: abortReason === "timeout",
        });

        const canRetry =
          attemptCount <= maxRetries &&
          !deadlineController.signal.aborted &&
          normalized.retryable;

        if (!canRetry) {
          throw normalized;
        }

        const jitter = Math.round(randomFn() * Math.min(200, baseBackoffMs * 0.5));
        const backoffMs = Math.max(
          baseBackoffMs + jitter,
          normalized.retryAfterMs ?? 0
        );
        const remainingBeforeSleep = Math.floor(
          boundedTimeoutMs - (performance.now() - startedAt)
        );
        if (backoffMs >= remainingBeforeSleep - 25) {
          throw normalized;
        }

        try {
          await abortableSleep(
            backoffMs,
            deadlineController.signal,
            () => abortReason
          );
        } catch (sleepErr) {
          throw normalizeToolError(sleepErr, {
            toolId: options.toolId,
            invocationId: options.invocationId,
            cancelled: abortReason === "cancelled",
            timedOut: abortReason === "timeout",
          });
        }
      }
    }

    throw new ToolError({
      code: "UNKNOWN_TOOL_ERROR",
      message: "Tool execution exhausted attempts without a result.",
      retryable: false,
      toolId: options.toolId,
      invocationId: options.invocationId,
    });
  } finally {
    clearTimeout(deadlineTimer);
    if (options.callerSignal) {
      options.callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

function contextInvocation(options: ToolResilienceOptions): string {
  return options.invocationId;
}
