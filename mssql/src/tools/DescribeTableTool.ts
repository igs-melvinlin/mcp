import sql from "mssql";
import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";


export class DescribeTableTool implements Tool {
  [key: string]: any;
  name = "describe_table";
  description = "Describes the schema (columns and types) of a specified MSSQL Database table.";
  inputSchema = {
    type: "object",
    properties: {
      tableName: { type: "string", description: "Name of the table to describe", minLength: 1 },
      schemaName: { type: "string", description: "Schema containing the table (e.g. 'dbo'). If omitted, returns columns from all schemas that have a table with this name.", minLength: 1 },
    },
    required: ["tableName"],
  } as any;

  async run(params: { tableName: string; schemaName?: string }) {
    try {
      const { tableName, schemaName } = params;
      const request = getRequest();
      let query: string;
      if (schemaName) {
        query = `SELECT COLUMN_NAME as name, DATA_TYPE as type, IS_NULLABLE as nullable, CHARACTER_MAXIMUM_LENGTH as maxLength
                 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_NAME = @tableName AND TABLE_SCHEMA = @schemaName
                 ORDER BY ORDINAL_POSITION`;
        request.input("tableName", sql.NVarChar, tableName);
        request.input("schemaName", sql.NVarChar, schemaName);
      } else {
        query = `SELECT TABLE_SCHEMA as schemaName, COLUMN_NAME as name, DATA_TYPE as type, IS_NULLABLE as nullable, CHARACTER_MAXIMUM_LENGTH as maxLength
                 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_NAME = @tableName
                 ORDER BY TABLE_SCHEMA, ORDINAL_POSITION`;
        request.input("tableName", sql.NVarChar, tableName);
      }
      const result = await request.query(query);
      return {
        success: true,
        columns: result.recordset,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to describe table: ${error}`,
      };
    }
  }
}
