import { AzureCliCredential, DefaultAzureCredential } from "@azure/identity";
import sql from "mssql";
import type { Configuration } from "./config.js";

export type SqlParameter =
  | { name: string; kind: "int"; value: number | null }
  | { name: string; kind: "uuid" | "text"; value: string };

/** Read results are unknown until a repository validates their database shape. */
export interface SqlReader {
  query(text: string, parameters?: readonly SqlParameter[]): Promise<unknown[]>;
}

/** Commits all callback writes together; any error rolls back the complete operation. */
export interface TransactionalDatabase extends SqlReader {
  transaction<T>(work: (database: SqlReader) => Promise<T>): Promise<T>;
}

interface PoolLease {
  pool: sql.ConnectionPool;
  expiresOnTimestamp: number;
  active: number;
  retired: boolean;
}

async function execute(request: sql.Request, text: string, parameters: readonly SqlParameter[]) {
  for (const parameter of parameters) {
    switch (parameter.kind) {
      case "int": request.input(parameter.name, sql.Int, parameter.value); break;
      case "uuid": request.input(parameter.name, sql.UniqueIdentifier, parameter.value); break;
      case "text": request.input(parameter.name, sql.NVarChar(500), parameter.value); break;
    }
  }
  const result = await request.query<Record<string, unknown>>(text);
  return result.recordset;
}

/** Owns a TLS pool, refreshes access tokens between pools and must be closed. */
export class FabricDatabase implements SqlReader {
  private readonly credential;
  private current: PoolLease | undefined;
  private connecting: Promise<PoolLease> | undefined;
  private readonly retired = new Set<PoolLease>();
  private readonly closing = new Set<Promise<void>>();

  constructor(private readonly configuration: Configuration["sql"]) {
    this.credential = configuration.authMode === "azure-cli"
      ? new AzureCliCredential()
      : new DefaultAzureCredential();
  }

  private async pool(): Promise<PoolLease> {
    if (this.current && this.current.expiresOnTimestamp > Date.now() + 60_000 &&
        this.current.pool.connected) {
      return this.current;
    }
    if (this.connecting) return this.connecting;
    this.connecting = this.connectPool();
    try {
      return await this.connecting;
    } finally {
      this.connecting = undefined;
    }
  }

  private async connectPool(): Promise<PoolLease> {
    const token = await this.credential.getToken("https://database.windows.net/.default");
    if (token.expiresOnTimestamp <= Date.now() + 60_000) {
      throw new Error("SQL access token expires too soon; renew the configured credential.");
    }
    const pool = new sql.ConnectionPool({
      server: this.configuration.server,
      database: this.configuration.database,
      port: this.configuration.port,
      authentication: { type: "azure-active-directory-access-token", options: { token: token.token } },
      options: { encrypt: true, trustServerCertificate: false, useUTC: true },
      connectionTimeout: 10_000,
      requestTimeout: 15_000,
      pool: { min: 0, max: 5, idleTimeoutMillis: 30_000 },
    });
    pool.on("error", () => {
      console.error(JSON.stringify({ event: "sql_pool_error" }));
    });
    try {
      await pool.connect();
    } catch (error) {
      await pool.close();
      throw error;
    }
    if (this.current) {
      const previous = this.current;
      previous.retired = true;
      this.retired.add(previous);
      this.closeRetired(previous);
    }
    this.current = { pool, expiresOnTimestamp: token.expiresOnTimestamp, active: 0, retired: false };
    return this.current;
  }

  private closeRetired(lease: PoolLease): void {
    if (!lease.retired || lease.active > 0 || !this.retired.delete(lease)) return;
    const closing = lease.pool.close().catch(() => {
      console.error(JSON.stringify({ event: "sql_retired_pool_close_failed" }));
    }).finally(() => { this.closing.delete(closing); });
    this.closing.add(closing);
  }

  async query(text: string, parameters: readonly SqlParameter[] = []): Promise<unknown[]> {
    let lease = await this.pool();
    while (lease.retired) lease = await this.pool();
    lease.active++;
    try {
      return await execute(lease.pool.request(), text, parameters);
    } finally {
      lease.active--;
      this.closeRetired(lease);
    }
  }

  async transaction<T>(work: (database: SqlReader) => Promise<T>): Promise<T> {
    let lease = await this.pool();
    while (lease.retired) lease = await this.pool();
    lease.active++;
    try {
      const transaction = lease.pool.transaction();
      let rolledBack = false;
      transaction.on("rollback", () => { rolledBack = true; });
      await transaction.begin();
      try {
        const result = await work({
          query: (text, parameters = []) => execute(transaction.request(), text, parameters),
        });
        await transaction.commit();
        return result;
      } catch (error) {
        if (!rolledBack) await transaction.rollback();
        throw error;
      }
    } finally {
      lease.active--;
      this.closeRetired(lease);
    }
  }

  /** Runs serial verification queries on one connection and always rolls back their outer transaction. */
  async verifyWithRollback<T>(verify: (database: SqlReader) => Promise<T>): Promise<T> {
    let lease = await this.pool();
    while (lease.retired) lease = await this.pool();
    lease.active++;
    try {
      const transaction = lease.pool.transaction();
      let rolledBack = false;
      transaction.on("rollback", () => { rolledBack = true; });
      await transaction.begin();
      try {
        return await verify({ query: (text, parameters = []) => execute(transaction.request(), text, parameters) });
      } finally {
        if (!rolledBack) await transaction.rollback();
      }
    } finally {
      lease.active--;
      this.closeRetired(lease);
    }
  }

  /** Call after the HTTP listener has drained its in-flight requests. */
  async close(): Promise<void> {
    if (this.connecting) await this.connecting;
    const leases = [...this.retired, ...(this.current ? [this.current] : [])];
    this.current = undefined;
    this.retired.clear();
    await Promise.all([...this.closing, ...leases.map((lease) => lease.pool.close())]);
  }
}
