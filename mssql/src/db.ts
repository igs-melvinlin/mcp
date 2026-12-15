import { AsyncLocalStorage } from "async_hooks";
import sql from "mssql";
import { InteractiveBrowserCredential } from "@azure/identity";
import type { ServerConfig, Target } from "./config.js";

const activePool = new AsyncLocalStorage<sql.ConnectionPool>();

export function getRequest(): sql.Request {
  const pool = activePool.getStore();
  if (!pool) {
    throw new Error("No active database connection");
  }
  return pool.request();
}

interface Connection {
  pool: sql.ConnectionPool;
  tokenExpiresOn?: Date;
}

interface PoolEntry {
  serverName: string;
  connecting: Promise<Connection>;
  connection?: Connection;
}

const TOKEN_REFRESH_MARGIN_MS = 2 * 60 * 1000;

async function connect(server: ServerConfig, database: string, connectionTimeoutMs: number): Promise<Connection> {
  const config: sql.config = {
    server: server.host,
    port: server.port,
    database,
    options: { encrypt: true, trustServerCertificate: server.trustServerCertificate },
    connectionTimeout: connectionTimeoutMs,
  };

  if (server.auth.kind === "sql") {
    const pool = await new sql.ConnectionPool({ ...config, user: server.auth.user, password: server.auth.password }).connect();
    return { pool };
  }

  const credential = new InteractiveBrowserCredential({ redirectUri: "http://localhost" });
  const accessToken = await credential.getToken("https://database.windows.net/.default");
  const pool = await new sql.ConnectionPool({
    ...config,
    authentication: {
      type: "azure-active-directory-access-token",
      options: { token: accessToken?.token! },
    },
  }).connect();
  return {
    pool,
    tokenExpiresOn: accessToken?.expiresOnTimestamp
      ? new Date(accessToken.expiresOnTimestamp)
      : new Date(Date.now() + 30 * 60 * 1000),
  };
}

function isStale({ pool, tokenExpiresOn }: Connection): boolean {
  return !pool.connected || (tokenExpiresOn !== undefined && tokenExpiresOn.getTime() <= Date.now() + TOKEN_REFRESH_MARGIN_MS);
}

// One pool per server + database. Concurrent calls share the pending connect, and a failed connect
// is forgotten so the next call retries instead of awaiting the same rejection.
export function createPools(connectionTimeoutMs: number) {
  const entries = new Map<string, PoolEntry>();

  function drop(key: string, entry: PoolEntry): void {
    if (entries.get(key) === entry) entries.delete(key);
    entry.connecting.then(({ pool }) => pool.close(), () => undefined).catch(() => undefined);
  }

  function acquire({ server, database }: Target): Promise<Connection> {
    const key = JSON.stringify([server.name, database]);
    const existing = entries.get(key);
    if (existing && !(existing.connection && isStale(existing.connection))) return existing.connecting;
    if (existing) drop(key, existing);

    const entry: PoolEntry = { serverName: server.name, connecting: connect(server, database, connectionTimeoutMs) };
    entries.set(key, entry);
    entry.connecting.then(
      (connection) => { entry.connection = connection; },
      () => { if (entries.get(key) === entry) entries.delete(key); },
    );
    return entry.connecting;
  }

  return {
    async run<T>(target: Target, fn: () => Promise<T>): Promise<T> {
      const { pool } = await acquire(target);
      return activePool.run(pool, fn);
    },
    closeServer(name: string): void {
      for (const [key, entry] of entries) {
        if (entry.serverName === name) drop(key, entry);
      }
    },
  };
}
