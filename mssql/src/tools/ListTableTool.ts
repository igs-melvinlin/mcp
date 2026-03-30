import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class ListTableTool implements Tool {
  [key: string]: any;
  name = "list_table";
  description = "Lists tables in an MSSQL Database, or list tables in specific schemas";
  inputSchema = {
    type: "object",
    properties: {
      schemas: {
        type: "array",
        description: "Optional list of schema names to filter by, e.g. [\"dbo\", \"sales\"]. Omit to list all schemas.",
        items: { type: "string", minLength: 1, pattern: "^[A-Za-z0-9_]+$" },
      },
    },
    required: [],
  } as any;

  async run(params: any) {
    try {
      const schemas: string[] | undefined = params.schemas ?? params.parameters; // backward compat
      const request = getRequest();
      let schemaFilter = "";
      if (schemas && schemas.length > 0) {
        const paramPlaceholders = schemas.map((_: string, i: number) => `@schema${i}`).join(", ");
        schemas.forEach((s: string, i: number) => request.input(`schema${i}`, s));
        schemaFilter = `AND TABLE_SCHEMA IN (${paramPlaceholders})`;
      }
      const query = `SELECT TABLE_SCHEMA + '.' + TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' ${schemaFilter} ORDER BY TABLE_SCHEMA, TABLE_NAME`;
      const result = await request.query(query);
      return {
        success: true,
        message: `List tables executed successfully`,
        items: result.recordset,
      };
    } catch (error) {
      console.error("Error listing tables:", error);
      return {
        success: false,
        message: `Failed to list tables: ${error}`,
      };
    }
  }
}
