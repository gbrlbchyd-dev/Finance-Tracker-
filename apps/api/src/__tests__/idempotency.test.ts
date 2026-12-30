import { describe, expect, it, vi } from "vitest";
import {
  executeIdempotent,
  hashIdempotencyRequest,
  parseIdempotencyKey,
  type IdempotencyRecord,
  type IdempotencyStore,
} from "../lib/idempotency.js";

function createMemoryStore(): IdempotencyStore & {
  records: Map<string, IdempotencyRecord>;
  prunedBefore: Date[];
} {
  const records = new Map<string, IdempotencyRecord>();
  const prunedBefore: Date[] = [];
  const makeId = (input: { userId: string; key: string; method: string; path: string }) =>
    `${input.userId}|${input.method}|${input.path}|${input.key}`;

  return {
    records,
    prunedBefore,
    async get(input) {
      return records.get(makeId(input)) ?? null;
    },
    async save(input) {
      const id = makeId(input);
      const existing = records.get(id);
      if (existing) {
        return existing;
      }
      const saved: IdempotencyRecord = {
        requestHash: input.requestHash,
        statusCode: input.statusCode,
        responseJson: input.responseJson,
      };
      records.set(id, saved);
      return saved;
    },
    async pruneExpired(before) {
      prunedBefore.push(before);
    },
  };
}

describe("idempotency helpers", () => {
  it("produces identical hashes regardless of object key order and omits undefined values", () => {
    const h1 = hashIdempotencyRequest({ b: 2, a: 1, c: undefined });
    const h2 = hashIdempotencyRequest({ a: 1, b: 2 });
    const h3 = hashIdempotencyRequest({ a: 1, b: 3 });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("validates Idempotency-Key header length and rejects control characters", () => {
    expect(parseIdempotencyKey(undefined)).toBeNull();
    expect(parseIdempotencyKey("   ")).toBeNull();
    expect(parseIdempotencyKey("  key-123  ")).toBe("key-123");
    expect(() => parseIdempotencyKey("a".repeat(129))).toThrow(/Invalid Idempotency-Key/);
    expect(() => parseIdempotencyKey("bad\r\nkey")).toThrow(/Invalid Idempotency-Key/);
  });

  it("replays stored responses for duplicate keys and returns 409 on payload mismatch", async () => {
    const store = createMemoryStore();
    const execute = vi.fn(async () => ({ id: "tx-1", amountMinor: 5000 }));

    const first = await executeIdempotent({
      store,
      userId: "user-1",
      key: "req-abc",
      method: "POST",
      path: "/api/transactions",
      requestPayload: { amountMinor: 5000, note: "Coffee" },
      statusCode: 201,
      nowMs: 1_700_000_000_000,
      execute,
    });
    expect(first).toEqual({
      statusCode: 201,
      body: { id: "tx-1", amountMinor: 5000 },
      replayed: false,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(store.prunedBefore).toHaveLength(1);

    const replay = await executeIdempotent({
      store,
      userId: "user-1",
      key: "req-abc",
      method: "POST",
      path: "/api/transactions",
      requestPayload: { note: "Coffee", amountMinor: 5000 },
      statusCode: 201,
      execute,
    });
    expect(replay).toEqual({
      statusCode: 201,
      body: { id: "tx-1", amountMinor: 5000 },
      replayed: true,
    });
    expect(execute).toHaveBeenCalledTimes(1);

    await expect(
      executeIdempotent({
        store,
        userId: "user-1",
        key: "req-abc",
        method: "POST",
        path: "/api/transactions",
        requestPayload: { amountMinor: 9999, note: "Different" },
        statusCode: 201,
        execute,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
  });

  it("executes directly when no key or store is supplied", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const res = await executeIdempotent({
      userId: "user-1",
      key: null,
      method: "POST",
      path: "/api/transactions",
      requestPayload: {},
      statusCode: 201,
      execute,
    });
    expect(res).toEqual({ statusCode: 201, body: { ok: true }, replayed: false });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
