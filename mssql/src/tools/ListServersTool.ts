import { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { Lookup } from "../config.js";

export class ListServersTool implements Tool {
  [key: string]: any;
  name = "list_servers";
  description = "Lists the SQL Servers this MCP server can connect to. Pass a returned name as the `server` parameter of other tools.";
  inputSchema = {
    type: "object",
    properties: {},
    required: [],
  } as any;

  constructor(private readonly registry: () => Lookup) {}

  async run() {
    const lookup = this.registry();
    if (!lookup.ok) {
      return { success: false, message: lookup.error };
    }
    return {
      success: true,
      servers: [...lookup.registry.values()].map((server) => ({
        name: server.name,
        description: server.description ?? null,
        database: server.database ?? null,
      })),
    };
  }
}
