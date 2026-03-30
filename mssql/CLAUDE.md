# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install        # Install dependencies
npm run build      # Compile TypeScript to dist/ (also runs chmod +x on output)
npm run watch      # Watch mode for development
npm start          # Run the compiled server
```

There is no test suite in this project.

## Architecture

This is a **Model Context Protocol (MCP) server** that bridges LLMs (Claude Desktop, VS Code Agent) to a Microsoft SQL Server / Azure SQL database. It runs as a stdio-based subprocess and communicates via the MCP SDK.

### Entry point: `src/index.ts`

- Instantiates all tool classes and registers them with the MCP `Server`
- Uses `InteractiveBrowserCredential` from `@azure/identity` for Azure AD authentication (opens a browser for login)
- Manages a **global SQL connection pool** (`globalSqlPool`) with token-refresh logic — connections are reused across requests; a new token is fetched when the existing one is within 2 minutes of expiry
- Tool `run()` methods are monkey-patched via `wrapToolRun()` to call `ensureSqlConnection()` before execution
- `READONLY` env var gates which tools are exposed: read-only mode only exposes `list_tables`, `read_data`, `describe_table`

### Tool pattern: `src/tools/*.ts`

Each tool implements the MCP `Tool` interface with:
- `name`: snake_case tool identifier
- `description`: shown to the LLM
- `inputSchema`: JSON Schema for parameters
- `run(params)`: async method that executes SQL and returns `{ success, message, data? }`

Tools use `new sql.Request()` directly (relies on the global connection pool established in `index.ts`).

### Security model in `ReadDataTool`

`ReadDataTool` has extensive input validation: allowlist of SELECT-only queries, blocklist of dangerous keywords/patterns, regex checks for injection techniques, 10,000-character query length limit, and 10,000-record result cap.

Other write tools (`CreateTableTool`, `InsertDataTool`, etc.) do minimal validation — they rely on the `READONLY` env flag for access control.

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `SERVER_NAME` | Yes | — | Azure SQL server hostname |
| `DATABASE_NAME` | Yes | — | Database name |
| `READONLY` | No | `false` | Set `true` to expose only read tools |
| `CONNECTION_TIMEOUT` | No | `30` | Connection timeout in seconds |
| `TRUST_SERVER_CERTIFICATE` | No | `false` | Trust self-signed certs |
| `DB_USER` | No | — | SQL Server login username (enables SQL auth) |
| `DB_PASSWORD` | No | — | SQL Server login password (must pair with `DB_USER`) |

## Adding a New Tool

1. Create `src/tools/YourTool.ts` implementing `Tool` from `@modelcontextprotocol/sdk/types.js`
2. Import and instantiate it in `src/index.ts`
3. Add it to both the `ListToolsRequestSchema` handler array and the `CallToolRequestSchema` switch
4. Add it to the `wrapToolRun` array at the bottom of `index.ts`
