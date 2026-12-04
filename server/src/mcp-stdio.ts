import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SqliteLedgerStore } from "./store/sqlite-store.js";
import { MCPManager } from "./mcp/manager.js";
import { WorkspaceEventBus } from "./events/bus.js";
import { createCharmDecMcpServer } from "./mcp-server/create-server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

dotenv.config({ path: path.join(REPO_ROOT, "server/.env") });

const DB_PATH =
  process.env.CHARMDEC_DB_PATH || path.join(REPO_ROOT, "data/charmdec.db");
const MCP_DIR =
  process.env.CHARMDEC_MCP_DIR || path.join(REPO_ROOT, "mcp-servers");

async function main() {
  const store = new SqliteLedgerStore(DB_PATH);
  const mcp = new MCPManager(MCP_DIR);
  const bus = new WorkspaceEventBus();

  const enabledEnv = process.env.CHARMDEC_MCP_SERVERS?.split(",")
    .map(s => s.trim())
    .filter(Boolean);
  await mcp.connectAll(enabledEnv);

  const server = createCharmDecMcpServer({ store, mcp, bus });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(err => {
  console.error("Fatal error in CharmDec stdio MCP server:", err);
  process.exit(1);
});
