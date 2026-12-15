# MSSQL MCP Server

<div align="center">
  <img src="./src/img/logo.png" alt="MSSQL MCP Server" width="400"/>
</div>

> ⚠️ **僅供實驗與學習使用**，不建議直接用於生產環境。

## 專案來源

本專案 fork 自 [Azure-Samples/SQL-AI-samples](https://github.com/Azure-Samples/SQL-AI-samples/tree/main/MssqlMcp/Node)，並在原始基礎上進行了以下修改（詳見[修改項目](#修改項目)）。

---

## 簡介

透過 [Model Context Protocol (MCP)](https://modelcontextprotocol.io/)，讓 AI（Claude Desktop、VS Code Agent 等）能夠直接以自然語言操作 MSSQL / Azure SQL 資料庫。

**支援操作：**

| 工具 | 說明 |
|---|---|
| `read_data` | 執行 SELECT 查詢 |
| `insert_data` | 新增單筆或多筆資料 |
| `update_data` | 更新資料（需提供 WHERE 條件） |
| `list_table` | 列出資料庫中的資料表 |
| `list_databases` | 列出 server 上登入帳號可存取的使用者資料庫（不含系統資料庫） |
| `describe_table` | 查看資料表欄位結構 |
| `create_table` | 建立新資料表 |
| `create_index` | 建立索引 |
| `drop_table` | 刪除資料表 |
| `list_servers` | 列出可連線的 SQL Server（僅多 server 模式） |

---

## 安裝

**環境需求：** Node.js 14 以上

```bash
# 1. 安裝相依套件
npm install

# 2. 編譯 TypeScript
npm run build
```

編譯完成後，執行檔位於 `dist/index.js`。

---

## 設定 MCP

### 運作模式

透過 `MSSQL_CONNECTIONS_FILE` 與 `MULTI_DB` 環境變數切換模式：

| 模式 | 設定 | 說明 |
|---|---|---|
| 單一資料庫（預設） | 兩者都不設定 | 固定連線至 `DATABASE_NAME` 指定的資料庫 |
| 多資料庫 | `MULTI_DB=true` | 每次呼叫工具時需指定 `database` 參數；未指定時 AI Agent 會主動詢問使用者 |
| 多 server | `MSSQL_CONNECTIONS_FILE` | 一個 process 連多台 SQL Server，詳見[多 server 模式](#多-server-模式)。設定後 `SERVER_NAME`、`DATABASE_NAME`、`MULTI_DB`、`DB_USER`、`DB_PASSWORD`、`TRUST_SERVER_CERTIFICATE` 皆無效 |

### 環境變數

| 變數 | 必填 | 預設值 | 說明 |
|---|---|---|---|
| `MSSQL_CONNECTIONS_FILE` | — | — | 連線設定檔路徑，設定後啟用多 server 模式 |
| `SERVER_NAME` | 非多 server 模式 ✅ | — | SQL Server 主機名稱（例如 `my-server.database.windows.net`） |
| `DATABASE_NAME` | 單一庫模式 ✅ | — | 連線的資料庫名稱（僅單一資料庫模式使用） |
| `MULTI_DB` | — | `false` | 設為 `true` 啟用多資料庫模式 |
| `READONLY` | — | `false` | 設為 `true` 時僅開放讀取工具 |
| `DB_USER` | — | — | SQL Server 登入帳號（設定後改用帳密認證） |
| `DB_PASSWORD` | — | — | SQL Server 登入密碼（需與 `DB_USER` 一同設定） |
| `CONNECTION_TIMEOUT` | — | `30` | 連線逾時秒數（套用到所有 server） |
| `TRUST_SERVER_CERTIFICATE` | — | `false` | 設為 `true` 以信任自簽憑證 |

**認證方式：**
- 有設定 `DB_USER` + `DB_PASSWORD` → 使用 SQL Server 帳密認證
- 未設定 → 使用 Azure AD 互動式瀏覽器登入

### VS Code Agent

建立 `.vscode/mcp.json`：

```json
{
  "servers": {
    "mssql": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/path/to/mssql/dist/index.js"],
      "env": {
        "SERVER_NAME": "your-server.database.windows.net",
        "DATABASE_NAME": "your-database",  // 單一資料庫模式使用
        "DB_USER": "your-username",
        "DB_PASSWORD": "your-password",
        "MULTI_DB": "false",               // 改為 "true" 啟用多資料庫模式
        "READONLY": "false"
      }
    }
  }
}
```

或在 VS Code `settings.json` 加入：

```json
{
  "mcp": {
    "servers": {
      "mssql": {
        "command": "node",
        "args": ["C:/path/to/mssql/dist/index.js"],
        "env": {
          "SERVER_NAME": "your-server.database.windows.net",
          "DATABASE_NAME": "your-database",
          "DB_USER": "your-username",
          "DB_PASSWORD": "your-password",
          "MULTI_DB": "false",
          "READONLY": "false"
        }
      }
    }
  }
}
```

### Claude Desktop

開啟 `File → Settings → Developer → Edit Config`，加入：

```json
{
  "mcpServers": {
    "mssql": {
      "command": "node",
      "args": ["C:/path/to/mssql/dist/index.js"],
      "env": {
        "SERVER_NAME": "your-server.database.windows.net",
        "DATABASE_NAME": "your-database",
        "DB_USER": "your-username",
        "DB_PASSWORD": "your-password",
        "MULTI_DB": "false",
        "READONLY": "false"
      }
    }
  }
}
```

範例設定檔可參考 `src/samples/` 目錄。

---

## 多資料庫模式

設定 `MULTI_DB=true` 後，單一 MCP Server 即可操作同一台 SQL Server 上的所有資料庫，不需為每個資料庫分別建立 server 實例。

**使用方式：** 在提示中指定資料庫名稱，AI Agent 會自動帶入 `database` 參數：

```
請查詢 SalesDB 裡的 orders 資料表
列出 HRSystem 裡的所有資料表
```

若未指定資料庫，AI Agent 會回覆詢問使用者要操作哪個資料庫，而不會嘗試猜測或使用預設值。

- 每個資料庫的連線 pool 獨立管理
- 每個連線 pool 各自追蹤 Azure AD token 的到期時間
- 多資料庫模式下 `DATABASE_NAME` 環境變數無效

---

## 多 server 模式

設定 `MSSQL_CONNECTIONS_FILE` 為連線設定檔的路徑後，單一 MCP Server 即可連線多台 SQL Server。設定檔含有密碼，請放在 repo 以外的位置。

```json
{
  "servers": {
    "ext-a": {
      "host": "10.0.0.1",
      "port": 1433,
      "user": "your-username",
      "password": "your-password",
      "database": "DefaultDb",
      "trustServerCertificate": true,
      "description": "給 AI Agent 看的說明"
    },
    "azure-b": {
      "host": "my-server.database.windows.net"
    }
  }
}
```

| 欄位 | 必填 | 說明 |
|---|---|---|
| `host` | ✅ | SQL Server 主機名稱 |
| `port` | — | 連接埠（整數），預設 `1433` |
| `user` / `password` | — | SQL Server 帳密，兩者需一起設定；都不設定時使用 Azure AD 互動式瀏覽器登入 |
| `database` | — | 預設資料庫，呼叫工具時未帶 `database` 參數就使用這個 |
| `trustServerCertificate` | — | `true` 時信任自簽憑證，預設 `false` |
| `description` | — | 說明文字，`list_servers` 會回傳給 AI Agent |

- server 名稱只能包含英數字、`_` 與 `-`；不支援的欄位會被視為錯誤。
- 所有工具都多一個必填的 `server` 參數。`database` 參數在該 server 有預設資料庫時可省略。
- `list_servers` 回傳每台 server 的名稱、說明與預設資料庫，不含主機與帳密；`READONLY=true` 時也提供。
- 修改設定檔後不需重啟：下一次工具呼叫時偵測到檔案變動就重新讀取，設定有變或被移除的 server 會關閉既有連線。
- 啟動時設定檔不存在或格式錯誤，程式輸出錯誤後結束。啟動後設定檔變成錯誤時，工具呼叫回傳錯誤訊息，修正後即恢復。錯誤訊息只標出 server 與欄位，不會包含密碼。

Claude Desktop 設定範例：

```json
{
  "mcpServers": {
    "mssql": {
      "command": "node",
      "args": ["C:/path/to/mssql/dist/index.js"],
      "env": {
        "MSSQL_CONNECTIONS_FILE": "C:/path/outside/repo/mssql-connections.json",
        "READONLY": "true"
      }
    }
  }
}
```

---

## 修改項目

相較於原始專案，本 fork 的修改如下：

### 1. 新增 SQL Server 帳密認證

原始版本僅支援 Azure AD 互動式瀏覽器登入。新增 `DB_USER` / `DB_PASSWORD` 環境變數，設定後改用 SQL Server 帳密認證，適用於非 Azure 環境或本機 SQL Server。

### 2. 多資料庫連線支援

原始版本固定連線至單一資料庫（由 `DATABASE_NAME` 決定）。

修改後：
- 新增 `MULTI_DB` 環境變數切換單一／多資料庫模式
- 新增 `src/db.ts` 管理多個 connection pool（以 server 名稱 + database 為 key）
- 多資料庫模式下，所有工具自動注入 `database` 參數；未提供時 AI Agent 會主動向使用者詢問
- 單一資料庫模式行為與原始版本完全一致，現有設定無需調整

### 3. 多 server 連線支援

- 新增 `MSSQL_CONNECTIONS_FILE` 連線設定檔與 `list_servers` 工具，一個 process 可連線多台 SQL Server（見[多 server 模式](#多-server-模式)）
- 每次工具呼叫在自己的 `AsyncLocalStorage` 中取得 connection pool，多個 session 同時呼叫不同 server 時不會互相影響
- `READONLY=true` 時，未列出的寫入工具即使被直接呼叫也不會執行
