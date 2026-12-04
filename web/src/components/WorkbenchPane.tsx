import {
  ShieldCheck,
  ShieldAlert,
  FileSearch,
  GitBranch,
  Database,
  Code2,
} from "lucide-react";
import { summarizeLedger } from "../../../core/src/ops.ts";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { KIND_BADGE } from "../lib/epistemic-ui.ts";
import ClaimsTab from "./workbench/ClaimsTab.tsx";
import DagTab from "./workbench/DagTab.tsx";
import EvidenceTab from "./workbench/EvidenceTab.tsx";
import ScriptsTab from "./workbench/ScriptsTab.tsx";
import type { WorkbenchTab } from "../types.ts";

export default function WorkbenchPane() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const tab = useWorkspaceStore(s => s.workbenchTab);
  const setTab = useWorkspaceStore(s => s.setWorkbenchTab);

  // Computed directly via the LemmaScript/Dafny-verified core (zero drift!)
  const summary = snapshot ? summarizeLedger(snapshot.ledger.claims) : null;

  const tabs: Array<{ id: WorkbenchTab; label: string; count?: number; icon: React.ReactNode }> = [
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
    <section className="w-[46%] min-w-[380px] max-w-[740px] flex flex-col bg-zinc-50/50 dark:bg-zinc-950/60">
      {/* Persistent Epistemic Health Bar */}
      <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {summary?.hasFailures ? (
              <ShieldAlert size={14} className="text-rose-500" />
            ) : (
              <ShieldCheck size={14} className="text-emerald-500" />
            )}
            <span>Evidence & Claim Workbench</span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 font-mono">
            <Database size={11} className="text-zinc-400" />
            <span>{snapshot?.evidence.length ?? 0} ev</span>
            <span>·</span>
            <span>{summary?.totalActive ?? 0} active</span>
          </div>
        </div>

        {/* Verified status + warrant-ratio strip */}
        {summary && (
          <div className="flex items-center justify-between gap-2 flex-wrap text-[10px]">
            <div className="flex items-center gap-1.5 flex-wrap font-medium">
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
      <div className="px-3 pt-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 flex items-center gap-1">
        {tabs.map(t => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs border-b-2 transition-colors ${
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
        {tab === "claims" && <ClaimsTab />}
        {tab === "dag" && <DagTab />}
        {tab === "evidence" && <EvidenceTab />}
        {tab === "scripts" && <ScriptsTab />}
      </div>
    </section>
  );
}
