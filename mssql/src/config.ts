import { readFileSync, statSync } from "fs";

export interface ServerConfig {
  name: string;
  host: string;
  port?: number;
  auth: { kind: "sql"; user: string; password: string } | { kind: "azure" };
  database?: string;
  trustServerCertificate: boolean;
  description?: string;
}

export type Registry = ReadonlyMap<string, ServerConfig>;

export interface Target {
  server: ServerConfig;
  database: string;
}

export type Lookup = { ok: true; registry: Registry } | { ok: false; error: string };

export type Source =
  | { kind: "legacy"; server: ServerConfig; multiDb: boolean }
  | { kind: "file"; registry: () => Lookup };

type Env = Record<string, string | undefined>;

export function readConnectionTimeoutMs(env: Env): number {
  return (env.CONNECTION_TIMEOUT ? parseInt(env.CONNECTION_TIMEOUT, 10) : 30) * 1000;
}

// Returns the startup error instead of a Source when the connections file is missing or invalid.
export function loadSource(env: Env, onServerChanged: (name: string) => void): Source | { error: string } {
  const path = env.MSSQL_CONNECTIONS_FILE;
  if (!path) {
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
  const registry = watchConnectionsFile(path, onServerChanged);
  const first = registry();
  return first.ok ? { kind: "file", registry } : { error: first.error };
}

function watchConnectionsFile(path: string, onServerChanged: (name: string) => void): () => Lookup {
  let version: string | undefined;
  let current: Lookup = { ok: false, error: "" };
  let lastValid: Registry | undefined;

  return () => {
    let stat;
    try {
      stat = statSync(path);
    } catch (error) {
      version = undefined;
      return (current = { ok: false, error: `無法讀取 MSSQL_CONNECTIONS_FILE（${path}）：${error}` });
    }
    // Size as well as mtime: two saves within one clock tick can share an mtime.
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    if (stamp === version) return current;
    version = stamp;
    current = readConnectionsFile(path);
    if (current.ok) {
      for (const [name, previous] of lastValid ?? []) {
        const next = current.registry.get(name);
        if (!next || JSON.stringify(next) !== JSON.stringify(previous)) onServerChanged(name);
      }
      lastValid = current.registry;
    }
    return current;
  };
}

function readConnectionsFile(path: string): Lookup {
  const fail = (detail: string): Lookup => ({ ok: false, error: `MSSQL_CONNECTIONS_FILE（${path}）設定錯誤：${detail}` });
  let text: string;
  try {
    text = readFileSync(path, "utf8").replace(/^﻿/, "");
  } catch (error) {
    return { ok: false, error: `無法讀取 MSSQL_CONNECTIONS_FILE（${path}）：${error}` };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // The JSON.parse message can quote file content, which may include a password.
    return fail("不是有效的 JSON");
  }
  try {
    return { ok: true, registry: parseServers(raw) };
  } catch (error) {
    return fail((error as Error).message);
  }
}

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const SERVER_FIELDS = ["host", "port", "user", "password", "database", "trustServerCertificate", "description"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Error messages name the server and field, never a value: values include passwords.
function parseServers(raw: unknown): Registry {
  if (!isObject(raw) || !isObject(raw.servers)) throw new Error("需要物件欄位 servers");
  const entries = Object.entries(raw.servers);
  if (entries.length === 0) throw new Error("servers 至少要有一台 server");

  const registry = new Map<string, ServerConfig>();
  for (const [name, entry] of entries) {
    if (!SERVER_NAME_PATTERN.test(name)) throw new Error(`server 名稱「${name}」只能包含英數字、_ 與 -`);
    const field = (key: string) => `servers.${name}.${key}`;
    if (!isObject(entry)) throw new Error(`servers.${name} 必須是物件`);
    for (const key of Object.keys(entry)) {
      if (!SERVER_FIELDS.includes(key)) throw new Error(`${field(key)} 不是支援的欄位`);
    }

    const optionalString = (key: string): string | undefined => {
      const value = entry[key];
      if (value === undefined) return undefined;
      if (typeof value !== "string" || value === "") throw new Error(`${field(key)} 必須是非空字串`);
      return value;
    };

    const host = optionalString("host");
    if (host === undefined) throw new Error(`${field("host")} 為必填`);

    const port = entry.port;
    if (port !== undefined && !(Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65535)) {
      throw new Error(`${field("port")} 必須是 1 到 65535 的整數`);
    }

    const user = optionalString("user");
    const password = optionalString("password");
    if ((user === undefined) !== (password === undefined)) {
      throw new Error(`${field(user === undefined ? "user" : "password")} 必須與 ${user === undefined ? "password" : "user"} 一起設定`);
    }

    const trust = entry.trustServerCertificate;
    if (trust !== undefined && typeof trust !== "boolean") throw new Error(`${field("trustServerCertificate")} 必須是 true 或 false`);

    registry.set(name, {
      name,
      host,
      port: port as number | undefined,
      auth: user !== undefined && password !== undefined ? { kind: "sql", user, password } : { kind: "azure" },
      database: optionalString("database"),
      trustServerCertificate: trust ?? false,
      description: optionalString("description"),
    });
  }
  return registry;
}

export type Resolution = { ok: true; target: Target } | { ok: false; message: string };

// A server-scoped tool reads server-wide catalog views, so any database the login can open will do.
const SERVER_SCOPED_DATABASE = "master";

export function resolveTarget(source: Source, args: Record<string, unknown>, serverScoped = false): Resolution {
  const requested = (key: string) => (typeof args[key] === "string" && args[key] !== "" ? (args[key] as string) : undefined);

  if (source.kind === "legacy") {
    if (serverScoped) {
      return { ok: true, target: { server: source.server, database: source.server.database ?? SERVER_SCOPED_DATABASE } };
    }
    if (!source.multiDb) {
      return { ok: true, target: { server: source.server, database: source.server.database as string } };
    }
    const database = requested("database");
    if (database === undefined) {
      return { ok: false, message: "未指定資料庫。請詢問使用者要操作哪個資料庫，並在 database 參數中帶入資料庫名稱後重新呼叫。" };
    }
    return { ok: true, target: { server: source.server, database } };
  }

  const lookup = source.registry();
  if (!lookup.ok) return { ok: false, message: lookup.error };
  const names = [...lookup.registry.keys()].join(", ");
  const serverName = requested("server");
  if (serverName === undefined) {
    return { ok: false, message: `未指定 server。可用的 server：${names}。不確定要用哪一台時，先呼叫 list_servers 或詢問使用者。` };
  }
  const server = lookup.registry.get(serverName);
  if (!server) {
    return { ok: false, message: `找不到 server「${serverName}」。可用的 server：${names}。` };
  }
  if (serverScoped) {
    return { ok: true, target: { server, database: server.database ?? SERVER_SCOPED_DATABASE } };
  }
  const database = requested("database") ?? server.database;
  if (database === undefined) {
    return {
      ok: false,
      message: `server「${serverName}」沒有預設資料庫。請詢問使用者要操作哪個資料庫，並在 database 參數中帶入資料庫名稱後重新呼叫。`,
    };
  }
  return { ok: true, target: { server, database } };
}
