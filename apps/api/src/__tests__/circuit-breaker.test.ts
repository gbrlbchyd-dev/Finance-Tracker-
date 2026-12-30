import { describe, expect, it } from "vitest";
import { CircuitOpenError, createCircuitBreaker } from "../lib/circuit-breaker.js";

describe("createCircuitBreaker", () => {
  it("opens after consecutive failures, rejects fast while open, and closes on half-open success", async () => {
    let nowMs = 1_000;
    const breaker = createCircuitBreaker({
      failureThreshold: 3,
      resetTimeoutMs: 5_000,
      now: () => nowMs,
    });

    expect(breaker.getState()).toBe("closed");

    for (let i = 0; i < 3; i += 1) {
      await expect(
        breaker.execute(async () => {
          throw new Error("upstream down");
        }),
      ).rejects.toThrow("upstream down");
    }

    expect(breaker.getState()).toBe("open");

    await expect(breaker.execute(async () => "ok")).rejects.toBeInstanceOf(
      CircuitOpenError,
    );

    nowMs += 5_000;
    expect(breaker.getState()).toBe("half_open");

    const recovered = await breaker.execute(async () => "recovered");
    expect(recovered).toBe("recovered");
    expect(breaker.getState()).toBe("closed");
  });

  it("re-opens immediately if a half-open probe fails", async () => {
    let nowMs = 0;
    const breaker = createCircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 1_000,
      now: () => nowMs,
    });

    await expect(
      breaker.execute(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(breaker.getState()).toBe("open");

    nowMs = 1_000;
    expect(breaker.getState()).toBe("half_open");

    await expect(
      breaker.execute(async () => {
        throw new Error("still failing");
      }),
    ).rejects.toThrow("still failing");
    expect(breaker.getState()).toBe("open");

    await expect(breaker.execute(async () => "nope")).rejects.toBeInstanceOf(
      CircuitOpenError,
    );
  });

  it("resets consecutive failure count on success before reaching threshold", async () => {
    const breaker = createCircuitBreaker({ failureThreshold: 2 });

    await expect(
      breaker.execute(async () => {
        throw new Error("transient");
      }),
    ).rejects.toThrow("transient");
    expect(breaker.getState()).toBe("closed");

    await expect(breaker.execute(async () => 42)).resolves.toBe(42);

    await expect(
      breaker.execute(async () => {
        throw new Error("transient again");
      }),
    ).rejects.toThrow("transient again");
    expect(breaker.getState()).toBe("closed");
  });
});
