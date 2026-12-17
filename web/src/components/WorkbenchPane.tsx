import { useEffect, useMemo, useRef, useState } from "react";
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
  Share2,
  Layers,
  Sigma,
  FlaskConical,
  X,
  ChevronDown,
  ChevronUp,
  Flame,
  RotateCcw,
} from "lucide-react";
import { summarizeLedger } from "../../../core/src/ops.ts";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { groupPromotionsByLayer } from "../lib/eigenius-ui.ts";
import { simulateRetractions } from "../lib/whatif.ts";
import {
  analyzeWorkspaceSensitivity,
  buildEpistemicLenses,
  scenariosEqual,
  type WhatIfScenario,
} from "../lib/whatif-analysis.ts";
import WhatIfImpactList, { type ImpactClaimEntry } from "./WhatIfImpactList.tsx";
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
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const whatIfMode = useWorkspaceStore(s => s.whatIfMode);
  const setWhatIfMode = useWorkspaceStore(s => s.setWhatIfMode);
  const applyWhatIfScenario = useWorkspaceStore(s => s.applyWhatIfScenario);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);
  const toggleWhatIfAttack = useWorkspaceStore(s => s.toggleWhatIfAttack);
  const toggleWhatIfUndercut = useWorkspaceStore(s => s.toggleWhatIfUndercut);
  const clearWhatIf = useWorkspaceStore(s => s.clearWhatIf);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const inspectEigeniusLayer = useWorkspaceStore(s => s.inspectEigeniusLayer);
  const setImpactHighlight = useWorkspaceStore(s => s.setImpactHighlight);
  const getShareUrl = useWorkspaceStore(s => s.getShareUrl);
  const shareNotice = useWorkspaceStore(s => s.shareNotice);
  const dismissShareNotice = useWorkspaceStore(s => s.dismissShareNotice);

  const [whatIfExpanded, setWhatIfExpanded] = useState(true);
  const [shareCopied, setShareCopied] = useState(false);
  const shareTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const handleCopyShareLink = async () => {
    const url = getShareUrl();
    if (!url) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setShareCopied(true);
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
      shareTimerRef.current = window.setTimeout(() => {
        setShareCopied(false);
        shareTimerRef.current = null;
      }, 1800);
    }
  };

  const whatIfSim = useMemo(
    () =>
      snapshot
        ? simulateRetractions(
            snapshot.ledger,
            snapshot.promotions,
            whatIfEvidenceIds,
            whatIfClaimIds,
            whatIfAttackIds,
            whatIfUndercuts
          )
        : null,
    [snapshot, whatIfEvidenceIds, whatIfClaimIds, whatIfAttackIds, whatIfUndercuts]
  );

  const workspaceSensitivity = useMemo(
    () =>
      snapshot && (whatIfMode || whatIfSim?.isActive)
        ? analyzeWorkspaceSensitivity(snapshot.ledger, snapshot.promotions)
        : null,
    [snapshot, whatIfMode, whatIfSim?.isActive]
  );

  const epistemicLenses = useMemo(
    () =>
      snapshot && (whatIfMode || whatIfSim?.isActive)
        ? buildEpistemicLenses(
            snapshot.ledger,
            snapshot.evidence,
            snapshot.promotions
          )
        : [],
    [snapshot, whatIfMode, whatIfSim?.isActive]
  );

  const currentWhatIfScenario: WhatIfScenario = useMemo(
    () => ({
      evidenceIds: whatIfEvidenceIds,
      claimIds: whatIfClaimIds,
      attackIds: whatIfAttackIds,
      undercuts: whatIfUndercuts,
    }),
    [whatIfEvidenceIds, whatIfClaimIds, whatIfAttackIds, whatIfUndercuts]
  );

  const toggleScenarioPreset = (scenario: WhatIfScenario) => {
    if (scenariosEqual(currentWhatIfScenario, scenario)) {
      applyWhatIfScenario({
        evidenceIds: [],
        claimIds: [],
        attackIds: [],
        undercuts: [],
      });
    } else {
      applyWhatIfScenario(scenario);
    }
  };

  const eigeniusLayers = useMemo(
    () => groupPromotionsByLayer(snapshot?.promotions),
    [snapshot?.promotions]
  );

  const {
    brokenClaimItems,
    contestedClaimItems,
    reinstatedClaimItems,
    degradedClaimItems,
    cascadedEvidence,
    invalidatedLayers,
  } = useMemo(() => {
    if (!snapshot || !whatIfSim?.isActive) {
      return {
        brokenClaimItems: [] as ImpactClaimEntry[],
        contestedClaimItems: [] as ImpactClaimEntry[],
        reinstatedClaimItems: [] as ImpactClaimEntry[],
        degradedClaimItems: [] as Array<{
          claim: NonNullable<typeof snapshot>["claims"][number];
          surviving: number;
          total: number;
        }>,
        cascadedEvidence: [] as typeof snapshot extends null
          ? never[]
          : NonNullable<typeof snapshot>["evidence"],
        invalidatedLayers: [] as typeof eigeniusLayers,
      };
    }

    const claimsById = new Map(snapshot.claims.map(c => [c.id, c]));
    const evById = new Map(snapshot.evidence.map(e => [e.id, e]));
    const layersById = new Map(eigeniusLayers.map(l => [l.layerId, l]));

    const brokenClaimItems: ImpactClaimEntry[] = Array.from(
      whatIfSim.brokenClaimIds
    )
      .sort((a, b) => a - b)
      .flatMap(id => {
        const claim = claimsById.get(id);
        if (!claim) return [];
        return [
          {
            claim,
            simulatedStatus: whatIfSim.simulatedClaimStatus.get(id),
            isDirect: whatIfSim.simulatedClaimIds.has(id),
            variant: "broken" as const,
          },
        ];
      });

    const contestedClaimItems: ImpactClaimEntry[] = Array.from(
      whatIfSim.newlyContestedClaimIds
    )
      .sort((a, b) => a - b)
      .flatMap(id => {
        const claim = claimsById.get(id);
        if (!claim) return [];
        return [
          {
            claim,
            simulatedStatus: whatIfSim.simulatedClaimStatus.get(id),
            variant: "contested" as const,
          },
        ];
      });

    const reinstatedClaimItems: ImpactClaimEntry[] = Array.from(
      whatIfSim.reinstatedClaimIds
    )
      .sort((a, b) => a - b)
      .flatMap(id => {
        const claim = claimsById.get(id);
        if (!claim) return [];
        return [
          {
            claim,
            simulatedStatus: whatIfSim.simulatedClaimStatus.get(id),
            variant: "reinstated" as const,
          },
        ];
      });

    const cascadedEvidence = Array.from(whatIfSim.brokenEvidenceIds)
      .filter(id => !whatIfSim.simulatedEvidenceIds.has(id))
      .sort((a, b) => a - b)
      .flatMap(id => {
        const ev = evById.get(id);
        return ev ? [ev] : [];
      });

    const invalidatedLayers = Array.from(whatIfSim.invalidatedLayerIds).map(
      layerId =>
        layersById.get(layerId) ?? {
          layerId,
          branch: "main",
          entries: [],
          claimIds: [],
          evidenceIds: [],
          workspaceEntries: [],
          verdicts: [],
          latestCreatedAt: "",
        }
    );

    const degradedClaimItems = Array.from(whatIfSim.degradedClaimIds.entries())
      .sort(([a], [b]) => a - b)
      .flatMap(([id, info]) => {
        const claim = claimsById.get(id);
        return claim ? [{ claim, surviving: info.surviving, total: info.total }] : [];
      });

    return {
      brokenClaimItems,
      contestedClaimItems,
      reinstatedClaimItems,
      degradedClaimItems,
      cascadedEvidence,
      invalidatedLayers,
    };
  }, [snapshot, whatIfSim, eigeniusLayers]);

  useEffect(() => {
    if (!whatIfSim?.isActive) {
      setWhatIfExpanded(true);
    }
  }, [whatIfSim?.isActive]);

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
  const eigeniusLayerCount = eigeniusLayers.length;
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
              title={`${summary.certified} certified, ${summary.inferred} inferred, ${summary.contested} contested, ${summary.defeated} defeated, ${summary.unverified} unverified, ${summary.premiseFailed + summary.rejected} failed`}
              className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                summary.hasFailures
                  ? "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                  : summary.contested > 0
                    ? "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                    : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
              }`}
            >
              {summary.hasFailures ? (
                <ShieldAlert size={11} />
              ) : (
                <ShieldCheck size={11} />
              )}
              {summary.hasFailures
                ? `${summary.premiseFailed + summary.rejected + summary.defeated} defeated/failed${
                    summary.contested > 0 ? ` · ${summary.contested} contested` : ""
                  }`
                : summary.contested > 0
                  ? `${summary.certified} verified · ${summary.contested} contested`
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

        {/* Right: What-If Toggle, Share Current View + Quiet Chat Drawer Toggle */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              if (whatIfMode || whatIfSim?.isActive) {
                clearWhatIf();
              } else {
                setWhatIfMode(true);
              }
            }}
            disabled={!snapshot}
            title={
              whatIfMode || whatIfSim?.isActive
                ? "Exit What-If counterfactual mode and clear simulation"
                : "Open What-If sensitivity workbench (lenses, keystones, counterfactuals)"
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors flex-shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              whatIfMode || whatIfSim?.isActive
                ? "border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
                : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
            }`}
          >
            <FlaskConical size={13} />
            <span className="hidden md:inline">What-If</span>
            {whatIfSim?.isActive && (
              <span className="font-mono text-[10px] px-1 rounded bg-amber-200/80 dark:bg-amber-900/80 text-amber-950 dark:text-amber-100">
                {whatIfEvidenceIds.length +
                  whatIfClaimIds.length +
                  whatIfAttackIds.length +
                  whatIfUndercuts.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyShareLink}
            disabled={!snapshot}
            title={
              shareCopied
                ? "Link copied to clipboard"
                : "Copy direct link to this exact view"
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors flex-shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              shareCopied
                ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
            }`}
          >
            {shareCopied ? <Check size={13} /> : <Share2 size={13} />}
            <span className="hidden md:inline">
              {shareCopied ? "Copied" : "Share"}
            </span>
          </button>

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
        </div>
      </header>

      {/* Quiet notice when a shared link references a removed workspace/item */}
      {shareNotice && (
        <div className="px-4 py-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900/80 text-[11px] text-zinc-600 dark:text-zinc-300 flex items-center justify-between gap-2">
          <span>{shareNotice}</span>
          <button
            type="button"
            onClick={dismissShareNotice}
            title="Dismiss notice"
            className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* Non-destructive Bidirectional What-If Simulation & Sensitivity Strip */}
      {(whatIfMode || whatIfSim?.isActive) && (() => {
        const isActive = Boolean(whatIfSim?.isActive);
        const hasImpactDetails =
          isActive &&
          (brokenClaimItems.length > 0 ||
            contestedClaimItems.length > 0 ||
            reinstatedClaimItems.length > 0 ||
            degradedClaimItems.length > 0 ||
            cascadedEvidence.length > 0 ||
            invalidatedLayers.length > 0);
        const topKeystones = workspaceSensitivity?.topKeystones.slice(0, 5) ?? [];
        const topLevers =
          workspaceSensitivity?.topReinstatementLevers.slice(0, 4) ?? [];
        return (
          <div className="px-4 py-1.5 border-b border-amber-200 dark:border-amber-900/70 bg-amber-50/90 dark:bg-amber-950/40 text-[11px] space-y-1.5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="inline-flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-300">
                  <FlaskConical size={12} />
                  What-If {isActive ? "(safe preview)" : "Workbench"}
                </span>
                {isActive ? (
                  <>
                <div className="flex items-center gap-1 flex-wrap">
                  {whatIfEvidenceIds.map(id => (
                    <span
                      key={`we-${id}`}
                      className="inline-flex items-center rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 font-mono text-[10px] font-semibold text-amber-900 dark:text-amber-200 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => focusEvidence(id, null)}
                        title={`Inspect E${id + 1} in side pane`}
                        className="px-1.5 py-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                      >
                        E{id + 1}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWhatIfEvidence(id)}
                        title={`Restore E${id + 1} in simulation`}
                        className="px-1 py-0.5 border-l border-amber-200 dark:border-amber-800/80 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                      >
                        <X size={9} />
                      </button>
                    </span>
                  ))}
                  {whatIfClaimIds.map(id => (
                    <span
                      key={`wc-${id}`}
                      className="inline-flex items-center rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 font-mono text-[10px] font-semibold text-amber-900 dark:text-amber-200 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => focusClaim(id, false)}
                        title={`Inspect C${id + 1} in side pane`}
                        className="px-1.5 py-0.5 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                      >
                        C{id + 1}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWhatIfClaim(id)}
                        title={`Restore C${id + 1} in simulation`}
                        className="px-1 py-0.5 border-l border-amber-200 dark:border-amber-800/80 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                      >
                        <X size={9} />
                      </button>
                    </span>
                  ))}
                  {whatIfAttackIds.map(id => (
                    <span
                      key={`wa-${id}`}
                      className="inline-flex items-center rounded bg-white dark:bg-zinc-900 border border-rose-300 dark:border-rose-800 font-mono text-[10px] font-semibold text-rose-800 dark:text-rose-200 overflow-hidden"
                    >
                      <span className="px-1.5 py-0.5 line-through">A{id + 1}</span>
                      <button
                        type="button"
                        onClick={() => toggleWhatIfAttack(id)}
                        title={`Restore attack A${id + 1} in simulation`}
                        className="px-1 py-0.5 border-l border-rose-200 dark:border-rose-800/80 hover:bg-rose-100 dark:hover:bg-rose-900/60"
                      >
                        <X size={9} />
                      </button>
                    </span>
                  ))}
                  {whatIfUndercuts.map((u, idx) => (
                    <span
                      key={`wu-${u.targetClaimId}-${u.targetGroupIdx ?? "all"}-${idx}`}
                      className="inline-flex items-center rounded bg-rose-50 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-800 font-mono text-[10px] font-semibold text-rose-800 dark:text-rose-200 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => focusClaim(u.targetClaimId, false)}
                        className="px-1.5 py-0.5 hover:bg-rose-100 dark:hover:bg-rose-900/60"
                      >
                        ⚡ undercut C{u.targetClaimId + 1}
                        {u.targetGroupIdx != null ? `[g${u.targetGroupIdx}]` : ""}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          toggleWhatIfUndercut(u.targetClaimId, u.targetGroupIdx ?? null)
                        }
                        title="Remove hypothetical undercut"
                        className="px-1 py-0.5 border-l border-rose-200 dark:border-rose-800/80 hover:bg-rose-100 dark:hover:bg-rose-900/60"
                      >
                        <X size={9} />
                      </button>
                    </span>
                  ))}
                </div>
                <span className="text-amber-800/80 dark:text-amber-300/80">
                  → breaks{" "}
                  <strong className="font-semibold text-rose-700 dark:text-rose-400">
                    {whatIfSim!.brokenClaimIds.size}
                  </strong>{" "}
                  claim{whatIfSim!.brokenClaimIds.size !== 1 ? "s" : ""}
                  {whatIfSim!.newlyContestedClaimIds.size > 0 && (
                    <>
                      {" · "}contests{" "}
                      <strong className="font-semibold text-amber-800 dark:text-amber-300">
                        {whatIfSim!.newlyContestedClaimIds.size}
                      </strong>
                    </>
                  )}
                  {whatIfSim!.reinstatedClaimIds.size > 0 && (
                    <>
                      {" · "}reinstates{" "}
                      <strong className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {whatIfSim!.reinstatedClaimIds.size}
                      </strong>{" "}
                      claim{whatIfSim!.reinstatedClaimIds.size !== 1 ? "s" : ""}
                    </>
                  )}
                  {cascadedEvidence.length > 0 && (
                    <>
                      {" · "}cascades{" "}
                      <strong className="font-semibold text-rose-700 dark:text-rose-400">
                        {cascadedEvidence.length}
                      </strong>{" "}
                      derived evidence
                    </>
                  )}
                  {whatIfSim!.invalidatedLayerIds.size > 0 && (
                    <>
                      {" · "}invalidates{" "}
                      <strong className="font-semibold text-rose-700 dark:text-rose-400">
                        {whatIfSim!.invalidatedLayerIds.size}
                      </strong>{" "}
                      Eigenius layer
                      {whatIfSim!.invalidatedLayerIds.size !== 1 ? "s" : ""}
                    </>
                  )}
                  {degradedClaimItems.length > 0 && (
                    <>
                      {" · "}
                      <strong className="font-semibold text-amber-800 dark:text-amber-300">
                        {degradedClaimItems.length}
                      </strong>{" "}
                      survived via backup path
                    </>
                  )}
                </span>

                {/* Compact clickable pills when breakdown is collapsed */}
                {!whatIfExpanded &&
                  (brokenClaimItems.length > 0 ||
                    contestedClaimItems.length > 0 ||
                    reinstatedClaimItems.length > 0 ||
                    degradedClaimItems.length > 0) && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {reinstatedClaimItems.map(({ claim }) => (
                        <button
                          key={`rc-chip-${claim.id}`}
                          type="button"
                          onMouseEnter={() => setImpactHighlight([claim.id])}
                          onMouseLeave={() => setImpactHighlight([])}
                          onClick={() => {
                            setImpactHighlight([]);
                            focusClaim(claim.id, false);
                          }}
                          title={`Reinstated: ${claim.label}: ${claim.meta.statement}`}
                          className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-900/80 transition-colors"
                        >
                          ↑ {claim.label}
                        </button>
                      ))}
                      {brokenClaimItems.map(({ claim }) => (
                        <button
                          key={`bc-chip-${claim.id}`}
                          type="button"
                          onMouseEnter={() => setImpactHighlight([claim.id])}
                          onMouseLeave={() => setImpactHighlight([])}
                          onClick={() => {
                            setImpactHighlight([]);
                            focusClaim(claim.id, false);
                          }}
                          title={`${claim.label}: ${claim.meta.statement} (click to open in inspector)`}
                          className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 hover:bg-rose-200 dark:hover:bg-rose-900/80 transition-colors"
                        >
                          {claim.label}
                        </button>
                      ))}
                      {contestedClaimItems.map(({ claim }) => (
                        <button
                          key={`cc-chip-${claim.id}`}
                          type="button"
                          onMouseEnter={() => setImpactHighlight([claim.id])}
                          onMouseLeave={() => setImpactHighlight([])}
                          onClick={() => {
                            setImpactHighlight([]);
                            focusClaim(claim.id, false);
                          }}
                          title={`Contested: ${claim.label}: ${claim.meta.statement}`}
                          className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-200 hover:bg-amber-200 dark:hover:bg-amber-900/80 transition-colors"
                        >
                          ⚔ {claim.label}
                        </button>
                      ))}
                      {degradedClaimItems.map(({ claim, surviving, total }) => (
                        <button
                          key={`dc-chip-${claim.id}`}
                          type="button"
                          onMouseEnter={() => setImpactHighlight([claim.id])}
                          onMouseLeave={() => setImpactHighlight([])}
                          onClick={() => {
                            setImpactHighlight([]);
                            focusClaim(claim.id, false);
                          }}
                          title={`${claim.label} survives via ${surviving}/${total} support paths: ${claim.meta.statement}`}
                          className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-200 hover:bg-amber-200 dark:hover:bg-amber-900/80 transition-colors"
                        >
                          {claim.label} ({surviving}/{total})
                        </button>
                      ))}
                    </div>
                  )}
                  </>
                ) : (
                  <span className="text-amber-800/80 dark:text-amber-300/80">
                    Pick a lens, keystone, or click any node in Graph / Proofs to test counterfactuals without mutating the ledger.
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {hasImpactDetails && (
                  <button
                    type="button"
                    onClick={() => setWhatIfExpanded(v => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-300/80 dark:border-amber-800/80 bg-white/80 dark:bg-zinc-900/80 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                  >
                    {whatIfExpanded ? (
                      <>
                        <ChevronUp size={11} />
                        Hide list
                      </>
                    ) : (
                      <>
                        <ChevronDown size={11} />
                        Show list
                      </>
                    )}
                  </button>
                )}
                {isActive && (
                  <button
                    type="button"
                    onClick={() =>
                      applyWhatIfScenario({
                        evidenceIds: [],
                        claimIds: [],
                        attackIds: [],
                        undercuts: [],
                      })
                    }
                    className="px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-amber-900 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60"
                  >
                    Clear picks
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearWhatIf}
                  className="px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-amber-900 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60"
                >
                  {isActive ? "Reset" : "Close"}
                </button>
              </div>
            </div>

            {/* Epistemic Lenses (Leave-One-Source-Out) & Top Keystones / Levers */}
            {(epistemicLenses.length > 0 ||
              topKeystones.length > 0 ||
              topLevers.length > 0) && (
              <div className="pt-1 border-t border-amber-200/60 dark:border-amber-900/50 flex items-center gap-x-3 gap-y-1 flex-wrap text-[10px]">
                {epistemicLenses.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="font-semibold uppercase tracking-wider text-amber-800/75 dark:text-amber-300/75 mr-0.5">
                      Lenses:
                    </span>
                    {epistemicLenses.map(lens => {
                      const active = scenariosEqual(
                        currentWhatIfScenario,
                        lens.scenario
                      );
                      return (
                        <button
                          key={lens.id}
                          type="button"
                          onClick={() => toggleScenarioPreset(lens.scenario)}
                          title={`${lens.description} → breaks ${lens.brokenClaims} claim${lens.brokenClaims !== 1 ? "s" : ""}${lens.reinstatedClaims > 0 ? `, reinstates ${lens.reinstatedClaims}` : ""}`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border transition-colors ${
                            active
                              ? "bg-amber-500 border-amber-600 text-white font-semibold shadow-sm"
                              : "bg-white/85 dark:bg-zinc-900/80 border-amber-200/90 dark:border-amber-800/80 text-zinc-700 dark:text-zinc-200 hover:border-amber-400 hover:bg-amber-100/70 dark:hover:bg-amber-900/40"
                          }`}
                        >
                          <span>{lens.label}</span>
                          <span
                            className={`font-mono text-[9px] px-1 rounded ${
                              active
                                ? "bg-amber-600/80 text-white"
                                : lens.brokenClaims > 0
                                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300"
                                  : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                            }`}
                          >
                            {lens.brokenClaims > 0 ? `-${lens.brokenClaims}C` : "0"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {topKeystones.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="inline-flex items-center gap-0.5 font-semibold uppercase tracking-wider text-rose-700/80 dark:text-rose-300/80 mr-0.5">
                      <Flame size={10} />
                      Keystones:
                    </span>
                    {topKeystones.map(ks => {
                      const active = scenariosEqual(
                        currentWhatIfScenario,
                        ks.scenario
                      );
                      return (
                        <button
                          key={`ks-${ks.kind}-${ks.id}`}
                          type="button"
                          onClick={() => toggleScenarioPreset(ks.scenario)}
                          onMouseEnter={() =>
                            setImpactHighlight(ks.brokenClaimIds)
                          }
                          onMouseLeave={() => setImpactHighlight([])}
                          title={`Single point of failure: dropping ${ks.label} breaks ${ks.brokenClaimIds.length} claim${ks.brokenClaimIds.length !== 1 ? "s" : ""}${ks.invalidatedLayerIds.length > 0 ? ` and ${ks.invalidatedLayerIds.length} Eigenius layer${ks.invalidatedLayerIds.length !== 1 ? "s" : ""}` : ""}`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-mono transition-colors ${
                            active
                              ? "bg-rose-600 border-rose-700 text-white font-semibold"
                              : "bg-white/85 dark:bg-zinc-900/80 border-rose-200 dark:border-rose-900/80 text-rose-800 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/60"
                          }`}
                        >
                          <span className="font-bold">{ks.label}</span>
                          <span className="text-[9px] opacity-85">
                            -{ks.brokenClaimIds.length}C
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {topLevers.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="inline-flex items-center gap-0.5 font-semibold uppercase tracking-wider text-emerald-700/85 dark:text-emerald-300/85 mr-0.5">
                      <RotateCcw size={10} />
                      Reinstates:
                    </span>
                    {topLevers.map(lv => {
                      const active = scenariosEqual(
                        currentWhatIfScenario,
                        lv.scenario
                      );
                      return (
                        <button
                          key={`lv-${lv.kind}-${lv.id}`}
                          type="button"
                          onClick={() => toggleScenarioPreset(lv.scenario)}
                          onMouseEnter={() =>
                            setImpactHighlight(lv.reinstatedClaimIds)
                          }
                          onMouseLeave={() => setImpactHighlight([])}
                          title={`Reinstatement lever: dropping ${lv.label} reinstates ${lv.reinstatedClaimIds.length} claim${lv.reinstatedClaimIds.length !== 1 ? "s" : ""}`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-mono transition-colors ${
                            active
                              ? "bg-emerald-600 border-emerald-700 text-white font-semibold"
                              : "bg-white/85 dark:bg-zinc-900/80 border-emerald-200 dark:border-emerald-900/80 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
                          }`}
                        >
                          <span className="font-bold">{lv.label}</span>
                          <span className="text-[9px] opacity-85">
                            +{lv.reinstatedClaimIds.length}C
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {whatIfExpanded && hasImpactDetails && (
              <div className="mt-1.5 pt-1.5 border-t border-amber-200/70 dark:border-amber-900/60 space-y-1.5">
                {reinstatedClaimItems.length > 0 && (
                  <WhatIfImpactList
                    items={reinstatedClaimItems}
                    maxHeightClass="max-h-36"
                  />
                )}

                {contestedClaimItems.length > 0 && (
                  <WhatIfImpactList
                    items={contestedClaimItems}
                    maxHeightClass="max-h-36"
                  />
                )}

                {brokenClaimItems.length > 0 && (
                  <WhatIfImpactList items={brokenClaimItems} maxHeightClass="max-h-36" />
                )}

                {degradedClaimItems.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                    <span className="text-amber-800/80 dark:text-amber-300/80 font-medium">
                      Survived via backup path (∨):
                    </span>
                    {degradedClaimItems.map(({ claim, surviving, total }) => (
                      <button
                        key={`dci-${claim.id}`}
                        type="button"
                        onMouseEnter={() => setImpactHighlight([claim.id])}
                        onMouseLeave={() => setImpactHighlight([])}
                        onClick={() => {
                          setImpactHighlight([]);
                          focusClaim(claim.id, false);
                        }}
                        title={`${claim.label} survives via ${surviving}/${total} disjunctive support paths: ${claim.meta.statement}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 dark:bg-zinc-900/80 border border-amber-300 dark:border-amber-800 font-mono text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                      >
                        <span className="font-bold">{claim.label}</span>
                        <span className="text-amber-700 dark:text-amber-300">
                          {surviving}/{total} paths
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {cascadedEvidence.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                    <span className="text-amber-800/80 dark:text-amber-300/80 font-medium">
                      Cascaded evidence:
                    </span>
                    {cascadedEvidence.map(ev => (
                      <button
                        key={`cev-${ev.id}`}
                        type="button"
                        onClick={() => focusEvidence(ev.id, null)}
                        title={`Inspect ${ev.label} (${ev.meta.toolName}) in side pane`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 dark:bg-zinc-900/80 border border-rose-200 dark:border-rose-900 font-mono text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/60"
                      >
                        <span className="font-bold">{ev.label}</span>
                        <span className="text-zinc-500 dark:text-zinc-400">
                          {ev.meta.toolName.split("__").pop()}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {invalidatedLayers.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                    <span className="text-amber-800/80 dark:text-amber-300/80 font-medium">
                      Invalidated Eigenius layers:
                    </span>
                    {invalidatedLayers.map(layer => (
                      <button
                        key={`inv-layer-${layer.layerId}`}
                        type="button"
                        onClick={() => inspectEigeniusLayer(layer.layerId)}
                        title={`Inspect Eigenius layer ${layer.branch} @ ${layer.layerId} in side pane`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 dark:bg-zinc-900/80 border border-indigo-200 dark:border-indigo-900 font-mono text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60"
                      >
                        <Layers size={10} />
                        <span>
                          {layer.branch} @ {layer.layerId.slice(0, 8)}…
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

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
