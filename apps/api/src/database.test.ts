import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getToken: vi.fn(),
  pools: [] as {
    connected: boolean;
    close: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
  }[],
  transactions: [] as {
    begin: ReturnType<typeof vi.fn>;
    commit: ReturnType<typeof vi.fn>;
    rollback: ReturnType<typeof vi.fn>;
    triggerRollback: () => void;
  }[],
}));

vi.mock("@azure/identity", () => {
  class Credential { getToken = mocks.getToken; }
  return { AzureCliCredential: Credential, DefaultAzureCredential: Credential };
});
vi.mock("mssql", () => {
  class Pool {
    connected = false;
    close = vi.fn(async () => { this.connected = false; });
    query = vi.fn().mockResolvedValue({ recordset: [{ ready: 1 }] });
    constructor() { mocks.pools.push(this); }
    on() {}
    async connect() { this.connected = true; }
    request() { return { query: this.query }; }
    transaction() {
      let rolledBack: (() => void) | undefined;
      const transaction = {
        begin: vi.fn(async () => {}),
        commit: vi.fn(async () => {}),
        rollback: vi.fn(async () => { rolledBack?.(); }),
        on(_event: string, handler: () => void) { rolledBack = handler; },
        request: () => this.request(),
        triggerRollback: () => rolledBack?.(),
      };
      mocks.transactions.push(transaction);
      return transaction;
    }
  }
  return { default: { ConnectionPool: Pool } };
});

import { FabricDatabase } from "./database.js";

const configuration = { server: "example.invalid", database: "example", port: 1433, authMode: "azure-cli" as const };

afterEach(() => {
  vi.useRealTimers();
  mocks.pools.length = 0;
  mocks.transactions.length = 0;
  mocks.getToken.mockReset();
});

describe("SQL access token and pool lifecycle", () => {
  it("shares initialization across concurrent reads", async () => {
    mocks.getToken.mockResolvedValue({ token: "test-only", expiresOnTimestamp: Date.now() + 3_600_000 });
    const database = new FabricDatabase(configuration);
    await Promise.all([database.query("SELECT 1"), database.query("SELECT 1")]);
    expect(mocks.getToken).toHaveBeenCalledTimes(1);
    expect(mocks.pools).toHaveLength(1);
    await database.close();
    expect(mocks.pools[0]?.close).toHaveBeenCalledOnce();
  });

  it("rotates an expired token without closing a pool still serving a query", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    mocks.getToken.mockResolvedValue({ token: "test-only", expiresOnTimestamp: now + 3_600_000 });
    const database = new FabricDatabase(configuration);
    await database.query("SELECT 1");
    const first = mocks.pools[0]!;
    let finish!: (value: { recordset: { ready: number }[] }) => void;
    first.query.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const inFlight = database.query("SELECT 1");
    await vi.waitFor(() => expect(first.query).toHaveBeenCalledTimes(2));
    vi.setSystemTime(now + 3_600_000);
    mocks.getToken.mockResolvedValue({ token: "renewed-test-only", expiresOnTimestamp: Date.now() + 3_600_000 });
    await database.query("SELECT 1");
    expect(first.close).not.toHaveBeenCalled();
    finish({ recordset: [{ ready: 1 }] });
    await inFlight;
    expect(first.close).toHaveBeenCalledOnce();
    await database.close();
    expect(mocks.pools[1]?.close).toHaveBeenCalledOnce();
  });

  it("rejects near-expiry tokens instead of opening a new pool for every read", async () => {
    mocks.getToken.mockResolvedValue({ token: "test-only", expiresOnTimestamp: Date.now() + 30_000 });
    const database = new FabricDatabase(configuration);
    await expect(database.query("SELECT 1")).rejects.toThrow("expires too soon");
    expect(mocks.pools).toHaveLength(0);
    await database.close();
  });

  it("uses a single connection and commits only after every transaction step succeeds", async () => {
    mocks.getToken.mockResolvedValue({ token: "test-only", expiresOnTimestamp: Date.now() + 3_600_000 });
    const database = new FabricDatabase(configuration);
    const result = await database.transaction(async (connection) => {
      await connection.query("first");
      expect(mocks.transactions[0]?.commit).not.toHaveBeenCalled();
      await connection.query("second");
      return "confirmed";
    });
    expect(result).toBe("confirmed");
    expect(mocks.transactions[0]?.begin).toHaveBeenCalledOnce();
    expect(mocks.transactions[0]?.commit).toHaveBeenCalledOnce();
    expect(mocks.transactions[0]?.rollback).not.toHaveBeenCalled();
    expect(mocks.pools[0]?.query.mock.calls.map(([sql]) => sql)).toEqual(["first", "second"]);
    await database.close();
  });

  it.each([false, true])("rolls back failed operations without duplicating an automatic SQL rollback (%s)", async (automatic) => {
    mocks.getToken.mockResolvedValue({ token: "test-only", expiresOnTimestamp: Date.now() + 3_600_000 });
    const database = new FabricDatabase(configuration);
    const failure = new Error("assignment refused");
    await expect(database.transaction(async (connection) => {
      await connection.query("first");
      if (automatic) mocks.transactions[0]?.triggerRollback();
      throw failure;
    })).rejects.toBe(failure);
    expect(mocks.transactions[0]?.commit).not.toHaveBeenCalled();
    expect(mocks.transactions[0]?.rollback).toHaveBeenCalledTimes(automatic ? 0 : 1);
    await database.close();
  });
});
