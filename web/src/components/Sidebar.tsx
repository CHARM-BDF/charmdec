import {
  Plus,
  Trash2,
  Settings,
  ShieldCheck,
  Database,
  RefreshCw,
} from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { TOOL_CLASS_BADGE } from "../lib/epistemic-ui.ts";

export default function Sidebar() {
  const workspaces = useWorkspaceStore(s => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore(s => s.activeWorkspaceId);
  const selectWorkspace = useWorkspaceStore(s => s.selectWorkspace);
  const createWorkspace = useWorkspaceStore(s => s.createWorkspace);
  const deleteWorkspace = useWorkspaceStore(s => s.deleteWorkspace);
  const mcpServers = useWorkspaceStore(s => s.mcpServers);
  const reconnectMcp = useWorkspaceStore(s => s.reconnectMcp);
  const setSettingsOpen = useWorkspaceStore(s => s.setSettingsOpen);

  const connectedCount = mcpServers.filter(s => s.connected).length;

  return (
    <aside className="w-60 flex-shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 flex flex-col">
      {/* Brand */}
      <div className="px-3.5 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shadow-sm">
            <ShieldCheck size={16} />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">CharmDec</div>
            <div className="text-[10px] text-zinc-400 leading-none">
              Verified Evidence Workbench
            </div>
          </div>
        </div>
        <button
          onClick={() => setSettingsOpen(true)}
          title="Settings"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
        >
          <Settings size={15} />
        </button>
      </div>

      {/* New workspace */}
      <div className="p-2.5">
        <button
          onClick={() => createWorkspace()}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 hover:opacity-90 transition-opacity"
        >
          <Plus size={14} />
          New Investigation
        </button>
      </div>

      {/* Workspaces list */}
      <div className="flex-1 overflow-y-auto px-2 space-y-0.5">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          Workspaces
        </div>
        {workspaces.map(ws => {
          const active = ws.id === activeWorkspaceId;
          return (
            <div
              key={ws.id}
              className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-xs cursor-pointer transition-colors ${
                active
                  ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200 font-medium"
                  : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
              }`}
              onClick={() => selectWorkspace(ws.id)}
            >
              <div className="truncate flex-1 min-w-0">
                <div className="truncate">{ws.name}</div>
                <div className="text-[10px] text-zinc-400">
                  {ws.repairMode === "strict" ? "Strict audit" : "Assisted repair"}
                </div>
              </div>
              <button
                onClick={e => {
                  e.stopPropagation();
                  deleteWorkspace(ws.id);
                }}
                title="Delete workspace"
                className="opacity-0 group-hover:opacity-100 p-1 rounded text-zinc-400 hover:text-red-500 transition-opacity"
              >
                <Trash2 size={12} />
              </button>
            </div>
          );
        })}
      </div>

      {/* MCP Registry status */}
      <div className="border-t border-zinc-200 dark:border-zinc-800 p-2.5 bg-zinc-50/70 dark:bg-zinc-950/40">
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            <Database size={11} />
            MCP Tools ({connectedCount}/{mcpServers.length})
          </div>
          <button
            onClick={() => reconnectMcp()}
            title="Reconnect MCP servers"
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <RefreshCw size={11} />
          </button>
        </div>
        <div className="max-h-36 overflow-y-auto space-y-1">
          {mcpServers.map(srv => (
            <div
              key={srv.name}
              title={srv.error || `${srv.toolCount} tools (${srv.toolClass}, ${srv.effect})`}
              className="flex items-center justify-between text-[11px] px-1.5 py-0.5 rounded bg-white dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                    srv.connected ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-700"
                  }`}
                />
                <span className="truncate font-mono text-[10px]">{srv.name}</span>
              </div>
              <span
                className={`text-[9px] px-1 rounded uppercase font-medium ${TOOL_CLASS_BADGE[srv.toolClass]}`}
              >
                {srv.toolClass.slice(0, 3)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
