import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class CreateTableTool implements Tool {
  [key: string]: any;
  name = "create_table";
  description = "Creates a new table in the MSSQL Database with the specified columns.";
  inputSchema = {
    type: "object",
    properties: {
      tableName: { type: "string", description: "Name of the table to create", minLength: 1 },
      columns: {
        type: "array",
        description: "Column definitions",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Column name", minLength: 1 },
            type: { type: "string", description: "SQL type and constraints, e.g. 'INT PRIMARY KEY', 'NVARCHAR(255) NOT NULL', 'DATETIME DEFAULT GETDATE()'", minLength: 1 },
          },
          required: ["name", "type"],
        },
      },
    },
    required: ["tableName", "columns"],
  } as any;

  async run(params: any) {
    try {
      const { tableName, columns } = params;
      if (!Array.isArray(columns) || columns.length === 0) {
        throw new Error("'columns' must be a non-empty array");
      }
      const columnDefs = columns.map((col: any) => `[${col.name}] ${col.type}`).join(", ");
      const query = `CREATE TABLE [${tableName}] (${columnDefs})`;
      await getRequest().query(query);
      return {
        success: true,
        message: `Table '${tableName}' created successfully.`
      };
    } catch (error) {
      console.error("Error creating table:", error);
      return {
        success: false,
        message: `Failed to create table: ${error}`
      };
    }
  }
}
