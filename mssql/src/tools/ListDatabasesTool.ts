import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class ListDatabasesTool implements Tool {
  [key: string]: any;
  name = "list_databases";
  description = "Lists the online user databases on the SQL Server that the login can access. Pass a returned name as the `database` parameter of other tools.";
  inputSchema = {
    type: "object",
    properties: {},
    required: [],
  } as any;

  async run() {
    try {
      // database_id 1-4 are master, tempdb, model and msdb.
      const result = await getRequest().query(
        "SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0 AND HAS_DBACCESS(name) = 1 ORDER BY name",
      );
      return {
        success: true,
        databases: result.recordset.map((row: { name: string }) => row.name),
      };
    } catch (error) {
      console.error("Error listing databases:", error);
      return {
        success: false,
        message: `Failed to list databases: ${error}`,
      };
    }
  }
}
