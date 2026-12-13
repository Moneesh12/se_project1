/** Below this much time left, a new attempt isn't worth starting. */
const MIN_ATTEMPT_MS = 500;

/**
 * Run `attempt` with a timeout, and retry once if it fails in a way that might be
 * temporary (timeout, network error, or a 5xx from the other side).
 * Each attempt gets its own AbortSignal so a slow call is really cancelled.
 * `deadlineAt` (a Date.now() time) caps the total, retries included, so a retry
 * can't make a user wait longer than the caller allows.
 */
export async function withTimeoutAndRetry<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  options: { timeoutMs: number; retries?: number; isRetryable?: (err: unknown) => boolean; deadlineAt?: number },
): Promise<T> {
  const retries = options.retries ?? 1;
  const isRetryable = options.isRetryable ?? (() => true);
  let lastError: unknown = new Error("No time left before the deadline");

  for (let i = 0; i <= retries; i++) {
    const timeLeft = options.deadlineAt === undefined ? Infinity : options.deadlineAt - Date.now();
    if (timeLeft < MIN_ATTEMPT_MS) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(options.timeoutMs, timeLeft));
    try {
      return await attempt(controller.signal);
    } catch (err) {
      lastError = err;
      if (i === retries || !isRetryable(err)) break;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

/** An HTTP error that carries its status, so callers can decide whether to retry. */
export class HttpStatusError extends Error {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** Retry timeouts, network errors and 5xx; don't retry 4xx (our request is wrong). */
export function isTransientError(err: unknown): boolean {
  if (err instanceof HttpStatusError) return err.status >= 500;
  return true;
}
