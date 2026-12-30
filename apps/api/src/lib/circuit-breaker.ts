export type CircuitBreakerState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  /** Number of consecutive failures required to open the circuit. */
  failureThreshold?: number;
  /** How long the circuit stays open before allowing one probe call (ms). */
  resetTimeoutMs?: number;
  /** Clock provider for deterministic testing. */
  now?: () => number;
}

export class CircuitOpenError extends Error {
  public readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super("Upstream service temporarily unavailable (circuit open)");
    this.name = "CircuitOpenError";
    this.retryAfterMs = retryAfterMs;
  }
}

export interface CircuitBreaker {
  execute<T>(fn: () => Promise<T>): Promise<T>;
  getState(): CircuitBreakerState;
  reset(): void;
}

/**
 * Lightweight 3-state circuit breaker (closed -> open -> half_open) to prevent
 * outbound auth/JWKS dependency outages from hanging request handlers.
 */
export function createCircuitBreaker(
  options: CircuitBreakerOptions = {},
): CircuitBreaker {
  const failureThreshold = options.failureThreshold ?? 5;
  const resetTimeoutMs = options.resetTimeoutMs ?? 30_000;
  const now = options.now ?? Date.now;

  let state: CircuitBreakerState = "closed";
  let consecutiveFailures = 0;
  let openedAtMs = 0;

  const currentState = (): CircuitBreakerState => {
    if (state === "open" && now() - openedAtMs >= resetTimeoutMs) {
      state = "half_open";
    }
    return state;
  };

  return {
    async execute<T>(fn: () => Promise<T>): Promise<T> {
      const effectiveState = currentState();
      if (effectiveState === "open") {
        const remainingMs = Math.max(0, resetTimeoutMs - (now() - openedAtMs));
        throw new CircuitOpenError(remainingMs);
      }

      try {
        const result = await fn();
        consecutiveFailures = 0;
        state = "closed";
        return result;
      } catch (error) {
        consecutiveFailures += 1;
        if (effectiveState === "half_open" || consecutiveFailures >= failureThreshold) {
          state = "open";
          openedAtMs = now();
        }
        throw error;
      }
    },

    getState(): CircuitBreakerState {
      return currentState();
    },

    reset(): void {
      state = "closed";
      consecutiveFailures = 0;
      openedAtMs = 0;
    },
  };
}
