export interface ServerConfig {
  name: string;
  host: string;
  port?: number;
  auth: { kind: "sql"; user: string; password: string } | { kind: "azure" };
  database?: string;
  trustServerCertificate: boolean;
  description?: string;
}

export interface Target {
  server: ServerConfig;
  database: string;
}

export type Source = { kind: "legacy"; server: ServerConfig; multiDb: boolean };

type Env = Record<string, string | undefined>;

export function readConnectionTimeoutMs(env: Env): number {
  return (env.CONNECTION_TIMEOUT ? parseInt(env.CONNECTION_TIMEOUT, 10) : 30) * 1000;
}

export function loadSource(env: Env): Source {
  const multiDb = env.MULTI_DB?.toLowerCase() === "true";
  return {
    kind: "legacy",
    multiDb,
    server: {
      name: "default",
      host: env.SERVER_NAME as string,
      auth: env.DB_USER && env.DB_PASSWORD
        ? { kind: "sql", user: env.DB_USER, password: env.DB_PASSWORD }
        : { kind: "azure" },
      database: multiDb ? undefined : env.DATABASE_NAME,
      trustServerCertificate: env.TRUST_SERVER_CERTIFICATE?.toLowerCase() === "true",
    },
  };
}

export type Resolution = { ok: true; target: Target } | { ok: false; message: string };

export function resolveTarget(source: Source, args: Record<string, unknown>): Resolution {
  const requested = (key: string) => (typeof args[key] === "string" && args[key] !== "" ? (args[key] as string) : undefined);

  if (!source.multiDb) {
    return { ok: true, target: { server: source.server, database: source.server.database as string } };
  }
  const database = requested("database");
  if (database === undefined) {
    return { ok: false, message: "未指定資料庫。請詢問使用者要操作哪個資料庫，並在 database 參數中帶入資料庫名稱後重新呼叫。" };
  }
  return { ok: true, target: { server: source.server, database } };
}
