import {
  LayoutDashboard,
  ShieldCheck,
  ShieldAlert,
  FileSearch,
  GitBranch,
  Database,
  Code2,
  Shield,
  Lock,
  MessageSquare,
  PanelRightClose,
  Radio,
} from "lucide-react";
import { summarizeLedger } from "../../../core/src/ops.ts";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { KIND_BADGE } from "../lib/epistemic-ui.ts";
import CanvasTab from "./workbench/CanvasTab.tsx";
import ClaimsTab from "./workbench/ClaimsTab.tsx";
import DagTab from "./workbench/DagTab.tsx";
import EvidenceTab from "./workbench/EvidenceTab.tsx";
import ScriptsTab from "./workbench/ScriptsTab.tsx";
import type { WorkbenchTab } from "../types.ts";

export default function WorkbenchPane() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const tab = useWorkspaceStore(s => s.workbenchTab);
  const setTab = useWorkspaceStore(s => s.setWorkbenchTab);
  const liveConnected = useWorkspaceStore(s => s.liveConnected);
  const chatDrawerOpen = useWorkspaceStore(s => s.chatDrawerOpen);
  const setChatDrawerOpen = useWorkspaceStore(s => s.setChatDrawerOpen);
  const setRepairMode = useWorkspaceStore(s => s.setRepairMode);

  // Computed directly via the LemmaScript/Dafny-verified core (zero drift!)
  const summary = snapshot ? summarizeLedger(snapshot.ledger.claims) : null;
  const repairMode = snapshot?.workspace.repairMode ?? "assisted";
  const openAnnotationCount = (snapshot?.annotations || []).filter(
    a => a.status === "open"
  ).length;

  const tabs: Array<{
    id: WorkbenchTab;
    label: string;
    count?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: "canvas",
      label: "Canvas",
      count: snapshot?.views.length ?? 0,
      icon: <LayoutDashboard size={13} />,
    },
    {
      id: "claims",
      label: "Claims",
      count: summary?.totalActive ?? 0,
      icon: <ShieldCheck size={13} />,
    },
    {
      id: "dag",
      label: "DAG",
      icon: <GitBranch size={13} />,
    },
    {
      id: "evidence",
      label: "Evidence",
      count: snapshot?.evidence.length ?? 0,
      icon: <FileSearch size={13} />,
    },
    {
      id: "scripts",
      label: "Scripts",
      count: snapshot?.scripts.length ?? 0,
      icon: <Code2 size={13} />,
    },
  ];

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-zinc-50/50 dark:bg-zinc-950/60">
      {/* Top Bar: Workspace Name + Live MCP Indicator + Repair Mode + Chat Drawer Toggle */}
      <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            {summary?.hasFailures ? (
              <ShieldAlert size={15} className="text-rose-500 flex-shrink-0" />
            ) : (
              <ShieldCheck size={15} className="text-emerald-500 flex-shrink-0" />
            )}
            <h1 className="text-sm font-semibold truncate">
              {snapshot?.workspace.name || "Loading..."}
            </h1>
            <span
              title={
                liveConnected
                  ? "Connected to live MCP & workspace SSE stream (http://localhost:3002/mcp)"
                  : "Reconnecting to live workspace event stream..."
              }
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                liveConnected
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                  : "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700"
              }`}
            >
              <Radio
                size={10}
                className={liveConnected ? "text-emerald-500 animate-pulse" : ""}
              />
              {liveConnected ? "MCP Live" : "Offline"}
            </span>
            {openAnnotationCount > 0 && (
              <button
                type="button"
                onClick={() => setTab("canvas")}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 hover:brightness-95"
                title="Open reviewer annotations waiting for the agent"
              >
                {openAnnotationCount} note{openAnnotationCount !== 1 ? "s" : ""}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {/* Assisted vs Strict Audit mode toggle */}
            <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-0.5 text-[11px] bg-zinc-50 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setRepairMode("assisted")}
                title="Allow up to 2 bounded supersession repairs with full audit trail"
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  repairMode === "assisted"
                    ? "bg-white dark:bg-zinc-800 text-emerald-700 dark:text-emerald-300 shadow-sm font-medium"
                    : "text-zinc-500"
                }`}
              >
                <Shield size={11} />
                Assisted
              </button>
              <button
                type="button"
                onClick={() => setRepairMode("strict")}
                title="Strict audit mode: 0 in-loop repairs (first claim submission is final)"
                className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  repairMode === "strict"
                    ? "bg-white dark:bg-zinc-800 text-amber-700 dark:text-amber-300 shadow-sm font-medium"
                    : "text-zinc-500"
                }`}
              >
                <Lock size={11} />
                Strict Audit
              </button>
            </div>

            {/* Collapsible Chat Drawer button */}
            <button
              type="button"
              onClick={() => setChatDrawerOpen(!chatDrawerOpen)}
              title={
                chatDrawerOpen
                  ? "Collapse built-in chat drawer"
                  : "Open built-in chat drawer"
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                chatDrawerOpen
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                  : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              {chatDrawerOpen ? (
                <>
                  <PanelRightClose size={13} />
                  <span>Hide Chat</span>
                </>
              ) : (
                <>
                  <MessageSquare size={13} />
                  <span>Chat</span>
                  {(snapshot?.messages.length ?? 0) > 0 && (
                    <span className="text-[10px] font-mono px-1 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                      {snapshot?.messages.length}
                    </span>
                  )}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Verified status + warrant-ratio strip */}
        {summary && (
          <div className="flex items-center justify-between gap-2 flex-wrap text-[10px]">
            <div className="flex items-center gap-1.5 flex-wrap font-medium">
              <span className="inline-flex items-center gap-1 text-zinc-500 font-mono mr-1">
                <Database size={11} className="text-zinc-400" />
                {snapshot?.evidence.length ?? 0} ev · {summary.totalActive} active
              </span>
              <span className="text-emerald-600 dark:text-emerald-400">
                {summary.certified} certified
              </span>
              {summary.inferred > 0 && (
                <span className="text-sky-600 dark:text-sky-400">
                  · {summary.inferred} inferred
                </span>
              )}
              {summary.unverified > 0 && (
                <span className="text-amber-600 dark:text-amber-400">
                  · {summary.unverified} unverified
                </span>
              )}
              {summary.premiseFailed > 0 && (
                <span className="text-rose-600 dark:text-rose-400">
                  · {summary.premiseFailed} premise-failed
                </span>
              )}
              {summary.rejected > 0 && (
                <span className="text-red-600 dark:text-red-400">
                  · {summary.rejected} rejected
                </span>
              )}
              {summary.retracted > 0 && (
                <span className="text-zinc-500">
                  · {summary.retracted} retracted
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 flex-wrap">
              {(
                [
                  ["observed", summary.observed],
                  ["declared", summary.declared],
                  ["derived", summary.derived],
                  ["marked", summary.marked],
                ] as const
              ).map(([kind, count]) =>
                count > 0 ? (
                  <span
                    key={kind}
                    className={`text-[9px] font-semibold px-1.5 py-0.2 rounded ${KIND_BADGE[kind]}`}
                  >
                    {count} {kind}
                  </span>
                ) : null
              )}
            </div>
          </div>
        )}
      </div>

      {/* Tab switcher */}
      <div className="px-4 pt-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 flex items-center gap-1 overflow-x-auto">
        {tabs.map(t => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs border-b-2 transition-colors flex-shrink-0 ${
                active
                  ? "border-emerald-500 text-emerald-700 dark:text-emerald-300 font-semibold"
                  : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.count !== undefined && t.count > 0 && (
                <span className="text-[10px] font-mono px-1 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active tab content */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {tab === "canvas" && <CanvasTab />}
        {tab === "claims" && <ClaimsTab />}
        {tab === "dag" && <DagTab />}
        {tab === "evidence" && <EvidenceTab />}
        {tab === "scripts" && <ScriptsTab />}
      </div>
    </section>
  );
}
