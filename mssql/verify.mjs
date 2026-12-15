import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverEntry = join(dirname(fileURLToPath(import.meta.url)), "dist", "index.js");
const workDir = mkdtempSync(join(tmpdir(), "mssql-verify-"));
const connectionsFile = join(workDir, "connections.json");
const USER = "verify-user-7f3a";
const PASSWORD = "Zq7Pw-verify-secret";
const leaksPassword = (text) => text.includes(PASSWORD.slice(0, 5));
const clients = [];

function childEnv(env) {
  return { ...getDefaultEnvironment(), ...env };
}

async function start(env) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env: childEnv(env),
    cwd: tmpdir(),
    stderr: "ignore",
  });
  const client = new Client({ name: "verify", version: "0" }, { capabilities: {} });
  await client.connect(transport);
  clients.push(client);
  return client;
}

function writeConnections(servers) {
  writeFileSync(connectionsFile, JSON.stringify({ servers }, null, 2));
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { isError: result.isError === true, text, json };
}

function withDeadline(promise, ms, what) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not return within ${ms} ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

const unreachable = { host: "127.0.0.1", port: 1, user: USER, password: PASSWORD, trustServerCertificate: true };

let connectionAttempts = 0;
const droppingServer = createServer((socket) => {
  connectionAttempts += 1;
  socket.destroy();
});
await new Promise((resolve) => droppingServer.listen(0, "127.0.0.1", resolve));
const droppingPort = droppingServer.address().port;

