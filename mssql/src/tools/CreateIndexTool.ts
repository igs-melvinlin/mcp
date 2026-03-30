import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class CreateIndexTool implements Tool {
  [key: string]: any;
  name = "create_index";
  description = "Creates an index on a specified column or columns in an MSSQL Database table";
  inputSchema = {
    type: "object",
    properties: {
      schemaName: { type: "string", description: "Schema containing the table (e.g. 'dbo'). Defaults to 'dbo' if omitted.", minLength: 1 },
      tableName: { type: "string", description: "Table to create the index on", minLength: 1 },
      indexName: { type: "string", description: "Name for the new index, e.g. 'IX_Users_Email'", minLength: 1 },
      columns: {
        type: "array",
        description: "Column names to include in the index",
        items: { type: "string", minLength: 1 },
        minItems: 1,
      },
      isUnique: { type: "boolean", description: "Enforce uniqueness on the indexed columns (default: false)", default: false },
      isClustered: { type: "boolean", description: "Create a clustered index instead of nonclustered (default: false)", default: false },
    },
    required: ["tableName", "indexName", "columns"],
  } as any;

  async run(params: any) {
    try {
      const { schemaName = 'dbo', tableName, indexName, columns, isUnique = false, isClustered = false } = params;

      let indexType = isClustered ? "CLUSTERED" : "NONCLUSTERED";
      if (isUnique) {
        indexType = `UNIQUE ${indexType}`;
      }
      const columnNames = columns.join(", ");

      const request = getRequest();
      const query = `CREATE ${indexType} INDEX ${indexName} ON ${schemaName}.${tableName} (${columnNames})`;
      await request.query(query);
      
      return {
        success: true,
        message: `Index [${indexName}] created successfully on table [${schemaName}.${tableName}]`,
        details: {
          schemaName,
          tableName,
          indexName,
          columnNames,
          isUnique,
          isClustered
        }
      };
    } catch (error) {
      console.error("Error creating index:", error);
      return {
        success: false,
        message: `Failed to create index: ${error}`,
      };
    }
  }
}