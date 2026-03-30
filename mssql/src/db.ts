import sql from "mssql";

const pools = new Map<string, sql.ConnectionPool>();
let _activePool: sql.ConnectionPool | null = null;

export function setActivePool(pool: sql.ConnectionPool): void {
  _activePool = pool;
}

export function getPool(database: string): sql.ConnectionPool | undefined {
  return pools.get(database);
}

export function setPool(database: string, pool: sql.ConnectionPool): void {
  pools.set(database, pool);
}

export async function closePool(database: string): Promise<void> {
  const pool = pools.get(database);
  if (pool && pool.connected) {
    await pool.close();
  }
  pools.delete(database);
}

export function getRequest(): sql.Request {
  if (!_activePool) {
    throw new Error("No active database connection");
  }
  return _activePool.request();
}
