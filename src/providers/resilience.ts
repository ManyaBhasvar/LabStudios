import { AIProviderError, normalizeProviderError } from "@/providers/errors";
import type { AIProviderId } from "@/providers/types";

export interface RetryExecutionOptions {
  provider: AIProviderId;
  requestId: string;
  timeoutMs: number;
  maxRetries: number;
  retryOnInvalidOutput: boolean;
  callerSignal?: AbortSignal;
  baseBackoffMs?: number;
  randomFn?: () => number;
}

export interface RetryExecutionResult<T> {
  result: T;
  attemptCount: number;
  durationMs: number;
}

function createAbortError(reason: "cancelled" | "timeout"): Error {
  const err = new Error(
    reason === "cancelled" ? "Request cancelled" : "Request timed out"
  );
  err.name = "AbortError";
  return err;
}

async function abortableSleep(
  delayMs: number,
  signal: AbortSignal,
  getCancellationReason: () => "cancelled" | "timeout" | null
): Promise<void> {
  if (signal.aborted) {
    throw createAbortError(getCancellationReason() ?? "cancelled");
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
      reject(createAbortError(getCancellationReason() ?? "cancelled"));
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function computeBackoffMs(
  attemptIndex: number,
  retryAfterMs: number | null,
  baseBackoffMs: number,
  randomFn: () => number
): number {
  const exponential = baseBackoffMs * 2 ** attemptIndex;
  const jitter = Math.round(randomFn() * Math.min(250, exponential * 0.5));
  const computed = exponential + jitter;
  if (retryAfterMs !== null && retryAfterMs > 0) {
    return Math.max(computed, retryAfterMs);
  }
  return computed;
}

export async function executeWithTimeoutAndRetry<T>(
  operation: (context: {
    attempt: number;
    remainingMs: number;
    signal: AbortSignal;
  }) => Promise<T>,
  options: RetryExecutionOptions
): Promise<RetryExecutionResult<T>> {
  const startedAt = performance.now();
  const boundedMaxRetries = Math.min(Math.max(0, options.maxRetries), 1);
  const baseBackoffMs = options.baseBackoffMs ?? 250;
  const randomFn = options.randomFn ?? Math.random;

  if (options.callerSignal?.aborted) {
    throw new AIProviderError({
      code: "REQUEST_CANCELLED",
      message: "AI provider request was cancelled before execution.",
      retryable: false,
      provider: options.provider,
      requestId: options.requestId,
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
  }, options.timeoutMs);

  let attemptCount = 0;

  try {
    while (attemptCount <= boundedMaxRetries) {
      if (deadlineController.signal.aborted) {
        throw normalizeProviderError(
          createAbortError(abortReason ?? "cancelled"),
          {
            provider: options.provider,
            requestId: options.requestId,
            cancelled: abortReason === "cancelled",
            timedOut: abortReason === "timeout",
          }
        );
      }

      const elapsedMs = performance.now() - startedAt;
      const remainingMs = Math.floor(options.timeoutMs - elapsedMs);
      if (remainingMs <= 0) {
        abortReason = abortReason ?? "timeout";
        throw normalizeProviderError(createAbortError("timeout"), {
          provider: options.provider,
          requestId: options.requestId,
          timedOut: true,
        });
      }

      attemptCount += 1;

      const hasRetryReserve = attemptCount <= boundedMaxRetries && remainingMs > 1000;
      const attemptBudgetMs = hasRetryReserve
        ? Math.max(500, Math.floor(remainingMs * 0.5))
        : remainingMs;
      const attemptController = new AbortController();
      let attemptTimedOut = false;

      const forwardDeadlineAbort = () => {
        attemptController.abort();
      };
      deadlineController.signal.addEventListener("abort", forwardDeadlineAbort, {
        once: true,
      });

      const attemptTimer = hasRetryReserve
        ? setTimeout(() => {
            attemptTimedOut = true;
            attemptController.abort();
          }, attemptBudgetMs)
        : null;

      try {
        const result = await new Promise<T>((resolve, reject) => {
          const onAttemptAbort = () => {
            reject(
              createAbortError(
                attemptTimedOut ? "timeout" : (abortReason ?? "cancelled")
              )
            );
          };

          attemptController.signal.addEventListener("abort", onAttemptAbort, {
            once: true,
          });

          operation({
            attempt: attemptCount,
            remainingMs: attemptBudgetMs,
            signal: attemptController.signal,
          }).then(
            (value) => {
              attemptController.signal.removeEventListener(
                "abort",
                onAttemptAbort
              );
              if (attemptController.signal.aborted) {
                reject(
                  createAbortError(
                    attemptTimedOut ? "timeout" : (abortReason ?? "cancelled")
                  )
                );
                return;
              }
              resolve(value);
            },
            (err) => {
              attemptController.signal.removeEventListener(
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
        const normalized = normalizeProviderError(rawError, {
          provider: options.provider,
          requestId: options.requestId,
          cancelled: abortReason === "cancelled",
          timedOut: abortReason === "timeout" || attemptTimedOut,
        });

        const hasRemainingAttempt = attemptCount <= boundedMaxRetries;
        const canRetryInvalidOutput =
          options.retryOnInvalidOutput &&
          normalized.code === "INVALID_MODEL_OUTPUT";
        const shouldRetry =
          hasRemainingAttempt &&
          !deadlineController.signal.aborted &&
          (normalized.retryable || canRetryInvalidOutput);

        if (!shouldRetry) {
          throw normalized;
        }

        const backoffMs = computeBackoffMs(
          attemptCount - 1,
          normalized.retryAfterMs,
          baseBackoffMs,
          randomFn
        );
        const remainingBeforeSleep = Math.floor(
          options.timeoutMs - (performance.now() - startedAt)
        );

        // Do not sleep past the total request deadline.
        if (backoffMs >= remainingBeforeSleep - 25) {
          throw normalized;
        }

        try {
          await abortableSleep(
            backoffMs,
            deadlineController.signal,
            () => abortReason
          );
        } catch (sleepError) {
          throw normalizeProviderError(sleepError, {
            provider: options.provider,
            requestId: options.requestId,
            cancelled: abortReason === "cancelled",
            timedOut: abortReason === "timeout",
          });
        }
      } finally {
        if (attemptTimer) {
          clearTimeout(attemptTimer);
        }
        deadlineController.signal.removeEventListener(
          "abort",
          forwardDeadlineAbort
        );
      }
    }

    throw new AIProviderError({
      code: "UNKNOWN_PROVIDER_ERROR",
      message: "AI request exhausted retry attempts without a result.",
      retryable: false,
      provider: options.provider,
      requestId: options.requestId,
    });
  } finally {
    clearTimeout(deadlineTimer);
    if (options.callerSignal) {
      options.callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}
