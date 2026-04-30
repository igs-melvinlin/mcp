#!/usr/bin/env node

// External imports
import * as dotenv from "dotenv";
import sql from "mssql";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// Internal imports
import { UpdateDataTool } from "./tools/UpdateDataTool.js";
import { InsertDataTool } from "./tools/InsertDataTool.js";
import { ReadDataTool } from "./tools/ReadDataTool.js";
import { CreateTableTool } from "./tools/CreateTableTool.js";
import { CreateIndexTool } from "./tools/CreateIndexTool.js";
import { ListTableTool } from "./tools/ListTableTool.js";
import { DropTableTool } from "./tools/DropTableTool.js";
import { DescribeTableTool } from "./tools/DescribeTableTool.js";
import { GetDefinitionTool } from "./tools/GetDefinitionTool.js";
import { GetProcParamsTool } from "./tools/GetProcParamsTool.js";
import { InteractiveBrowserCredential } from "@azure/identity";
import { getPool, setPool, setActivePool, closePool } from "./db.js";

dotenv.config();

// Azure AD token is shared across all databases on the same server
let globalAccessToken: string | null = null;
let globalTokenExpiresOn: Date | null = null;

type SqlConfigResult =
  | { authType: 'sql'; config: sql.config }
  | { authType: 'azure'; config: sql.config; token: string; expiresOn: Date };

// Build SQL config for a specific database.
// Uses SQL Server auth (DB_USER/DB_PASSWORD) if provided,
// otherwise falls back to Azure AD interactive browser authentication.
export async function createSqlConfig(database: string): Promise<SqlConfigResult> {
  const trustServerCertificate = process.env.TRUST_SERVER_CERTIFICATE?.toLowerCase() === 'true';
  const connectionTimeout = process.env.CONNECTION_TIMEOUT ? parseInt(process.env.CONNECTION_TIMEOUT, 10) : 30;

  const dbUser = process.env.DB_USER;
  const dbPassword = process.env.DB_PASSWORD;

  if (dbUser && dbPassword) {
    return {
      authType: 'sql',
      config: {
        server: process.env.SERVER_NAME!,
        database,
        user: dbUser,
        password: dbPassword,
        options: { encrypt: true, trustServerCertificate },
        connectionTimeout: connectionTimeout * 1000,
      },
    };
  }

  const credential = new InteractiveBrowserCredential({ redirectUri: 'http://localhost' });
  const accessToken = await credential.getToken('https://database.windows.net/.default');

  return {
    authType: 'azure',
    config: {
      server: process.env.SERVER_NAME!,
      database,
      options: { encrypt: true, trustServerCertificate },
      authentication: {
        type: 'azure-active-directory-access-token',
        options: { token: accessToken?.token! },
      },
      connectionTimeout: connectionTimeout * 1000,
    },
    token: accessToken?.token!,
    expiresOn: accessToken?.expiresOnTimestamp
      ? new Date(accessToken.expiresOnTimestamp)
      : new Date(Date.now() + 30 * 60 * 1000),
  };
}

// Ensure a connection pool exists for the given database and set it as active.
async function ensureSqlConnection(database: string): Promise<void> {
  const usingSqlAuth = !!(process.env.DB_USER && process.env.DB_PASSWORD);
  const existingPool = getPool(database);

  if (usingSqlAuth && existingPool && existingPool.connected) {
    setActivePool(existingPool);
    return;
  }

  if (
    !usingSqlAuth &&
    existingPool &&
    existingPool.connected &&
    globalAccessToken &&
    globalTokenExpiresOn &&
    globalTokenExpiresOn > new Date(Date.now() + 2 * 60 * 1000)
  ) {
    setActivePool(existingPool);
    return;
  }

  // Close stale pool for this database if exists
  if (existingPool && existingPool.connected) {
    await closePool(database);
  }

  const result = await createSqlConfig(database);

  if (result.authType === 'azure') {
    globalAccessToken = result.token;
    globalTokenExpiresOn = result.expiresOn;
  } else {
    globalAccessToken = null;
    globalTokenExpiresOn = null;
  }

  const pool = await new sql.ConnectionPool(result.config).connect();
  setPool(database, pool);
  setActivePool(pool);
}

const updateDataTool = new UpdateDataTool();
const insertDataTool = new InsertDataTool();
const readDataTool = new ReadDataTool();
const createTableTool = new CreateTableTool();
const createIndexTool = new CreateIndexTool();
const listTableTool = new ListTableTool();
const dropTableTool = new DropTableTool();
const describeTableTool = new DescribeTableTool();
const getDefinitionTool = new GetDefinitionTool();
const getProcParamsTool = new GetProcParamsTool();

