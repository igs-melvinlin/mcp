# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install        # Install dependencies
npm run build      # Compile TypeScript to dist/ (also runs chmod +x on output)
npm run watch      # Watch mode for development
npm start          # Run the compiled server
node verify.mjs    # Behavior check against dist/index.js; prints "check passed"
```

`verify.mjs` needs no SQL Server: it drives `dist/index.js` through the MCP client, uses `127.0.0.1:1` as an unreachable host, and counts connection attempts on a local TCP server that drops every connection. Run `npm run build` first. It cannot check real queries, so a change to SQL behavior still needs a live test.

## Architecture

This is a **Model Context Protocol (MCP) server** that bridges LLMs (Claude Desktop, VS Code Agent) to Microsoft SQL Server / Azure SQL. It runs as a stdio-based subprocess and communicates via the MCP SDK.

### Connection settings: `src/config.ts`

The only place that reads connection settings from the environment.

- `MSSQL_CONNECTIONS_FILE` set → file mode: a registry of named servers parsed and validated from the JSON file. The file is re-read when its mtime or size changes, checked on every tool call. Servers whose config changed or that were removed get their pools closed. An invalid file at startup exits 1; an invalid file later makes tool calls return the validation error.
- Unset → legacy mode: one implicit server from `SERVER_NAME` / `DB_USER` / `DB_PASSWORD` / `TRUST_SERVER_CERTIFICATE`, with `MULTI_DB` / `DATABASE_NAME` choosing the database. Tool schemas stay as they were before file mode existed.
- `resolveTarget()` turns tool arguments into a `{ server, database }` target or an agent-facing message.
- Validation errors name the server and field, never a value. `JSON.parse` messages are not passed on because V8 quotes the surrounding file text, which can include a password.

### Pools: `src/db.ts`

- One pool per server name + database. Concurrent first calls to the same target share the pending connect; a failed connect is forgotten so the next call retries.
- Each tool call runs inside `AsyncLocalStorage` holding its pool, and `getRequest()` reads the pool from there. One process can serve many sessions through an HTTP hub, so there is no module-level "active pool".
- Without `user`/`password` a pool uses Azure AD interactive browser login (`InteractiveBrowserCredential`). Its token expiry is kept on the pool entry; the pool is replaced when the token is within 2 minutes of expiry.

### Entry point: `src/index.ts`

- `dbTools` is the single tool table: each entry has the tool, a `readOnly` flag, and optionally the argument that must be a string before connecting. `READONLY=true` drops non-read-only entries from both `tools/list` and `tools/call`.
- Target parameters are injected into every tool's schema: `database` in legacy `MULTI_DB` mode; `server` (required) and `database` in file mode.
- A `serverScoped` entry (`list_databases`) gets no `database` parameter; it connects to the server's default database, or `master` when there is none.
- `list_servers` exists only in file mode.

### Tool pattern: `src/tools/*.ts`

Each tool implements the MCP `Tool` interface with:
- `name`: snake_case tool identifier
- `description`: shown to the LLM
- `inputSchema`: JSON Schema for parameters
- `run(params)`: async method that executes SQL and returns `{ success, message, data? }`

Tools call `getRequest()` from `db.ts`; they never see the server or database.

### Security model in `ReadDataTool`

`ReadDataTool` has extensive input validation: allowlist of SELECT-only queries, blocklist of dangerous keywords/patterns, regex checks for injection techniques, 10,000-character query length limit, and 10,000-record result cap.

Other write tools (`CreateTableTool`, `InsertDataTool`, etc.) do minimal validation — they rely on the `READONLY` env flag for access control.

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `MSSQL_CONNECTIONS_FILE` | No | — | Path to the connections JSON file; enables file mode (see README) |
| `SERVER_NAME` | Legacy mode | — | SQL server hostname |
| `DATABASE_NAME` | Legacy single-DB mode | — | Database name |
| `MULTI_DB` | No | `false` | Legacy mode: `true` adds a `database` param to every tool; calls without it are refused |
| `READONLY` | No | `false` | Set `true` to expose only read tools |
| `CONNECTION_TIMEOUT` | No | `30` | Connection timeout in seconds (all servers) |
| `TRUST_SERVER_CERTIFICATE` | No | `false` | Legacy mode: trust self-signed certs |
| `DB_USER` | No | — | Legacy mode: SQL Server login username (enables SQL auth) |
| `DB_PASSWORD` | No | — | Legacy mode: SQL Server login password (must pair with `DB_USER`) |

## Adding a New Tool

1. Create `src/tools/YourTool.ts` implementing `Tool` from `@modelcontextprotocol/sdk/types.js`; get a request with `getRequest()`.
2. Add an entry to `dbTools` in `src/index.ts` with the right `readOnly` flag.
3. Run `npm run build && node verify.mjs`.
