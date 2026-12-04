import { useEffect, useMemo, useState } from "react";
import {
  GitBranch,
  BookOpen,
  ShieldCheck,
  ShieldAlert,
  FileSearch,
  Code2,
  MessageSquare,
  PanelLeftOpen,
  PanelRightClose,
  Pencil,
  Check,
  Layers,
  Sigma,
  FlaskConical,
  X,
} from "lucide-react";
import { summarizeLedger } from "../../../core/src/ops.ts";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { groupPromotionsByLayer } from "../lib/eigenius-ui.ts";
import { simulateRetractions } from "../lib/whatif.ts";
import EvidenceGraph from "./workbench/EvidenceGraph.tsx";
import ProofsTab from "./workbench/ProofsTab.tsx";
import CanvasTab from "./workbench/CanvasTab.tsx";
import EigeniusTab from "./workbench/EigeniusTab.tsx";
import ClaimsTab from "./workbench/ClaimsTab.tsx";
import EvidenceTab from "./workbench/EvidenceTab.tsx";
import ScriptsTab from "./workbench/ScriptsTab.tsx";
import type { WorkbenchTab } from "../types.ts";

export default function WorkbenchPane() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const tab = useWorkspaceStore(s => s.workbenchTab);
  const setTab = useWorkspaceStore(s => s.setWorkbenchTab);
  const liveConnected = useWorkspaceStore(s => s.liveConnected);
  const sidebarOpen = useWorkspaceStore(s => s.sidebarOpen);
  const setSidebarOpen = useWorkspaceStore(s => s.setSidebarOpen);
  const chatDrawerOpen = useWorkspaceStore(s => s.chatDrawerOpen);
  const setChatDrawerOpen = useWorkspaceStore(s => s.setChatDrawerOpen);
  const renameWorkspace = useWorkspaceStore(s => s.renameWorkspace);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);
  const clearWhatIf = useWorkspaceStore(s => s.clearWhatIf);

  const whatIfSim = useMemo(
    () =>
      snapshot
        ? simulateRetractions(
            snapshot.ledger,
            snapshot.promotions,
            whatIfEvidenceIds,
            whatIfClaimIds
          )
        : null,
    [snapshot, whatIfEvidenceIds, whatIfClaimIds]
  );

  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState("");

  useEffect(() => {
    setEditingName(false);
  }, [snapshot?.workspace.id]);

  // Computed directly via the LemmaScript/Dafny-verified core
  const summary = snapshot ? summarizeLedger(snapshot.ledger.claims) : null;
  const openAnnotationCount = (snapshot?.annotations || []).filter(
    a => a.status === "open"
  ).length;
  const eigeniusLayerCount = groupPromotionsByLayer(snapshot?.promotions).length;
  const derivedProofCount = (snapshot?.claims || []).filter(
    c =>
      c.status !== "superseded" &&
      c.status !== "retracted" &&
      c.premises.length > 0
  ).length;

  const commitRename = async () => {
    setEditingName(false);
    if (draftName.trim() && draftName.trim() !== snapshot?.workspace.name) {
      await renameWorkspace(draftName.trim());
    }
  };

  const tabs: Array<{
    id: WorkbenchTab;
    label: string;
    count?: number;
    icon: React.ReactNode;
  }> = [
    {
      id: "graph",
      label: "Graph",
      icon: <GitBranch size={13} />,
    },
    {
      id: "proofs",
      label: "Proofs",
      count: derivedProofCount,
      icon: <Sigma size={13} />,
    },
    {
      id: "canvas",
      label: "Notebook",
      count: snapshot?.views.length ?? 0,
      icon: <BookOpen size={13} />,
    },
    {
      id: "eigenius",
      label: "Eigenius",
      count: eigeniusLayerCount,
      icon: <Layers size={13} />,
    },
    {
      id: "claims",
      label: "Claims",
      count: summary?.totalActive ?? 0,
      icon: <ShieldCheck size={13} />,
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
      count: snapshot?.scripts.length || undefined,
      icon: <Code2 size={13} />,
    },
  ];

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-zinc-50/40 dark:bg-zinc-950">
      {/* Single Calm Top Header Bar */}
      <header className="h-13 px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 flex items-center justify-between gap-3">
        {/* Left: Optional Sidebar Re-open + Workspace Title (click to rename) + quiet health & MCP live dot */}
        <div className="flex items-center gap-2.5 min-w-0">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              title="Show sidebar (⌘B)"
              className="p-1.5 -ml-1 rounded-md text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors flex-shrink-0"
            >
              <PanelLeftOpen size={15} />
            </button>
          )}
          {editingName ? (
            <form
              onSubmit={e => {
                e.preventDefault();
                commitRename();
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                value={draftName}
                onChange={e => setDraftName(e.target.value)}
                onBlur={commitRename}
                autoFocus
                className="text-sm font-semibold rounded-md border border-emerald-400 bg-white dark:bg-zinc-950 px-2 py-0.5 focus:outline-none w-48"
              />
              <button
                type="submit"
                className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              >
                <Check size={13} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftName(snapshot?.workspace.name || "");
                setEditingName(true);
              }}
              title="Click to rename workspace"
              className="group flex items-center gap-1.5 min-w-0 text-left"
            >
              <h1 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate max-w-[220px]">
                {snapshot?.workspace.name || "Loading..."}
              </h1>
              <Pencil
                size={11}
                className="text-zinc-400 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0"
              />
            </button>
          )}

          {/* Quiet live indicator dot */}
          <span
            title={
              liveConnected
                ? "Live MCP connected (http://localhost:3002/mcp)"
                : "Reconnecting to live stream..."
            }
            className={`w-2 h-2 rounded-full flex-shrink-0 ${
              liveConnected ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-700"
            }`}
          />

          {/* Compact verified health pill */}
          {summary && summary.totalActive > 0 && (
            <span
              title={`${summary.certified} certified, ${summary.inferred} inferred, ${summary.unverified} unverified, ${summary.premiseFailed + summary.rejected} failed`}
              className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                summary.hasFailures
                  ? "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                  : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
              }`}
            >
              {summary.hasFailures ? (
                <ShieldAlert size={11} />
              ) : (
                <ShieldCheck size={11} />
              )}
              {summary.hasFailures
                ? `${summary.premiseFailed + summary.rejected} issue${
                    summary.premiseFailed + summary.rejected !== 1 ? "s" : ""
                  }`
                : `${summary.certified}/${summary.totalActive} verified`}
            </span>
          )}

          {openAnnotationCount > 0 && (
            <button
              type="button"
              onClick={() => setTab("canvas")}
              className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
              title="Open reviewer notes waiting for your MCP agent"
            >
              {openAnnotationCount} open note{openAnnotationCount !== 1 ? "s" : ""}
            </button>
          )}
        </div>

        {/* Center: Clean Segmented View Switcher */}
        <nav className="inline-flex items-center rounded-lg bg-zinc-100/90 dark:bg-zinc-800/80 p-0.5 gap-0.5">
          {tabs.map(t => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition-all ${
                  active
                    ? "bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
                {t.count !== undefined && t.count > 0 && (
                  <span className="text-[10px] font-mono text-zinc-400">
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Quiet Chat Drawer Toggle */}
        <button
          type="button"
          onClick={() => setChatDrawerOpen(!chatDrawerOpen)}
          title={chatDrawerOpen ? "Hide built-in chat" : "Open built-in chat"}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors flex-shrink-0 ${
            chatDrawerOpen
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
              : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
          }`}
        >
          {chatDrawerOpen ? <PanelRightClose size={13} /> : <MessageSquare size={13} />}
          <span className="hidden md:inline">Chat</span>
        </button>
      </header>

      {/* Non-destructive What-If Simulation Strip */}
      {whatIfSim?.isActive && (
        <div className="px-4 py-1.5 border-b border-amber-200 dark:border-amber-900/70 bg-amber-50/90 dark:bg-amber-950/40 flex items-center justify-between gap-3 text-[11px] flex-wrap">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300">
              <FlaskConical size={12} />
              What-If (safe preview)
            </span>
            <div className="flex items-center gap-1 flex-wrap">
              {whatIfEvidenceIds.map(id => (
                <button
                  key={`we-${id}`}
                  type="button"
                  onClick={() => toggleWhatIfEvidence(id)}
                  title="Click to restore in simulation"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 font-mono text-[10px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                >
                  E{id + 1}
                  <X size={9} />
                </button>
              ))}
              {whatIfClaimIds.map(id => (
                <button
                  key={`wc-${id}`}
                  type="button"
                  onClick={() => toggleWhatIfClaim(id)}
                  title="Click to restore in simulation"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 font-mono text-[10px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                >
                  C{id + 1}
                  <X size={9} />
                </button>
              ))}
            </div>
            <span className="text-amber-800/80 dark:text-amber-300/80">
              → breaks{" "}
              <strong className="font-semibold text-rose-700 dark:text-rose-400">
                {whatIfSim.brokenClaimIds.size}
              </strong>{" "}
              claim{whatIfSim.brokenClaimIds.size !== 1 ? "s" : ""}
              {whatIfSim.invalidatedLayerIds.size > 0 && (
                <>
                  {" · "}invalidates{" "}
                  <strong className="font-semibold text-rose-700 dark:text-rose-400">
                    {whatIfSim.invalidatedLayerIds.size}
                  </strong>{" "}
                  Eigenius layer
                  {whatIfSim.invalidatedLayerIds.size !== 1 ? "s" : ""}
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={clearWhatIf}
            className="px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-amber-900 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 shrink-0"
          >
            Reset
          </button>
        </div>
      )}

      {/* Main Content Surface */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {tab === "graph" && <EvidenceGraph />}
        {tab === "proofs" && <ProofsTab />}
        {tab === "canvas" && <CanvasTab />}
        {tab === "eigenius" && <EigeniusTab />}
        {tab === "claims" && <ClaimsTab />}
        {tab === "evidence" && <EvidenceTab />}
        {tab === "scripts" && <ScriptsTab />}
      </div>
    </section>
  );
}