const server = new Server(
  { name: "mssql-mcp-server", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

const isReadOnly = process.env.READONLY === "true";
const isMultiDb = process.env.MULTI_DB?.toLowerCase() === "true";

// In multi-database mode, inject the `database` parameter into every tool's inputSchema
// so the AI Agent knows to ask the user which database to target.
function withDatabaseParam(tools: any[]): any[] {
  if (!isMultiDb) return tools;
  return tools.map((tool) => ({
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        database: {
          type: "string",
          description: "目標 MSSQL 資料庫名稱。未指定請先詢問使用者。",
        },
        ...tool.inputSchema.properties,
      },
    },
  }));
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: withDatabaseParam(
    isReadOnly
      ? [listTableTool, readDataTool, describeTableTool, getDefinitionTool, getProcParamsTool]
      : [insertDataTool, readDataTool, describeTableTool, getDefinitionTool, getProcParamsTool, updateDataTool, createTableTool, createIndexTool, dropTableTool, listTableTool]
  ),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    let result;
    switch (name) {
      case insertDataTool.name:
        result = await insertDataTool.run(args);
        break;
      case readDataTool.name:
        result = await readDataTool.run(args);
        break;
      case updateDataTool.name:
        result = await updateDataTool.run(args);
        break;
      case createTableTool.name:
        result = await createTableTool.run(args);
        break;
      case createIndexTool.name:
        result = await createIndexTool.run(args);
        break;
      case listTableTool.name:
        result = await listTableTool.run(args);
        break;
      case dropTableTool.name:
        result = await dropTableTool.run(args);
        break;
      case describeTableTool.name:
        if (!args || typeof args.tableName !== "string") {
          return {
            content: [{ type: "text", text: `Missing or invalid 'tableName' argument for describe_table tool.` }],
            isError: true,
          };
        }
        result = await describeTableTool.run(args as { tableName: string; schemaName?: string; database?: string });
        break;
      case getProcParamsTool.name:
        if (!args || typeof args.objectName !== "string") {
          return {
            content: [{ type: "text", text: `Missing or invalid 'objectName' argument for get_proc_params tool.` }],
            isError: true,
          };
        }
        result = await getProcParamsTool.run(args as { objectName: string; schemaName?: string; database?: string });
        break;
      case getDefinitionTool.name:
        if (!args || typeof args.objectName !== "string") {
          return {
            content: [{ type: "text", text: `Missing or invalid 'objectName' argument for get_definition tool.` }],
            isError: true,
          };
        }
        result = await getDefinitionTool.run(args as { objectName: string; schemaName?: string; database?: string });
        break;
      default:
        return {
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  } catch (error) {
    return {
      content: [{ type: "text", text: `Error occurred: ${error}` }],
      isError: true,
    };
  }
});

async function runServer() {
  try {
    const transport = new StdioServerTransport();
    await server.connect(transport);
  } catch (error) {
    console.error("Fatal error running server:", error);
    process.exit(1);
  }
}

runServer().catch((error) => {
  console.error("Fatal error running server:", error);
  process.exit(1);
});

// Patch all tool handlers to ensure SQL connection before running.
// - Single-DB mode (MULTI_DB unset or false): always connects to DATABASE_NAME.
// - Multi-DB mode (MULTI_DB=true): requires the `database` parameter; returns an
//   explicit error if omitted so the AI Agent knows to ask the user first.
function wrapToolRun(tool: { run: (...args: any[]) => Promise<any> }) {
  const originalRun = tool.run.bind(tool);
  tool.run = async function (...args: any[]) {
    const database = args[0]?.database as string | undefined;

    if (isMultiDb) {
      if (!database) {
        return {
          success: false,
          message:
            "未指定資料庫。請詢問使用者要操作哪個資料庫，並在 database 參數中帶入資料庫名稱後重新呼叫。",
        };
      }
      await ensureSqlConnection(database);
    } else {
      await ensureSqlConnection(process.env.DATABASE_NAME!);
    }

    return originalRun(...args);
  };
}

[insertDataTool, readDataTool, updateDataTool, createTableTool, createIndexTool, dropTableTool, listTableTool, describeTableTool, getDefinitionTool, getProcParamsTool].forEach(wrapToolRun);
