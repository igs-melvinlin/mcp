import sql from "mssql";
import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class GetDefinitionTool implements Tool {
  [key: string]: any;
  name = "get_definition";
  description =
    "Returns the SQL definition of a database object: stored procedure, view, function, trigger, or table DDL.";
  inputSchema = {
    type: "object",
    properties: {
      objectName: {
        type: "string",
        description: "Name of the object (procedure, view, function, trigger, or table).",
        minLength: 1,
      },
      schemaName: {
        type: "string",
        description: "Schema name, e.g. 'dbo'. Omit to search all schemas.",
        minLength: 1,
      },
    },
    required: ["objectName"],
  } as any;

  async run(params: { objectName: string; schemaName?: string }) {
    const { objectName, schemaName } = params;
    try {
      // 1. Try sys.sql_modules (covers procedures, views, functions, triggers)
      const modResult = await this._getModuleDefinition(objectName, schemaName);
      if (modResult) return modResult;

      // 2. Fall back to table DDL generation
      const tableResult = await this._getTableDDL(objectName, schemaName);
      if (tableResult) return tableResult;

      return {
        success: false,
        message: `Object '${schemaName ? schemaName + "." : ""}${objectName}' not found.`,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to get definition: ${error}`,
      };
    }
  }

  private async _getModuleDefinition(objectName: string, schemaName?: string) {
    const request = getRequest();
    request.input("objectName", sql.NVarChar, objectName);

    let query: string;
    if (schemaName) {
      request.input("schemaName", sql.NVarChar, schemaName);
      query = `
        SELECT s.name AS schemaName, o.name AS objectName, o.type_desc AS objectType, sm.definition
        FROM sys.sql_modules sm
        JOIN sys.objects o ON o.object_id = sm.object_id
        JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE o.name = @objectName AND s.name = @schemaName`;
    } else {
      query = `
        SELECT s.name AS schemaName, o.name AS objectName, o.type_desc AS objectType, sm.definition
        FROM sys.sql_modules sm
        JOIN sys.objects o ON o.object_id = sm.object_id
        JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE o.name = @objectName`;
    }

    const result = await request.query(query);
    if (result.recordset.length === 0) return null;

    const rows = result.recordset;
    return {
      success: true,
      objectType: rows[0].objectType,
      schemaName: rows[0].schemaName,
      objectName: rows[0].objectName,
      definition: rows[0].definition,
    };
  }

  private async _getTableDDL(objectName: string, schemaName?: string) {
    const request = getRequest();
    request.input("objectName", sql.NVarChar, objectName);

    let query: string;
    if (schemaName) {
      request.input("schemaName", sql.NVarChar, schemaName);
      query = `
        SELECT
          s.name AS schemaName,
          t.name AS tableName,
          c.column_id,
          c.name AS columnName,
          tp.name AS dataType,
          c.max_length,
          c.precision,
          c.scale,
          c.is_nullable,
          c.is_identity,
          ic.seed_value AS identitySeed,
          ic.increment_value AS identityIncrement,
          dc.definition AS defaultValue
        FROM sys.tables t
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        JOIN sys.columns c ON c.object_id = t.object_id
        JOIN sys.types tp ON tp.user_type_id = c.user_type_id
        LEFT JOIN sys.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id
        LEFT JOIN sys.default_constraints dc ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
        WHERE t.name = @objectName AND s.name = @schemaName
        ORDER BY c.column_id`;
    } else {
      query = `
        SELECT
          s.name AS schemaName,
          t.name AS tableName,
          c.column_id,
          c.name AS columnName,
          tp.name AS dataType,
          c.max_length,
          c.precision,
          c.scale,
          c.is_nullable,
          c.is_identity,
          ic.seed_value AS identitySeed,
          ic.increment_value AS identityIncrement,
          dc.definition AS defaultValue
        FROM sys.tables t
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        JOIN sys.columns c ON c.object_id = t.object_id
        JOIN sys.types tp ON tp.user_type_id = c.user_type_id
        LEFT JOIN sys.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id
        LEFT JOIN sys.default_constraints dc ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
        WHERE t.name = @objectName
        ORDER BY s.name, c.column_id`;
    }

    const result = await request.query(query);
    if (result.recordset.length === 0) return null;

    const ddl = this._buildCreateTable(result.recordset);
    return {
      success: true,
      objectType: "TABLE",
      schemaName: result.recordset[0].schemaName,
      objectName: result.recordset[0].tableName,
      definition: ddl,
    };
  }

  private _buildCreateTable(rows: any[]): string {
    const schema = rows[0].schemaName;
    const table = rows[0].tableName;
    const cols = rows.map((r) => {
      const typeStr = this._typeString(r);
      const nullable = r.is_nullable ? "NULL" : "NOT NULL";
      const identity = r.is_identity
        ? ` IDENTITY(${r.identitySeed ?? 1},${r.identityIncrement ?? 1})`
        : "";
      const def = r.defaultValue ? ` DEFAULT ${r.defaultValue}` : "";
      return `    [${r.columnName}] ${typeStr}${identity} ${nullable}${def}`;
    });
    return `CREATE TABLE [${schema}].[${table}] (\n${cols.join(",\n")}\n)`;
  }

  private _typeString(r: any): string {
    const t = r.dataType.toLowerCase();
    if (["char", "varchar", "nchar", "nvarchar", "binary", "varbinary"].includes(t)) {
      const len = r.max_length === -1 ? "MAX" : t.startsWith("n") ? r.max_length / 2 : r.max_length;
      return `${r.dataType}(${len})`;
    }
    if (["decimal", "numeric"].includes(t)) {
      return `${r.dataType}(${r.precision},${r.scale})`;
    }
    if (t === "float") return `float(${r.precision})`;
    return r.dataType;
  }
}
