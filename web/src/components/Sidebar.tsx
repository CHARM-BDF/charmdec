import { useState } from "react";
import {
  Plus,
  Trash2,
  Settings,
  ShieldCheck,
  BookMarked,
  Database,
  RefreshCw,
  ChevronUp,
  ChevronDown,
  PanelLeftClose,
} from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { TOOL_CLASS_BADGE } from "../lib/epistemic-ui.ts";

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

export default function Sidebar() {
  const workspaces = useWorkspaceStore(s => s.workspaces);
  const activeWorkspaceId = useWorkspaceStore(s => s.activeWorkspaceId);
  const selectWorkspace = useWorkspaceStore(s => s.selectWorkspace);
  const createWorkspace = useWorkspaceStore(s => s.createWorkspace);
  const isCreatingWorkspace = useWorkspaceStore(s => s.isCreatingWorkspace);
  const deleteWorkspace = useWorkspaceStore(s => s.deleteWorkspace);
  const mcpServers = useWorkspaceStore(s => s.mcpServers);
  const reconnectMcp = useWorkspaceStore(s => s.reconnectMcp);
  const setSettingsOpen = useWorkspaceStore(s => s.setSettingsOpen);
  const setSidebarOpen = useWorkspaceStore(s => s.setSidebarOpen);

  const [toolsExpanded, setToolsExpanded] = useState(false);
  const connectedCount = mcpServers.filter(s => s.connected).length;

  return (
    <aside className="w-56 flex-shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 flex flex-col">
      {/* Brand */}
      <div className="h-13 px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-emerald-600 text-white flex items-center justify-center shadow-sm">
            <ShieldCheck size={14} />
          </div>
          <span className="text-sm font-semibold tracking-tight">CharmDec</span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Settings"
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            title="Hide sidebar (⌘B)"
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <PanelLeftClose size={14} />
          </button>
        </div>
      </div>

      {/* New workspace */}
      <div className="p-2.5">
        <button
          type="button"
          disabled={isCreatingWorkspace}
          onClick={() => createWorkspace()}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 hover:opacity-90 disabled:opacity-50 transition-opacity"
        >
          <Plus size={13} />
          {isCreatingWorkspace ? "Creating..." : "New Investigation"}
        </button>
      </div>

      {/* Workspaces list */}
      <div className="flex-1 overflow-y-auto px-2 space-y-0.5">
        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          Investigations
        </div>
        {workspaces.map(ws => {
          const active = ws.id === activeWorkspaceId;
          return (
            <div
              key={ws.id}
              className={`group flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                active
                  ? "bg-emerald-50 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-200 font-medium"
                  : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
              }`}
              onClick={() => selectWorkspace(ws.id)}
            >
              <div className="truncate flex-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="truncate">{ws.name}</span>
                  {ws.walkthrough && (
                    <BookMarked
                      size={11}
                      className="text-indigo-500 flex-shrink-0"
                      aria-label="Has walkthrough"
                    />
                  )}
                </div>
                <div className="text-[10px] text-zinc-400">
                  {formatShortDate(ws.updatedAt)}
                </div>
              </div>
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  deleteWorkspace(ws.id);
                }}
                title="Delete workspace"
                className="opacity-0 group-hover:opacity-100 p-1 rounded text-zinc-400 hover:text-rose-500 transition-opacity"
              >
                <Trash2 size={12} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Collapsible MCP Tools footer */}
      <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/40">
        <div className="px-3 py-2 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setToolsExpanded(v => !v)}
            className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white"
          >
            <Database size={12} className="text-emerald-500" />
            <span>
              {connectedCount}/{mcpServers.length} tools online
            </span>
            {toolsExpanded ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
          </button>
          <button
            type="button"
            onClick={() => reconnectMcp()}
            title="Reconnect MCP servers"
            className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <RefreshCw size={11} />
          </button>
        </div>

        {toolsExpanded && (
          <div className="px-2.5 pb-2.5 max-h-44 overflow-y-auto space-y-1">
            {mcpServers.map(srv => (
              <div
                key={srv.name}
                title={srv.error || `${srv.toolCount} tools (${srv.toolClass})`}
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
        )}
      </div>
    </aside>
  );
}
