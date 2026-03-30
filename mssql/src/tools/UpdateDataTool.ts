import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class UpdateDataTool implements Tool {
  [key: string]: any;
  name = "update_data";
  description = "Updates data in an MSSQL Database table using a WHERE clause. The WHERE clause must be provided for security.";
  inputSchema = {
    type: "object",
    properties: {
      tableName: {
        type: "string",
        description: "Name of the table to update",
        minLength: 1,
      },
      updates: {
        type: "object",
        description: "Column-value pairs to set, e.g. {\"status\": \"active\", \"updated_at\": \"2025-01-01\"}",
        minProperties: 1,
      },
      whereClause: {
        type: "string",
        description: "Condition identifying rows to update (without the WHERE keyword), e.g. \"id = 42\" or \"genre = 'comedy' AND active = 1\". Required — omitting would update all rows.",
        minLength: 1,
      },
    },
    required: ["tableName", "updates", "whereClause"],
  } as any;

  async run(params: any) {
    let query: string | undefined;
    try {
      const { tableName, updates, whereClause } = params;
      
      // Basic validation: ensure whereClause is not empty
      if (!whereClause || whereClause.trim() === '') {
        throw new Error("WHERE clause is required for security reasons");
      }

      const request = getRequest();
      
      // Build SET clause with parameterized queries for security
      const setClause = Object.keys(updates)
        .map((key, index) => {
          const paramName = `update_${index}`;
          request.input(paramName, updates[key]);
          return `[${key}] = @${paramName}`;
        })
        .join(", ");

      query = `UPDATE ${tableName} SET ${setClause} WHERE ${whereClause}`;
      const result = await request.query(query);
      
      return {
        success: true,
        message: `Update completed successfully. ${result.rowsAffected[0]} row(s) affected`,
        rowsAffected: result.rowsAffected[0],
      };
    } catch (error) {
      console.error("Error updating data:", error);
      return {
        success: false,
        message: `Failed to update data ${query ? ` with '${query}'` : ''}: ${error}`,
      };
    }
  }
}
