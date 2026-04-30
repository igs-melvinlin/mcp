import sql from "mssql";
import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { getRequest } from "../db.js";

export class GetProcParamsTool implements Tool {
  [key: string]: any;
  name = "get_proc_params";
  description =
    "Lists the parameters (name, data type, direction) of a stored procedure or function.";
  inputSchema = {
    type: "object",
    properties: {
      objectName: {
        type: "string",
        description: "Name of the stored procedure or function.",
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
      const request = getRequest();
      request.input("objectName", sql.NVarChar, objectName);

      let query: string;
      if (schemaName) {
        request.input("schemaName", sql.NVarChar, schemaName);
        query = `
          SELECT
            s.name                  AS schemaName,
            o.name                  AS objectName,
            o.type_desc             AS objectType,
            p.parameter_id          AS ordinal,
            p.name                  AS parameterName,
            tp.name                 AS dataType,
            CASE
              WHEN tp.name IN ('char','varchar','binary','varbinary') THEN
                CASE p.max_length WHEN -1 THEN 'MAX' ELSE CAST(p.max_length AS VARCHAR) END
              WHEN tp.name IN ('nchar','nvarchar') THEN
                CASE p.max_length WHEN -1 THEN 'MAX' ELSE CAST(p.max_length/2 AS VARCHAR) END
              WHEN tp.name IN ('decimal','numeric') THEN
                CAST(p.precision AS VARCHAR) + ',' + CAST(p.scale AS VARCHAR)
              ELSE NULL
            END                     AS typeDetail,
            p.is_output             AS isOutput,
            p.has_default_value     AS hasDefault,
            TRY_CAST(p.default_value AS NVARCHAR(256)) AS defaultValue
          FROM sys.parameters p
          JOIN sys.types tp ON tp.user_type_id = p.user_type_id
          JOIN sys.objects o  ON o.object_id   = p.object_id
          JOIN sys.schemas s  ON s.schema_id   = o.schema_id
          WHERE o.name = @objectName
            AND s.name = @schemaName
          ORDER BY p.parameter_id`;
      } else {
        query = `
          SELECT
            s.name                  AS schemaName,
            o.name                  AS objectName,
            o.type_desc             AS objectType,
            p.parameter_id          AS ordinal,
            p.name                  AS parameterName,
            tp.name                 AS dataType,
            CASE
              WHEN tp.name IN ('char','varchar','binary','varbinary') THEN
                CASE p.max_length WHEN -1 THEN 'MAX' ELSE CAST(p.max_length AS VARCHAR) END
              WHEN tp.name IN ('nchar','nvarchar') THEN
                CASE p.max_length WHEN -1 THEN 'MAX' ELSE CAST(p.max_length/2 AS VARCHAR) END
              WHEN tp.name IN ('decimal','numeric') THEN
                CAST(p.precision AS VARCHAR) + ',' + CAST(p.scale AS VARCHAR)
              ELSE NULL
            END                     AS typeDetail,
            p.is_output             AS isOutput,
            p.has_default_value     AS hasDefault,
            TRY_CAST(p.default_value AS NVARCHAR(256)) AS defaultValue
          FROM sys.parameters p
          JOIN sys.types tp ON tp.user_type_id = p.user_type_id
          JOIN sys.objects o  ON o.object_id   = p.object_id
          JOIN sys.schemas s  ON s.schema_id   = o.schema_id
          WHERE o.name = @objectName
          ORDER BY s.name, p.parameter_id`;
      }

      const result = await request.query(query);
      if (result.recordset.length === 0) {
        return {
          success: false,
          message: `Stored procedure or function '${schemaName ? schemaName + "." : ""}${objectName}' not found.`,
        };
      }

      const rows = result.recordset;
      const parameters = rows.map((r) => ({
        ordinal: r.ordinal,
        name: r.parameterName,
        dataType: r.typeDetail ? `${r.dataType}(${r.typeDetail})` : r.dataType,
        direction: r.isOutput ? "OUTPUT" : "INPUT",
        hasDefault: r.hasDefault,
        defaultValue: r.defaultValue ?? null,
      }));

      return {
        success: true,
        schemaName: rows[0].schemaName,
        objectName: rows[0].objectName,
        objectType: rows[0].objectType,
        parameters,
      };
    } catch (error) {
      return {
        success: false,
        message: `Failed to get parameters: ${error}`,
      };
    }
  }
}
