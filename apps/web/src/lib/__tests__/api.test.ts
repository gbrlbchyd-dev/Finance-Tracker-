import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError, fetchHealth, fetchMe, warmUpServer } from "../api.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("api client diagnostics", () => {
  it("reports API_PROXY_MISCONFIGURED when a 200 OK response returns HTML instead of JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("<!doctype html><html><body>SPA</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      ),
    );

    await expect(fetchHealth()).rejects.toMatchObject({
      name: "ApiClientError",
      status: 502,
      code: "API_PROXY_MISCONFIGURED",
    });
  });

  it("preserves requestId from structured API error envelopes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "INTERNAL_ERROR",
              message: "Something went wrong on our side.",
              requestId: "9688940e-37e3-4caf-8d82-d0734fe92106",
            },
          }),
          {
            status: 500,
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );

    try {
      await fetchMe();
      expect.fail("Expected fetchMe to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiClientError);
      const apiErr = error as ApiClientError;
      expect(apiErr.status).toBe(500);
      expect(apiErr.code).toBe("INTERNAL_ERROR");
      expect(apiErr.requestId).toBe("9688940e-37e3-4caf-8d82-d0734fe92106");
    }
  });

  it("maps AbortError caused by internal timeout to REQUEST_TIMEOUT", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      ),
    );

    const promise = fetchHealth();
    const assertion = expect(promise).rejects.toMatchObject({
      status: 408,
      code: "REQUEST_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(75_001);
    await assertion;
  });

  it("maps TypeError network failures to NETWORK_ERROR", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(fetchHealth()).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });
  });

  it("retries warmUpServer once on transient 503 gateway response", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("Bad Gateway", {
          status: 503,
          headers: { "content-type": "text/html" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "ok",
            service: "finance-tracker-api",
            timestamp: "2026-12-27T12:00:00.000Z",
            database: { status: "connected", latencyMs: 12 },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const promise = warmUpServer();
    await vi.advanceTimersByTimeAsync(2_600);
    const result = await promise;
    expect(result.status).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry warmUpServer on API_PROXY_MISCONFIGURED", async () => {
    const fetchMock = vi.fn(async () =>
      new Response("<!doctype html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(warmUpServer()).rejects.toMatchObject({
      code: "API_PROXY_MISCONFIGURED",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
