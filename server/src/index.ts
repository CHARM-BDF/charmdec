import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { SqliteLedgerStore } from "./store/sqlite-store.js";
import { MCPManager } from "./mcp/manager.js";
import { createApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

dotenv.config({ path: path.join(REPO_ROOT, "server/.env") });

const PORT = Number(process.env.PORT || 3002);
const DB_PATH =
  process.env.CHARMDEC_DB_PATH || path.join(REPO_ROOT, "data/charmdec.db");
const MCP_DIR =
  process.env.CHARMDEC_MCP_DIR || path.join(REPO_ROOT, "mcp-servers");

async function main() {
  const store = new SqliteLedgerStore(DB_PATH);
  const mcp = new MCPManager(MCP_DIR);

  const enabledEnv = process.env.CHARMDEC_MCP_SERVERS?.split(",")
    .map(s => s.trim())
    .filter(Boolean);
  await mcp.connectAll(enabledEnv);

  const app = createApp({ store, mcp });

  const server = app.listen(PORT, () => {
    const connected = mcp.getStatus().filter(s => s.connected).length;
    console.log(
      `CharmDec server listening on http://localhost:${PORT} (DB: ${DB_PATH}, MCP servers connected: ${connected})`
    );
  });

  const shutdown = async () => {
    server.close();
    await mcp.disconnectAll();
    store.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch(err => {
  console.error("Fatal error starting CharmDec server:", err);
  process.exit(1);
});