try {
  const legacy = await start({ READONLY: "true", MULTI_DB: "true", SERVER_NAME: "127.0.0.1", DB_USER: USER, DB_PASSWORD: PASSWORD });
  const legacyTools = (await legacy.listTools()).tools;
  assert.deepEqual(
    legacyTools.map((t) => t.name).sort(),
    ["describe_table", "get_definition", "get_proc_params", "list_databases", "list_table", "read_data"],
    "legacy READONLY lists exactly the read tools",
  );
  assert.equal(
    legacyTools.find((t) => t.name === "list_databases").inputSchema.properties.database,
    undefined,
    "legacy list_databases takes no database param",
  );
  const legacyDatabases = await withDeadline(call(legacy, "list_databases"), 40000, "legacy list_databases without database");
  assert.ok(
    legacyDatabases.isError && !/database 參數/.test(legacyDatabases.text),
    "legacy list_databases connects without a database param instead of asking for one",
  );
  for (const tool of legacyTools.filter((t) => t.name !== "list_databases")) {
    assert.ok(tool.inputSchema.properties.database, `legacy MULTI_DB tool ${tool.name} has a database param`);
    assert.equal(tool.inputSchema.properties.server, undefined, `legacy tool ${tool.name} has no server param`);
  }
  const legacyNoDb = await call(legacy, "list_table");
  assert.equal(legacyNoDb.json?.success, false, "legacy MULTI_DB call without database is refused");
  assert.match(legacyNoDb.json.message, /database/, "legacy refusal asks for the database parameter");
  const legacyWrite = await call(legacy, "insert_data", { tableName: "t", data: { a: 1 } });
  assert.ok(legacyWrite.isError && /Unknown tool/.test(legacyWrite.text), "READONLY rejects a write tool that is not listed");

  writeConnections({
    alpha: { ...unreachable, database: "AlphaDb", description: "Alpha verify server" },
    beta: { ...unreachable, description: "Beta verify server" },
  });
  const env = { READONLY: "true", CONNECTION_TIMEOUT: "2", MSSQL_CONNECTIONS_FILE: connectionsFile };
  const hub = await start(env);

  const fileTools = (await hub.listTools()).tools;
  assert.ok(fileTools.some((t) => t.name === "list_servers"), "file mode lists list_servers under READONLY");
  for (const tool of fileTools.filter((t) => t.name !== "list_servers")) {
    assert.ok(tool.inputSchema.required.includes("server"), `file mode tool ${tool.name} requires server`);
    assert.equal(
      tool.inputSchema.properties.database !== undefined,
      tool.name !== "list_databases",
      `file mode tool ${tool.name} has a database param unless it is list_databases`,
    );
  }

  const listed = await call(hub, "list_servers");
  assert.equal(listed.json.success, true, "list_servers succeeds");
  assert.deepEqual(
    listed.json.servers,
    [
      { name: "alpha", description: "Alpha verify server", database: "AlphaDb" },
      { name: "beta", description: "Beta verify server", database: null },
    ],
    "list_servers returns names, descriptions and default databases",
  );
  assert.ok(!leaksPassword(listed.text) && !listed.text.includes(USER), "list_servers exposes neither password nor user");

  const noServer = await call(hub, "list_table");
  assert.equal(noServer.json.success, false, "a call without server is refused");
  assert.ok(/alpha/.test(noServer.json.message) && /beta/.test(noServer.json.message), "the missing-server message lists valid servers");

  const unknown = await call(hub, "list_table", { server: "nope" });
  assert.equal(unknown.json.success, false, "an unknown server is refused");
  assert.ok(/nope/.test(unknown.json.message) && /alpha/.test(unknown.json.message) && /beta/.test(unknown.json.message), "the unknown-server message names it and lists valid servers");

  const noDb = await call(hub, "list_table", { server: "beta" });
  assert.equal(noDb.json.success, false, "a server without default database needs the database param");
  assert.match(noDb.json.message, /beta/, "the missing-database message names the server");

  const databasesNoDefault = await withDeadline(call(hub, "list_databases", { server: "beta" }), 20000, "list_databases on a server without default database");
  assert.ok(
    databasesNoDefault.isError && !/預設資料庫/.test(databasesNoDefault.text),
    "list_databases needs no database even when the server has no default",
  );

  const missingArg = await call(hub, "describe_table", { server: "alpha" });
  assert.ok(missingArg.isError && /tableName/.test(missingArg.text), "describe_table still validates tableName");

  const first = await withDeadline(call(hub, "list_table", { server: "alpha" }), 20000, "first call to an unreachable host");
  assert.ok(first.isError, "a call to an unreachable host returns an error result");
  assert.ok(!leaksPassword(first.text), "the connection error does not contain the password");
  const second = await withDeadline(call(hub, "list_table", { server: "alpha" }), 20000, "second call to an unreachable host");
  assert.ok(second.isError, "a second call to the unreachable host returns instead of awaiting a cached failure");
  writeConnections({
    alpha: { ...unreachable, database: "AlphaDb", description: "Alpha verify server" },
    beta: { ...unreachable, description: "Beta verify server" },
    gamma: { ...unreachable, port: droppingPort, database: "GammaDb", description: "Gamma added later" },
  });
  const afterAdd = await call(hub, "list_servers");
  assert.deepEqual(afterAdd.json.servers.map((s) => s.name), ["alpha", "beta", "gamma"], "a server added to the file shows up without restart");

  const concurrent = await withDeadline(
    Promise.all([call(hub, "list_table", { server: "gamma" }), call(hub, "list_table", { server: "gamma" })]),
    20000,
    "two concurrent calls to a host that drops connections",
  );
  assert.ok(concurrent.every((r) => r.isError), "two concurrent calls to the added server both return an error result");
  assert.equal(connectionAttempts, 1, "two concurrent first calls to one target share a single connect");
  const retried = await withDeadline(call(hub, "list_table", { server: "gamma" }), 20000, "call after a failed connect");
  assert.ok(retried.isError, "the call after a failed connect returns an error result");
  assert.equal(connectionAttempts, 2, "the call after a failed connect opens a new connection instead of reusing the failure");

  writeFileSync(
    connectionsFile,
    JSON.stringify({ servers: { alpha: { host: "127.0.0.1", port: "1433", user: USER, password: PASSWORD } } }),
  );
  const invalid = await call(hub, "list_servers");
  assert.equal(invalid.json.success, false, "an invalid file after startup makes list_servers return an error result");
  assert.ok(/alpha/.test(invalid.json.message) && /port/.test(invalid.json.message), "the validation error names the server and field");
  assert.ok(!leaksPassword(invalid.text), "the validation error does not contain the password");
  const invalidCall = await call(hub, "list_table", { server: "alpha" });
  assert.equal(invalidCall.json.success, false, "an invalid file makes database tools return the validation error");
  assert.match(invalidCall.json.message, /port/, "database tools report the same validation error");

  writeConnections({ alpha: { ...unreachable, description: "Alpha fixed" } });
  const recovered = await call(hub, "list_servers");
  assert.equal(recovered.json.success, true, "the process survived the invalid file and recovers once it is fixed");
  assert.deepEqual(recovered.json.servers.map((s) => s.name), ["alpha"], "the fixed file is the one in effect");

  const brokenFile = join(workDir, "broken.json");
  writeFileSync(brokenFile, `{ "servers": { "alpha": { "host": "h", "user": "${USER}", "password": ${PASSWORD} } } }`);
  const broken = spawnSync(process.execPath, [serverEntry], {
    env: childEnv({ MSSQL_CONNECTIONS_FILE: brokenFile }),
    cwd: tmpdir(),
    encoding: "utf8",
    timeout: 20000,
  });
  assert.notEqual(broken.status, 0, "invalid JSON at startup exits non-zero");
  assert.match(broken.stderr, /MSSQL_CONNECTIONS_FILE/, "the startup error says which setting is wrong");
  assert.ok(!leaksPassword(broken.stderr), "the startup error does not contain the password");

  const unpairedFile = join(workDir, "unpaired.json");
  writeFileSync(unpairedFile, JSON.stringify({ servers: { "ext-a": { host: "h", password: PASSWORD } } }));
  const unpaired = spawnSync(process.execPath, [serverEntry], {
    env: childEnv({ MSSQL_CONNECTIONS_FILE: unpairedFile }),
    cwd: tmpdir(),
    encoding: "utf8",
    timeout: 20000,
  });
  assert.notEqual(unpaired.status, 0, "a password without user at startup exits non-zero");
  assert.ok(/ext-a/.test(unpaired.stderr) && /user/.test(unpaired.stderr), "the startup error names the server and field");
  assert.ok(!leaksPassword(unpaired.stderr), "the unpaired-credentials error does not contain the password");

  const missing = spawnSync(process.execPath, [serverEntry], {
    env: childEnv({ MSSQL_CONNECTIONS_FILE: join(workDir, "missing.json") }),
    cwd: tmpdir(),
    encoding: "utf8",
    timeout: 20000,
  });
  assert.notEqual(missing.status, 0, "a missing connections file at startup exits non-zero");

  console.log("check passed");
} finally {
  await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
  droppingServer.close();
  rmSync(workDir, { recursive: true, force: true, maxRetries: 10 });
}
