#!/usr/bin/env node

// External imports
import * as dotenv from "dotenv";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  CallToolResult,
  ListToolsRequestSchema,
  Tool,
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
import { loadSource, readConnectionTimeoutMs, resolveTarget } from "./config.js";
import { createPools } from "./db.js";

dotenv.config();

type RunnableTool = Tool & { run(args: any): Promise<unknown> };

interface DbToolEntry {
  tool: RunnableTool;
  readOnly: boolean;
  // Argument that must be a string; checked before connecting.
  requiredString?: string;
}

const dbTools: DbToolEntry[] = [
  { tool: new InsertDataTool(), readOnly: false },
  { tool: new ReadDataTool(), readOnly: true },
  { tool: new DescribeTableTool(), readOnly: true, requiredString: "tableName" },
  { tool: new GetDefinitionTool(), readOnly: true, requiredString: "objectName" },
  { tool: new GetProcParamsTool(), readOnly: true, requiredString: "objectName" },
  { tool: new UpdateDataTool(), readOnly: false },
  { tool: new CreateTableTool(), readOnly: false },
  { tool: new CreateIndexTool(), readOnly: false },
  { tool: new DropTableTool(), readOnly: false },
  { tool: new ListTableTool(), readOnly: true },
];

const isReadOnly = process.env.READONLY === "true";
const pools = createPools(readConnectionTimeoutMs(process.env));
const source = loadSource(process.env);

// Inject the connection target parameters so the AI Agent knows to ask the user which one to use.
function withTargetParams(tool: Tool): Tool {
  if (!source.multiDb) return tool;
  return {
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
  };
}

function jsonResult(result: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

async function runDbTool({ tool, requiredString }: DbToolEntry, args: Record<string, unknown>): Promise<CallToolResult> {
  if (requiredString && typeof args[requiredString] !== "string") {
    return errorResult(`Missing or invalid '${requiredString}' argument for ${tool.name} tool.`);
  }
  const resolution = resolveTarget(source, args);
  if (!resolution.ok) {
    return jsonResult({ success: false, message: resolution.message });
  }
  return jsonResult(await pools.run(resolution.target, () => tool.run(args)));
}

const tools = new Map<string, { definition: Tool; call: (args: Record<string, unknown>) => Promise<CallToolResult> }>();
for (const entry of dbTools) {
  if (isReadOnly && !entry.readOnly) continue;
  tools.set(entry.tool.name, { definition: withTargetParams(entry.tool), call: (args) => runDbTool(entry, args) });
}

const server = new Server(
  { name: "mssql-mcp-server", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [...tools.values()].map(({ definition }) => definition),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const tool = tools.get(name);
  if (!tool) {
    return errorResult(`Unknown tool: ${name}`);
  }
  try {
    return await tool.call(args ?? {});
  } catch (error) {
    return errorResult(`Error occurred: ${error}`);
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
