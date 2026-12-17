import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Eye,
  EyeOff,
  AlertTriangle,
  Database,
  FileText,
  Table2,
  Grid3X3,
  BarChart3,
  MessageSquare,
  CheckCircle2,
  Sparkles,
  XCircle,
  ShieldAlert,
  ShieldOff,
  Swords,
  Ban,
  History,
  Layers,
  FlaskConical,
  Flame,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import {
  formatVerdictLabel,
  groupPromotionsByLayer,
  isFailedVerdict,
  isVerifiedVerdict,
  verdictBadgeStyle,
  type EigeniusLayerSummary,
} from "../../lib/eigenius-ui.ts";
import { simulateRetractions } from "../../lib/whatif.ts";
import { analyzeWorkspaceSensitivity } from "../../lib/whatif-analysis.ts";
import type {
  BriefViewSpec,
  CanvasViewRecord,
  ChartViewSpec,
  ClaimStatus,
  HydratedClaim,
  HydratedEvidence,
  MatrixViewSpec,
  TableViewSpec,
} from "../../types.ts";

type GraphNodeKind = "evidence" | "claim" | "view" | "eigenius";

interface GraphNode {
  key: string; // "ev:0" | "cl:1" | "view:<id>" | "eigenius:<layerId>"
  kind: GraphNodeKind;
  col: number;
  x: number;
  y: number;
  width: number;
  height: number;
  evidence?: HydratedEvidence;
  claim?: HydratedClaim;
  view?: CanvasViewRecord;
  eigeniusLayer?: EigeniusLayerSummary;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind:
    | "derives"
    | "grounds"
    | "premise"
    | "cites"
    | "supersedes"
    | "promotes"
    | "rebuts"
    | "undercuts";
  attackId?: number;
  attackLabel?: string;
  attackReasoning?: string;
}

function extractViewRefs(view: CanvasViewRecord): {
  evidenceIds: Set<number>;
  claimIds: Set<number>;
} {
  const evidenceIds = new Set<number>();
  const claimIds = new Set<number>();
  const addIds = (e?: number[], c?: number[]) => {
    for (const id of e || []) evidenceIds.add(id);
    for (const id of c || []) claimIds.add(id);
  };

  if (view.kind === "table") {
    const spec = view.spec as TableViewSpec;
    for (const r of spec.rows || []) addIds(r.evidenceIds, r.claimIds);
  } else if (view.kind === "matrix") {
    const spec = view.spec as MatrixViewSpec;
    for (const r of spec.rows || []) {
      for (const cell of Object.values(r.cells || {})) {
        // Don't wire gap cells pointing to failed tools as "broken" edges
        if (cell.polarity !== "gap") {
          addIds(cell.evidenceIds, cell.claimIds);
        }
      }
    }
  } else if (view.kind === "brief") {
    const spec = view.spec as BriefViewSpec;
    for (const sec of spec.sections || []) addIds(sec.evidenceIds, sec.claimIds);
  } else if (view.kind === "chart") {
    const spec = view.spec as ChartViewSpec;
    addIds(spec.evidenceIds, spec.claimIds);
    for (const d of spec.data || []) {
      if (typeof d.evidenceId === "number") evidenceIds.add(d.evidenceId);
      if (typeof d.claimId === "number") claimIds.add(d.claimId);
    }
  }
  return { evidenceIds, claimIds };
}

function claimStatusDot(status: ClaimStatus) {
  switch (status) {
    case "certified":
      return <CheckCircle2 size={12} className="text-emerald-500 flex-shrink-0" />;
    case "inferred":
      return <Sparkles size={12} className="text-sky-500 flex-shrink-0" />;
    case "contested":
      return <Swords size={12} className="text-amber-600 dark:text-amber-400 flex-shrink-0" />;
    case "defeated":
      return <ShieldOff size={12} className="text-rose-600 flex-shrink-0" />;
    case "unverified":
      return <AlertTriangle size={12} className="text-amber-500 flex-shrink-0" />;
    case "premise_failed":
      return <XCircle size={12} className="text-rose-500 flex-shrink-0" />;
    case "rejected":
      return <ShieldAlert size={12} className="text-red-500 flex-shrink-0" />;
    case "retracted":
      return <Ban size={12} className="text-zinc-400 flex-shrink-0" />;
    case "superseded":
      return <History size={12} className="text-zinc-400 flex-shrink-0" />;
  }
}

function viewKindIcon(kind: CanvasViewRecord["kind"]) {
  switch (kind) {
    case "brief":
      return <FileText size={13} className="text-emerald-600 dark:text-emerald-400" />;
    case "matrix":
      return <Grid3X3 size={13} className="text-violet-600 dark:text-violet-400" />;
    case "table":
      return <Table2 size={13} className="text-sky-600 dark:text-sky-400" />;
    case "chart":
      return <BarChart3 size={13} className="text-amber-600 dark:text-amber-400" />;
  }
}

function shortToolName(toolName: string): { server: string; tool: string } {
  const idx = toolName.indexOf("__");
  if (idx === -1) return { server: "script", tool: toolName };
  return { server: toolName.slice(0, idx), tool: toolName.slice(idx + 2) };
}

export default function EvidenceGraph() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const inspectorTarget = useWorkspaceStore(s => s.inspectorTarget);
  const impactHighlightClaimIds = useWorkspaceStore(s => s.impactHighlightClaimIds);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const whatIfMode = useWorkspaceStore(s => s.whatIfMode);
  const setWhatIfMode = useWorkspaceStore(s => s.setWhatIfMode);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);
  const toggleWhatIfAttack = useWorkspaceStore(s => s.toggleWhatIfAttack);
  const showSuperseded = useWorkspaceStore(s => s.showSuperseded);
  const setShowSuperseded = useWorkspaceStore(s => s.setShowSuperseded);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const inspectView = useWorkspaceStore(s => s.inspectView);
  const inspectEigeniusLayer = useWorkspaceStore(s => s.inspectEigeniusLayer);
  const closeInspector = useWorkspaceStore(s => s.closeInspector);
  const setWorkbenchTab = useWorkspaceStore(s => s.setWorkbenchTab);

  const showFailedEv = useWorkspaceStore(s => s.graphShowFailedEv);
  const setShowFailedEv = useWorkspaceStore(s => s.setGraphShowFailedEv);
  const showViewsCol = useWorkspaceStore(s => s.graphShowViewsCol);
  const setShowViewsCol = useWorkspaceStore(s => s.setGraphShowViewsCol);
  const showEigeniusCol = useWorkspaceStore(s => s.graphShowEigeniusCol);
  const setShowEigeniusCol = useWorkspaceStore(s => s.setGraphShowEigeniusCol);
  const showAttacks = useWorkspaceStore(s => s.graphShowAttacks);
  const setShowAttacks = useWorkspaceStore(s => s.setGraphShowAttacks);
  const focusAttacksOnly = useWorkspaceStore(s => s.graphFocusAttacksOnly);
  const setFocusAttacksOnly = useWorkspaceStore(s => s.setGraphFocusAttacksOnly);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredAttackId, setHoveredAttackId] = useState<number | null>(null);
  const [showKeystones, setShowKeystones] = useState(false);

  const workspaceSensitivity = useMemo(
    () =>
      snapshot && (showKeystones || whatIfMode)
        ? analyzeWorkspaceSensitivity(snapshot.ledger, snapshot.promotions)
        : null,
    [snapshot, showKeystones, whatIfMode]
  );

  // Pan & Zoom state
  const containerRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState({ x: 32, y: 32, scale: 1 });
  const dragRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({ dragging: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false });

  const failedOrEmptyCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.evidence.filter(e => e.status !== "valid").length;
  }, [snapshot]);

  const validEvidenceCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.evidence.filter(e => e.status === "valid").length;
  }, [snapshot]);

  const effectiveShowFailed = showFailedEv || validEvidenceCount === 0;

  // Annotation counts per node key
  const annotationCounts = useMemo(() => {
    const map = new Map<string, { open: number; disputed: boolean }>();
    for (const ann of snapshot?.annotations || []) {
      if (ann.status !== "open") continue;
      const key =
        ann.targetType === "evidence"
          ? `ev:${ann.targetId}`
          : ann.targetType === "claim"
            ? `cl:${ann.targetId}`
            : ann.targetType === "view"
              ? `view:${ann.targetId}`
              : "";
      if (!key) continue;
      const prev = map.get(key) || { open: 0, disputed: false };
      map.set(key, {
        open: prev.open + 1,
        disputed: prev.disputed || ann.stance === "disputed",
      });
    }
    return map;
  }, [snapshot?.annotations]);

  // Latest Eigenius promotion record per node key
  const promotionsByKey = useMemo(() => {
    const map = new Map<
      string,
      { branch: string; layerId: string; verdict?: string }
    >();
    for (const p of snapshot?.promotions || []) {
      const key =
        p.targetType === "evidence"
          ? `ev:${p.targetId}`
          : p.targetType === "claim"
            ? `cl:${p.targetId}`
            : "";
      if (key && !map.has(key)) {
        map.set(key, {
          branch: p.branch,
          layerId: p.layerId,
          verdict: p.verdict,
        });
      }
    }
    return map;
  }, [snapshot?.promotions]);

  const eigeniusLayers = useMemo(
    () => groupPromotionsByLayer(snapshot?.promotions),
    [snapshot?.promotions]
  );

  // Build layered DAG layout
  const { nodes, edges, colHeaders, graphWidth, graphHeight } = useMemo(() => {
    if (!snapshot) {
      return {
        nodes: [] as GraphNode[],
        edges: [] as GraphEdge[],
        colHeaders: [] as Array<{ col: number; x: number; label: string; count: number }>,
        graphWidth: 800,
        graphHeight: 500,
      };
    }

    const visibleEv = snapshot.evidence.filter(
      e => effectiveShowFailed || e.status === "valid"
    );
    const visibleEvSet = new Set(visibleEv.map(e => e.id));

    const visibleClaims = snapshot.claims.filter(
      c => showSuperseded || c.status !== "superseded"
    );
    const claimById = new Map<number, HydratedClaim>();
    for (const c of snapshot.claims) claimById.set(c.id, c);

    // Column assignment:
    // Col 0: Raw evidence (derivedFrom.length === 0)
    // Col 1 (optional): Derived evidence (derivedFrom.length > 0)
    // Next cols: Claims by premise depth (0, 1, 2, ...)
    // Final col (optional): Published Canvas Views
    const rawEv = visibleEv.filter(e => e.derivedFrom.length === 0);
    const derivedEv = visibleEv.filter(e => e.derivedFrom.length > 0);
    const hasDerivedCol = derivedEv.length > 0;

    const claimColOffset = hasDerivedCol ? 2 : 1;

    const depthMemo = new Map<number, number>();
    const getClaimDepth = (id: number, stack = new Set<number>()): number => {
      if (depthMemo.has(id)) return depthMemo.get(id)!;
      if (stack.has(id)) return 0;
      stack.add(id);
      const c = claimById.get(id);
      let maxP = -1;
      for (const p of c?.premises || []) {
        if (claimById.has(p)) {
          maxP = Math.max(maxP, getClaimDepth(p, stack));
        }
      }
      stack.delete(id);
      const d = maxP + 1;
      depthMemo.set(id, d);
      return d;
    };

    let maxClaimDepth = -1;
    const claimCols = new Map<number, HydratedClaim[]>();
    for (const c of visibleClaims) {
      const d = getClaimDepth(c.id);
      maxClaimDepth = Math.max(maxClaimDepth, d);
      const bucket = claimCols.get(d) || [];
      bucket.push(c);
      claimCols.set(d, bucket);
    }

    const visibleViews = showViewsCol ? snapshot.views : [];
    const viewCol =
      maxClaimDepth >= 0 ? claimColOffset + maxClaimDepth + 1 : claimColOffset;

    const visibleEigenius = showEigeniusCol ? eigeniusLayers : [];
    const eigeniusCol = visibleViews.length > 0 ? viewCol + 1 : viewCol;

    // Geometry constants
    const EV_W = 228;
    const EV_H = 82;
    const CL_W = 276;
    const CL_H = 104;
    const VW_W = 236;
    const VW_H = 84;
    const EG_W = 252;
    const EG_H = 106;
    const COL_GAP = 104;
    const ROW_GAP = 20;
    const HEADER_H = 44;

    // Determine column widths & x positions
    const colWidths = new Map<number, number>();
    colWidths.set(0, EV_W);
    if (hasDerivedCol) colWidths.set(1, EV_W);
    for (let d = 0; d <= maxClaimDepth; d++) {
      colWidths.set(claimColOffset + d, CL_W);
    }
    if (visibleViews.length > 0) colWidths.set(viewCol, VW_W);
    if (visibleEigenius.length > 0) colWidths.set(eigeniusCol, EG_W);

    const activeCols = [...colWidths.keys()].sort((a, b) => a - b);
    const colX = new Map<number, number>();
    let curX = 24;
    for (const col of activeCols) {
      colX.set(col, curX);
      curX += (colWidths.get(col) || 240) + COL_GAP;
    }

    const nodeMap = new Map<string, GraphNode>();
    const allNodes: GraphNode[] = [];
    const headers: Array<{ col: number; x: number; label: string; count: number }> = [];

    // Sort raw evidence: valid first (in order of number of claims grounded desc, then id), then failed/empty
    const claimCountByEv = new Map<number, number>();
    for (const c of visibleClaims) {
      if (c.evidenceId.tag === "present") {
        claimCountByEv.set(
          c.evidenceId.id,
          (claimCountByEv.get(c.evidenceId.id) || 0) + 1
        );
      }
    }
    const sortedRawEv = [...rawEv].sort((a, b) => {
      const av = a.status === "valid" ? 0 : 1;
      const bv = b.status === "valid" ? 0 : 1;
      if (av !== bv) return av - bv;
      return a.id - b.id;
    });

    const placeColumn = (
      col: number,
      items: Array<{
        key: string;
        kind: GraphNodeKind;
        width: number;
        height: number;
        evidence?: HydratedEvidence;
        claim?: HydratedClaim;
        view?: CanvasViewRecord;
        eigeniusLayer?: EigeniusLayerSummary;
      }>,
      label: string
    ) => {
      const x = colX.get(col) ?? 24;
      headers.push({ col, x, label, count: items.length });
      let y = HEADER_H;
      for (const item of items) {
        const node: GraphNode = {
          ...item,
          col,
          x,
          y,
        };
        nodeMap.set(node.key, node);
        allNodes.push(node);
        y += item.height + ROW_GAP;
      }
    };

    // Place Col 0: Raw Evidence
    placeColumn(
      0,
      sortedRawEv.map(ev => ({
        key: `ev:${ev.id}`,
        kind: "evidence",
        width: EV_W,
        height: EV_H,
        evidence: ev,
      })),
      "Evidence Sources"
    );

    // Place Col 1: Derived Evidence (sorted by average parent Y)
    if (hasDerivedCol) {
      const sortedDerived = [...derivedEv].sort((a, b) => {
        const avgY = (ev: HydratedEvidence) => {
          const ys = ev.derivedFrom
            .map(p => nodeMap.get(`ev:${p}`)?.y)
            .filter((v): v is number => v !== undefined);
          return ys.length ? ys.reduce((s, v) => s + v, 0) / ys.length : ev.id * 100;
        };
        return avgY(a) - avgY(b);
      });
      placeColumn(
        1,
        sortedDerived.map(ev => ({
          key: `ev:${ev.id}`,
          kind: "evidence",
          width: EV_W,
          height: EV_H,
          evidence: ev,
        })),
        "Derived Computations"
      );
    }

    // Place Claim columns sorted by barycenter of upstream nodes
    for (let d = 0; d <= maxClaimDepth; d++) {
      const list = claimCols.get(d) || [];
      const sortedClaims = [...list].sort((a, b) => {
        const avgY = (c: HydratedClaim) => {
          const ys: number[] = [];
          if (c.evidenceId.tag === "present") {
            const n = nodeMap.get(`ev:${c.evidenceId.id}`);
            if (n) ys.push(n.y);
          }
          for (const p of c.premises) {
            const n = nodeMap.get(`cl:${p}`);
            if (n) ys.push(n.y);
          }
          return ys.length ? ys.reduce((s, v) => s + v, 0) / ys.length : c.id * 100;
        };
        const diff = avgY(a) - avgY(b);
        return diff !== 0 ? diff : a.id - b.id;
      });
      placeColumn(
        claimColOffset + d,
        sortedClaims.map(c => ({
          key: `cl:${c.id}`,
          kind: "claim",
          width: CL_W,
          height: CL_H,
          claim: c,
        })),
        d === 0 ? "Verified Claims" : `Synthesis Layer ${d}`
      );
    }

    // Place Views column
    if (visibleViews.length > 0) {
      placeColumn(
        viewCol,
        visibleViews.map(v => ({
          key: `view:${v.id}`,
          kind: "view",
          width: VW_W,
          height: VW_H,
          view: v,
        })),
        "Notebook Views"
      );
    }

    // Place Eigenius Kernel column
    if (visibleEigenius.length > 0) {
      placeColumn(
        eigeniusCol,
        visibleEigenius.map(layer => ({
          key: `eigenius:${layer.layerId}`,
          kind: "eigenius",
          width: EG_W,
          height: EG_H,
          eigeniusLayer: layer,
        })),
        "Eigenius Kernel"
      );
    }

    // Vertically center shorter columns relative to the tallest column so curves look balanced!
    const colHeights = new Map<number, number>();
    let maxColBottom = HEADER_H + 120;
    for (const n of allNodes) {
      const bottom = n.y + n.height;
      colHeights.set(n.col, Math.max(colHeights.get(n.col) || HEADER_H, bottom));
      maxColBottom = Math.max(maxColBottom, bottom);
    }
    const usableH = maxColBottom - HEADER_H;
    for (const n of allNodes) {
      const ch = (colHeights.get(n.col) || HEADER_H) - HEADER_H;
      const offset = Math.max(0, Math.round((usableH - ch) / 2));
      n.y += offset;
    }

    // Build Edges
    const allEdges: GraphEdge[] = [];
    for (const ev of visibleEv) {
      for (const parentId of ev.derivedFrom) {
        if (visibleEvSet.has(parentId)) {
          allEdges.push({
            id: `der:${parentId}->${ev.id}`,
            from: `ev:${parentId}`,
            to: `ev:${ev.id}`,
            kind: "derives",
          });
        }
      }
    }

    for (const c of visibleClaims) {
      if (c.evidenceId.tag === "present" && visibleEvSet.has(c.evidenceId.id)) {
        allEdges.push({
          id: `gnd:${c.evidenceId.id}->${c.id}`,
          from: `ev:${c.evidenceId.id}`,
          to: `cl:${c.id}`,
          kind: "grounds",
        });
      }
      for (const p of c.premises) {
        if (nodeMap.has(`cl:${p}`)) {
          allEdges.push({
            id: `prm:${p}->${c.id}`,
            from: `cl:${p}`,
            to: `cl:${c.id}`,
            kind: "premise",
          });
        }
      }
      if (
        showSuperseded &&
        c.supersedes.tag === "present" &&
        nodeMap.has(`cl:${c.supersedes.id}`)
      ) {
        allEdges.push({
          id: `sup:${c.supersedes.id}->${c.id}`,
          from: `cl:${c.supersedes.id}`,
          to: `cl:${c.id}`,
          kind: "supersedes",
        });
      }
    }

    if (showAttacks) {
      for (const atk of snapshot.attacks || []) {
        if (atk.retracted && !showSuperseded) continue;
        const fromKey = `cl:${atk.attackerId}`;
        const toKey = `cl:${atk.targetClaimId}`;
        if (nodeMap.has(fromKey) && nodeMap.has(toKey)) {
          allEdges.push({
            id: `atk:${atk.id}`,
            from: fromKey,
            to: toKey,
            kind: atk.kind,
            attackId: atk.id,
            attackLabel: atk.label,
            attackReasoning: atk.meta.reasoning,
          });
        }
      }
    }

    for (const v of visibleViews) {
      const refs = extractViewRefs(v);
      const claimEvIds = new Set<number>();
      for (const cid of refs.claimIds) {
        if (nodeMap.has(`cl:${cid}`)) {
          allEdges.push({
            id: `cit:cl:${cid}->view:${v.id}`,
            from: `cl:${cid}`,
            to: `view:${v.id}`,
            kind: "cites",
          });
          const cl = claimById.get(cid);
          if (cl?.evidenceId.tag === "present") {
            claimEvIds.add(cl.evidenceId.id);
          }
        }
      }
      // Only connect raw evidence directly to view if no cited claim already bridges it
      for (const eid of refs.evidenceIds) {
        if (!claimEvIds.has(eid) && nodeMap.has(`ev:${eid}`)) {
          allEdges.push({
            id: `cit:ev:${eid}->view:${v.id}`,
            from: `ev:${eid}`,
            to: `view:${v.id}`,
            kind: "cites",
          });
        }
      }
    }

    for (const layer of visibleEigenius) {
      const targetKey = `eigenius:${layer.layerId}`;
      const bridgedEvIds = new Set<number>();
      for (const cid of layer.claimIds) {
        if (nodeMap.has(`cl:${cid}`)) {
          allEdges.push({
            id: `pro:cl:${cid}->${targetKey}`,
            from: `cl:${cid}`,
            to: targetKey,
            kind: "promotes",
          });
          const cl = claimById.get(cid);
          if (cl?.evidenceId.tag === "present") {
            bridgedEvIds.add(cl.evidenceId.id);
          }
        }
      }
      for (const eid of layer.evidenceIds) {
        if (!bridgedEvIds.has(eid) && nodeMap.has(`ev:${eid}`)) {
          allEdges.push({
            id: `pro:ev:${eid}->${targetKey}`,
            from: `ev:${eid}`,
            to: targetKey,
            kind: "promotes",
          });
        }
      }
    }

    return {
      nodes: allNodes,
      edges: allEdges,
      colHeaders: headers,
      graphWidth: Math.max(760, curX - COL_GAP + 48),
      graphHeight: Math.max(420, maxColBottom + 64),
    };
  }, [
    snapshot,
    effectiveShowFailed,
    showSuperseded,
    showViewsCol,
    showEigeniusCol,
    showAttacks,
    eigeniusLayers,
  ]);

  const nodeByKey = useMemo(() => {
    const m = new Map<string, GraphNode>();
    for (const n of nodes) m.set(n.key, n);
    return m;
  }, [nodes]);

  // Fit graph to viewport cleanly
  const fitToView = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 50 || rect.height < 50) return;
    const pad = 28;
    const sx = (rect.width - pad * 2) / graphWidth;
    const sy = (rect.height - pad * 2) / graphHeight;
    const scale = Math.max(0.45, Math.min(1.05, Math.min(sx, sy)));
    const x = Math.max(pad, Math.round((rect.width - graphWidth * scale) / 2));
    const y = Math.max(pad, Math.round((rect.height - graphHeight * scale) / 2));
    setTransform({ x, y, scale });
  };

  useEffect(() => {
    fitToView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    snapshot?.workspace.id,
    nodes.length,
    effectiveShowFailed,
    showViewsCol,
    showEigeniusCol,
  ]);

  // Determine active focus key (hover takes temporary precedence over selected inspector target)
  const selectedKey = useMemo(() => {
    if (!inspectorTarget) return null;
    if (inspectorTarget.kind === "evidence") return `ev:${inspectorTarget.id}`;
    if (inspectorTarget.kind === "claim") return `cl:${inspectorTarget.id}`;
    if (inspectorTarget.kind === "inference")
      return `cl:${inspectorTarget.claimId}`;
    if (inspectorTarget.kind === "view") return `view:${inspectorTarget.id}`;
    if (inspectorTarget.kind === "eigenius")
      return `eigenius:${inspectorTarget.layerId}`;
    return null;
  }, [inspectorTarget]);

  const focusKey = hoveredKey || selectedKey;

  // Compute full transitive upstream + downstream lineage of focusKey
  const { activeNodes, activeEdges } = useMemo(() => {
    const aNodes = new Set<string>();
    const aEdges = new Set<string>();
    if (!focusKey || !nodeByKey.has(focusKey)) {
      return { activeNodes: aNodes, activeEdges: aEdges };
    }

    const outgoing = new Map<string, GraphEdge[]>();
    const incoming = new Map<string, GraphEdge[]>();
    for (const e of edges) {
      outgoing.set(e.from, [...(outgoing.get(e.from) || []), e]);
      incoming.set(e.to, [...(incoming.get(e.to) || []), e]);
    }

    aNodes.add(focusKey);

    // Traverse upstream (ancestors)
    const upQueue = [focusKey];
    while (upQueue.length > 0) {
      const cur = upQueue.shift()!;
      for (const e of incoming.get(cur) || []) {
        aEdges.add(e.id);
        if (!aNodes.has(e.from)) {
          aNodes.add(e.from);
          upQueue.push(e.from);
        }
      }
    }

    // Traverse downstream (descendants)
    const downQueue = [focusKey];
    while (downQueue.length > 0) {
      const cur = downQueue.shift()!;
      for (const e of outgoing.get(cur) || []) {
        aEdges.add(e.id);
        if (!aNodes.has(e.to)) {
          aNodes.add(e.to);
          downQueue.push(e.to);
        }
      }
    }

    return { activeNodes: aNodes, activeEdges: aEdges };
  }, [focusKey, edges, nodeByKey]);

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
        : simulateRetractions(
            { evidence: [], claims: [], attacks: [] },
            [],
            [],
            []
          ),
    [
      snapshot,
      whatIfEvidenceIds,
      whatIfClaimIds,
      whatIfAttackIds,
      whatIfUndercuts,
    ]
  );

  const {
    nonRetractedAttackCount,
    rebutsCount,
    undercutsCount,
    attackNodeKeys,
    incomingAttackCountsByClaim,
  } = useMemo(() => {
    const active = (snapshot?.attacks || []).filter(a => !a.retracted);
    const keys = new Set<string>();
    const byClaim = new Map<number, { rebuts: number; undercuts: number }>();
    let rebuts = 0;
    let undercuts = 0;
    for (const a of active) {
      keys.add(`cl:${a.attackerId}`);
      keys.add(`cl:${a.targetClaimId}`);
      const prev = byClaim.get(a.targetClaimId) || { rebuts: 0, undercuts: 0 };
      if (a.kind === "rebuts") {
        rebuts++;
        prev.rebuts++;
      } else {
        undercuts++;
        prev.undercuts++;
      }
      byClaim.set(a.targetClaimId, prev);
    }
    return {
      nonRetractedAttackCount: active.length,
      rebutsCount: rebuts,
      undercutsCount: undercuts,
      attackNodeKeys: keys,
      incomingAttackCountsByClaim: byClaim,
    };
  }, [snapshot?.attacks]);

  const impactSet = useMemo(() => {
    const s = new Set(impactHighlightClaimIds.map(id => `cl:${id}`));
    for (const id of whatIfSim.cascadedClaimIds) s.add(`cl:${id}`);
    return s;
  }, [impactHighlightClaimIds, whatIfSim.cascadedClaimIds]);

  // Mouse pan / wheel zoom handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // Don't start drag when clicking inside a node button
    if ((e.target as HTMLElement).closest("[data-graph-node]")) return;
    dragRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: transform.x,
      origY: transform.y,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragRef.current.dragging) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
    setTransform(t => ({
      ...t,
      x: dragRef.current.origX + dx,
      y: dragRef.current.origY + dy,
    }));
  };

  const handleMouseUp = () => {
    if (dragRef.current.dragging && !dragRef.current.moved) {
      closeInspector();
    }
    dragRef.current.dragging = false;
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.09 : 0.92;
    setTransform(t => {
      const nextScale = Math.max(0.35, Math.min(1.8, t.scale * factor));
      const ratio = nextScale / t.scale;
      return {
        scale: nextScale,
        x: mx - (mx - t.x) * ratio,
        y: my - (my - t.y) * ratio,
      };
    });
  };

  const zoomBy = (factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setTransform(t => {
      const nextScale = Math.max(0.35, Math.min(1.8, t.scale * factor));
      const ratio = nextScale / t.scale;
      return {
        scale: nextScale,
        x: cx - (cx - t.x) * ratio,
        y: cy - (cy - t.y) * ratio,
      };
    });
  };

  if (!snapshot) return null;

  if (snapshot.evidence.length === 0 && snapshot.claims.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
        <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
          <Database size={22} />
        </div>
        <div className="space-y-1 max-w-md">
          <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
            No evidence graph yet
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            As your MCP agent (or a Script Deck run) queries biomedical tools, submits
            verified claims, and publishes Notebook views, the complete provenance graph
            will appear here live.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setWorkbenchTab("canvas")}
          className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          View MCP Connection Guide
        </button>
      </div>
    );
  }

  const edgeStroke = (edge: GraphEdge, highlighted: boolean) => {
    if (edge.kind === "undercuts" || edge.kind === "rebuts") {
      const active =
        edge.attackId !== undefined
          ? whatIfSim.simulatedAttackActive.get(edge.attackId) ?? false
          : true;
      if (!active) return "#a1a1aa";
      if (edge.kind === "undercuts") return highlighted ? "#be123c" : "#e11d48";
      return highlighted ? "#b45309" : "#d97706";
    }
    if (edge.kind === "derives") return highlighted ? "#0d9488" : "#5eead4";
    if (edge.kind === "premise") return highlighted ? "#0284c7" : "#7dd3fc";
    if (edge.kind === "cites") return highlighted ? "#6366f1" : "#a5b4fc";
    if (edge.kind === "promotes") {
      const dst = nodeByKey.get(edge.to)?.eigeniusLayer;
      if (isVerifiedVerdict(dst?.topVerdict)) {
        return highlighted ? "#059669" : "#34d399";
      }
      if (isFailedVerdict(dst?.topVerdict)) {
        return highlighted ? "#e11d48" : "#fda4af";
      }
      return highlighted ? "#4f46e5" : "#818cf8";
    }
    if (edge.kind === "supersedes") return "#a1a1aa";
    // grounds: color by source evidence class
    const src = nodeByKey.get(edge.from)?.evidence;
    if (src?.toolClass === "literature") return highlighted ? "#7c3aed" : "#c4b5fd";
    if (src?.toolClass === "compute") return highlighted ? "#0d9488" : "#5eead4";
    return highlighted ? "#059669" : "#6ee7b7";
  };

  return (
    <div className="relative h-full w-full overflow-hidden select-none bg-[radial-gradient(#e4e4e7_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:20px_20px]">
      {/* Calm Floating Filter Bar (top-left) */}
      <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => setWhatIfMode(!whatIfMode)}
          title="Click any evidence or claim node to simulate retraction without modifying the ledger"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
            whatIfMode
              ? "bg-amber-50/95 border-amber-400 text-amber-900 dark:bg-amber-950/90 dark:border-amber-700 dark:text-amber-200"
              : "bg-white/90 border-zinc-200 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
          }`}
        >
          <FlaskConical size={12} />
          <span>{whatIfMode ? "What-If: On" : "What-If"}</span>
        </button>
        <button
          type="button"
          onClick={() => setShowKeystones(v => !v)}
          title="Highlight load-bearing single points of failure (keystones) and reinstatement levers across the graph"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
            showKeystones
              ? "bg-rose-50/95 border-rose-300 text-rose-800 dark:bg-rose-950/90 dark:border-rose-800 dark:text-rose-200"
              : "bg-white/90 border-zinc-200 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
          }`}
        >
          <Flame size={12} />
          <span>{showKeystones ? "Keystones: On" : "Keystones"}</span>
        </button>
        {failedOrEmptyCount > 0 && validEvidenceCount > 0 && (
          <button
            type="button"
            onClick={() => setShowFailedEv(!showFailedEv)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
              showFailedEv
                ? "bg-amber-50/95 border-amber-300 text-amber-800 dark:bg-amber-950/80 dark:border-amber-800 dark:text-amber-300"
                : "bg-white/90 border-zinc-200 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
            }`}
          >
            {showFailedEv ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>
              {showFailedEv ? "Showing" : "Hidden"} gaps ({failedOrEmptyCount})
            </span>
          </button>
        )}

        {nonRetractedAttackCount > 0 && (
          <>
            <button
              type="button"
              onClick={() => setShowAttacks(!showAttacks)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
                showAttacks
                  ? "bg-rose-50/95 border-rose-300 text-rose-800 dark:bg-rose-950/80 dark:border-rose-800 dark:text-rose-300"
                  : "bg-white/90 border-zinc-200 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
              }`}
            >
              <Swords size={12} />
              <span>
                Attacks ({rebutsCount} rebuts · {undercutsCount} undercuts)
              </span>
            </button>
            {showAttacks && (
              <button
                type="button"
                onClick={() => setFocusAttacksOnly(!focusAttacksOnly)}
                title="Highlight dialectical rebuts & undercuts arcs and dim other edges"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
                  focusAttacksOnly
                    ? "bg-amber-500 border-amber-600 text-white"
                    : "bg-white/90 border-zinc-200 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
                }`}
              >
                <span>{focusAttacksOnly ? "Showing Attacks Only" : "Focus Attacks"}</span>
              </button>
            )}
          </>
        )}

        {snapshot.views.length > 0 && (
          <button
            type="button"
            onClick={() => setShowViewsCol(!showViewsCol)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
              showViewsCol
                ? "bg-indigo-50/95 border-indigo-200 text-indigo-700 dark:bg-indigo-950/80 dark:border-indigo-800 dark:text-indigo-300"
                : "bg-white/90 border-zinc-200 text-zinc-600 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
            }`}
          >
            <FileText size={12} />
            <span>Views ({snapshot.views.length})</span>
          </button>
        )}

        {eigeniusLayers.length > 0 && (
          <button
            type="button"
            onClick={() => setShowEigeniusCol(!showEigeniusCol)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
              showEigeniusCol
                ? "bg-violet-50/95 border-violet-300 text-violet-800 dark:bg-violet-950/80 dark:border-violet-800 dark:text-violet-300"
                : "bg-white/90 border-zinc-200 text-zinc-600 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-300"
            }`}
          >
            <Layers size={12} />
            <span>Eigenius ({eigeniusLayers.length})</span>
          </button>
        )}

        {snapshot.summary.superseded > 0 && (
          <button
            type="button"
            onClick={() => setShowSuperseded(!showSuperseded)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-sm backdrop-blur transition-colors ${
              showSuperseded
                ? "bg-zinc-200/90 border-zinc-400 text-zinc-800 dark:bg-zinc-800 dark:border-zinc-600 dark:text-zinc-200"
                : "bg-white/90 border-zinc-200 text-zinc-500 dark:bg-zinc-900/90 dark:border-zinc-700 dark:text-zinc-400"
            }`}
          >
            <History size={12} />
            <span>History ({snapshot.summary.superseded})</span>
          </button>
        )}

        <span className="hidden md:inline-block px-2.5 py-1 rounded-full text-[11px] text-zinc-400 bg-white/75 dark:bg-zinc-900/75 border border-zinc-200/60 dark:border-zinc-800 backdrop-blur">
          Hover to trace lineage · Click any node to inspect
        </span>
      </div>

      {/* Floating Zoom / Fit Controls (bottom-right) */}
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white/95 dark:bg-zinc-900/95 shadow-sm p-1 backdrop-blur">
        <button
          type="button"
          onClick={() => zoomBy(0.85)}
          title="Zoom out"
          className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <ZoomOut size={13} />
        </button>
        <span className="px-1.5 text-[10px] font-mono text-zinc-500 min-w-[38px] text-center">
          {Math.round(transform.scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(1.18)}
          title="Zoom in"
          className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <ZoomIn size={13} />
        </button>
        <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-700 mx-0.5" />
        <button
          type="button"
          onClick={fitToView}
          title="Fit graph to view"
          className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <Maximize2 size={13} />
        </button>
      </div>

      {/* Interactive Pan/Zoom Surface */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          dragRef.current.dragging = false;
        }}
        onWheel={handleWheel}
        className="h-full w-full cursor-grab active:cursor-grabbing"
      >
        <div
          style={{
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
            transformOrigin: "0 0",
            width: graphWidth,
            height: graphHeight,
          }}
          className="relative"
        >
          {/* Column headers */}
          {colHeaders.map(h => (
            <div
              key={h.col}
              style={{ left: h.x, top: 8 }}
              className="absolute flex items-center gap-1.5 text-[11px] font-semibold text-zinc-400 dark:text-zinc-500 tracking-wide uppercase pointer-events-none"
            >
              <span>{h.label}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500">
                {h.count}
              </span>
            </div>
          ))}

          {/* SVG Curved Edges Layer */}
          <svg
            width={graphWidth}
            height={graphHeight}
            className="absolute inset-0 pointer-events-none overflow-visible"
          >
            <defs>
              <marker
                id="arrow-muted"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="currentColor" />
              </marker>
              <marker
                id="arrow-undercut"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#e11d48" />
              </marker>
              <marker
                id="arrow-rebut"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#d97706" />
              </marker>
              <marker
                id="arrow-inactive"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#a1a1aa" />
              </marker>
            </defs>

            {edges.map(edge => {
              const from = nodeByKey.get(edge.from);
              const to = nodeByKey.get(edge.to);
              if (!from || !to) return null;

              const isAttack =
                edge.kind === "rebuts" || edge.kind === "undercuts";
              const attackActive = isAttack
                ? edge.attackId !== undefined
                  ? whatIfSim.simulatedAttackActive.get(edge.attackId) ?? false
                  : true
                : true;

              let d: string;
              if (isAttack && from.col === to.col) {
                const x1 = from.x + from.width;
                const y1 = from.y + from.height / 2;
                const x2 = to.x + to.width;
                const y2 = to.y + to.height / 2;
                const arcOut = Math.min(96, 52 + Math.abs(y2 - y1) * 0.16);
                d = `M ${x1} ${y1} C ${x1 + arcOut} ${y1}, ${x2 + arcOut} ${y2}, ${x2} ${y2}`;
              } else if (isAttack && from.col > to.col) {
                const x1 = from.x;
                const y1 = from.y + from.height / 2;
                const x2 = to.x + to.width;
                const y2 = to.y + to.height / 2;
                const dx = Math.max(52, (x1 - x2) * 0.48);
                const lift = y1 === y2 ? -64 : (edge.kind === "rebuts" ? -34 : 0);
                d = `M ${x1} ${y1} C ${x1 - dx} ${y1 + lift}, ${x2 + dx} ${y2 + lift}, ${x2} ${y2}`;
              } else {
                const x1 = from.x + from.width;
                const y1 = from.y + from.height / 2;
                const x2 = to.x;
                const y2 = to.y + to.height / 2;
                const dx = Math.max(44, (x2 - x1) * 0.48);
                d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
              }

              const isAttackHovered =
                hoveredAttackId !== null && edge.attackId === hoveredAttackId;
              const isFocusActive = focusKey !== null || hoveredAttackId !== null;
              const isHighlighted =
                isAttackHovered ||
                (focusKey !== null && activeEdges.has(edge.id));
              const isDimmed =
                (focusAttacksOnly && !isAttack) ||
                (isFocusActive && !isHighlighted);
              const stroke = edgeStroke(edge, isHighlighted);

              const dashArray = isAttack
                ? attackActive
                  ? "6 4"
                  : "3 4"
                : edge.kind === "derives" || edge.kind === "supersedes"
                  ? "5 4"
                  : undefined;

              const markerEnd = isAttack
                ? !attackActive
                  ? "url(#arrow-inactive)"
                  : edge.kind === "undercuts"
                    ? "url(#arrow-undercut)"
                    : "url(#arrow-rebut)"
                : undefined;

              return (
                <path
                  key={edge.id}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={
                    isAttack
                      ? isHighlighted || focusAttacksOnly
                        ? 2.75
                        : attackActive
                          ? 1.75
                          : 1.3
                      : isHighlighted
                        ? 2.5
                        : 1.5
                  }
                  strokeDasharray={dashArray}
                  markerEnd={markerEnd}
                  opacity={
                    isDimmed
                      ? 0.08
                      : isHighlighted || focusAttacksOnly
                        ? isAttack && !attackActive
                          ? 0.65
                          : 0.95
                        : isAttack
                          ? attackActive
                            ? 0.45
                            : 0.22
                          : 0.55
                  }
                  className="transition-all duration-150"
                />
              );
            })}
          </svg>

          {/* HTML Nodes Layer */}
          {nodes.map(node => {
            const isSelected = selectedKey === node.key;
            const hoveredAtkEdge =
              hoveredAttackId !== null
                ? edges.find(e => e.attackId === hoveredAttackId)
                : undefined;
            const isFocusActive = focusKey !== null || hoveredAtkEdge !== undefined;
            const isHighlighted =
              (hoveredAtkEdge !== undefined &&
                (hoveredAtkEdge.from === node.key ||
                  hoveredAtkEdge.to === node.key)) ||
              (focusKey !== null && activeNodes.has(node.key));
            const isDimmed =
              (focusAttacksOnly && !attackNodeKeys.has(node.key)) ||
              (isFocusActive && !isHighlighted);
            const isImpacted = impactSet.has(node.key);
            const ann = annotationCounts.get(node.key);
            const promo = promotionsByKey.get(node.key);

            if (node.kind === "evidence" && node.evidence) {
              const ev = node.evidence;
              const { server, tool } = shortToolName(ev.meta.toolName);
              const isBroken = ev.status !== "valid";
              const isSimEvDirect = whatIfSim.simulatedEvidenceIds.has(ev.id);
              const isSimEvBroken = whatIfSim.brokenEvidenceIds.has(ev.id);
              const accentBorder = isSimEvDirect
                ? "border-dashed border-amber-500 ring-2 ring-amber-400/60 bg-amber-50/70 dark:bg-amber-950/40"
                : isSimEvBroken
                  ? "border-dashed border-rose-500 ring-2 ring-rose-500/50 bg-rose-50/60 dark:bg-rose-950/40"
                  : ev.status === "error" || ev.status === "retracted"
                    ? "border-rose-300 dark:border-rose-800/80"
                    : ev.status === "empty"
                      ? "border-dashed border-zinc-300 dark:border-zinc-700"
                      : ev.toolClass === "literature"
                        ? "border-violet-300/90 dark:border-violet-800"
                        : ev.toolClass === "compute"
                          ? "border-teal-300/90 dark:border-teal-800"
                          : "border-emerald-300/90 dark:border-emerald-800";

              const evSens = workspaceSensitivity?.byEvidenceId.get(ev.id);
              const showEvKeystone =
                (showKeystones || whatIfMode) &&
                !isSimEvBroken &&
                Boolean(evSens?.isKeystone);
              const showEvLever =
                (showKeystones || whatIfMode) &&
                !isSimEvBroken &&
                Boolean(evSens?.isReinstatementLever);
              return (
                <button
                  key={node.key}
                  data-graph-node
                  type="button"
                  onMouseEnter={() => setHoveredKey(node.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={e => {
                    e.stopPropagation();
                    if (whatIfMode && ev.status === "valid") {
                      toggleWhatIfEvidence(ev.id);
                    } else {
                      focusEvidence(ev.id, null);
                    }
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: node.width,
                    height: node.height,
                  }}
                  className={`absolute text-left rounded-xl border bg-white dark:bg-zinc-900 px-3 py-2 shadow-sm transition-all duration-150 flex flex-col justify-between ${accentBorder} ${
                    !isSimEvBroken && isSelected
                      ? "ring-2 ring-emerald-500 shadow-md"
                      : !isSimEvBroken && isHighlighted
                        ? "ring-1 ring-emerald-400/70 shadow"
                        : showKeystones && showEvKeystone && !whatIfSim.isActive
                          ? "ring-2 ring-rose-400/70 dark:ring-rose-500/60"
                          : !isSimEvBroken
                            ? "hover:shadow-md hover:border-zinc-400 dark:hover:border-zinc-600"
                            : ""
                  } ${isDimmed ? "opacity-25" : isBroken ? "opacity-75" : "opacity-100"}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`font-mono text-xs font-bold ${
                          isSimEvBroken
                            ? "text-rose-700 dark:text-rose-300 line-through"
                            : "text-zinc-900 dark:text-zinc-100"
                        }`}
                      >
                        {ev.label}
                      </span>
                      <span className="text-[10px] font-medium px-1.5 py-0.2 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 truncate">
                        {server}
                      </span>
                    </div>
                    {isSimEvDirect ? (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full flex-shrink-0 bg-amber-500 text-white">
                        what-if
                      </span>
                    ) : isSimEvBroken ? (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full flex-shrink-0 bg-rose-600 text-white">
                        breaks
                      </span>
                    ) : (
                      <span
                        className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded-full flex-shrink-0 ${
                          ev.status === "valid"
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : ev.status === "empty"
                              ? "bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                              : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {ev.status}
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300 truncate">
                    {tool}
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-zinc-400">
                    <span className="truncate capitalize">{ev.toolClass}</span>
                    <div className="flex items-center gap-1">
                      {showEvKeystone && evSens && (
                        <span
                          title={`Keystone evidence: dropping ${ev.label} breaks ${evSens.brokenClaimIds.length} claim${evSens.brokenClaimIds.length !== 1 ? "s" : ""}`}
                          className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-semibold bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800"
                        >
                          SPOF -{evSens.brokenClaimIds.length}C
                        </span>
                      )}
                      {showEvLever && evSens && (
                        <span
                          title={`Reinstatement lever: dropping ${ev.label} reinstates ${evSens.reinstatedClaimIds.length} claim${evSens.reinstatedClaimIds.length !== 1 ? "s" : ""}`}
                          className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-semibold bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800"
                        >
                          ↑ +{evSens.reinstatedClaimIds.length}C
                        </span>
                      )}
                      {promo && (
                        <span
                          title={`Promoted to Eigenius (${promo.branch} @ ${promo.layerId.slice(0, 12)})`}
                          className="px-1.5 py-0.2 rounded-full text-[9px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
                        >
                          Eigenius
                        </span>
                      )}
                      {ann && (
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 rounded-full text-[9px] font-semibold ${
                            ann.disputed
                              ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          }`}
                        >
                          <MessageSquare size={8} />
                          {ann.open}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            }

            if (node.kind === "claim" && node.claim) {
              const c = node.claim;
              const effectiveStatus =
                whatIfSim.simulatedClaimStatus.get(c.id) ?? c.status;
              const isSimDirect = whatIfSim.simulatedClaimIds.has(c.id);
              const isReinstated = whatIfSim.reinstatedClaimIds.has(c.id);
              const isNewlyContested = whatIfSim.newlyContestedClaimIds.has(c.id);
              const isDefeated = effectiveStatus === "defeated";
              const isContested = effectiveStatus === "contested";
              const degraded = whatIfSim.degradedClaimIds.get(c.id);
              const clSens = workspaceSensitivity?.byClaimId.get(c.id);
              const showClKeystone =
                (showKeystones || whatIfMode) &&
                !isSimDirect &&
                !isImpacted &&
                !isDefeated &&
                Boolean(clSens?.isKeystone);
              const showClLever =
                (showKeystones || whatIfMode) &&
                !isSimDirect &&
                !isImpacted &&
                !isDefeated &&
                Boolean(clSens?.isReinstatementLever);
              return (
                <button
                  key={node.key}
                  data-graph-node
                  type="button"
                  onMouseEnter={() => setHoveredKey(node.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={e => {
                    e.stopPropagation();
                    if (
                      whatIfMode &&
                      c.status !== "retracted" &&
                      c.status !== "superseded"
                    ) {
                      toggleWhatIfClaim(c.id);
                    } else {
                      focusClaim(c.id, false);
                    }
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: node.width,
                    height: node.height,
                  }}
                  className={`absolute text-left rounded-xl border bg-white dark:bg-zinc-900 px-3 py-2 shadow-sm transition-all duration-150 flex flex-col justify-between ${
                    isReinstated
                      ? "border-emerald-500 ring-2 ring-emerald-500/60 bg-emerald-50/75 dark:bg-emerald-950/40"
                      : isSimDirect
                        ? "border-dashed border-amber-500 ring-2 ring-amber-400/60 bg-amber-50/70 dark:bg-amber-950/40"
                        : isImpacted || isDefeated
                          ? "border-dashed border-rose-500 ring-2 ring-rose-500/50 bg-rose-50/70 dark:bg-rose-950/40"
                          : isContested
                            ? "border-amber-500 ring-1 ring-rose-400/60 bg-amber-50/50 dark:bg-amber-950/25"
                            : degraded
                              ? "border-dashed border-amber-400 ring-1 ring-amber-400/50 bg-amber-50/40 dark:bg-amber-950/25"
                              : isSelected
                                ? "border-emerald-500 ring-2 ring-emerald-500/50 shadow-md"
                                : isHighlighted
                                  ? "border-sky-400/80 ring-1 ring-sky-400/50 shadow"
                                  : showKeystones && showClKeystone && !whatIfSim.isActive
                                    ? "border-rose-300 dark:border-rose-700 ring-2 ring-rose-400/60"
                                    : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 hover:shadow-md"
                  } ${isDimmed ? "opacity-25" : "opacity-100"}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      {claimStatusDot(effectiveStatus)}
                      <span
                        className={`font-mono text-xs font-bold ${
                          isSimDirect || isImpacted || isDefeated
                            ? "text-rose-700 dark:text-rose-300 line-through"
                            : isContested
                              ? "text-amber-800 dark:text-amber-300"
                              : "text-zinc-900 dark:text-zinc-100"
                        }`}
                      >
                        {c.label}
                      </span>
                      <span className="text-[10px] text-zinc-400 capitalize">
                        {c.effectiveKind}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {promo && !isDefeated && !isImpacted && (
                        <span
                          title={`Promoted to Eigenius (${promo.branch} @ ${promo.layerId.slice(0, 12)})${promo.verdict ? ` · ${promo.verdict}` : ""}`}
                          className={`px-1.5 py-0.2 rounded-full text-[9px] font-semibold border ${verdictBadgeStyle(promo.verdict)}`}
                        >
                          {isVerifiedVerdict(promo.verdict)
                            ? "Verified"
                            : "Eigenius"}
                        </span>
                      )}
                      {isReinstated && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-emerald-600 text-white">
                          ↑ reinstated
                        </span>
                      )}
                      {isSimDirect && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-amber-500 text-white">
                          what-if
                        </span>
                      )}
                      {!isSimDirect && !isReinstated && isDefeated && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-rose-600 text-white">
                          defeated
                        </span>
                      )}
                      {!isSimDirect && !isReinstated && !isDefeated && isImpacted && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-rose-600 text-white">
                          breaks
                        </span>
                      )}
                      {!isSimDirect && !isReinstated && !isDefeated && !isImpacted && isContested && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-amber-500 text-white">
                          {isNewlyContested ? "what-if contested" : "contested"}
                        </span>
                      )}
                      {!isSimDirect && !isImpacted && !isDefeated && !isReinstated && degraded && (
                        <span
                          title={`Survives via ${degraded.surviving}/${degraded.total} disjunctive support paths`}
                          className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-200 border border-amber-300 dark:border-amber-800"
                        >
                          {degraded.surviving}/{degraded.total}
                        </span>
                      )}
                      {ann && (
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-semibold ${
                            ann.disputed
                              ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          }`}
                        >
                          <MessageSquare size={8} />
                          {ann.open}
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-[11px] leading-snug text-zinc-700 dark:text-zinc-200 line-clamp-3">
                    {c.meta.statement}
                  </p>

                  <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                    <span className="truncate">
                      {c.evidenceId.tag === "present" ? `E${c.evidenceId.id + 1}` : ""}
                      {c.premises.length > 0
                        ? `${c.evidenceId.tag === "present" ? " · " : ""}${
                            c.premiseGroups.length > 1
                              ? c.premiseGroups
                                  .map(g =>
                                    g.length > 1
                                      ? `(${g.map(p => `C${p + 1}`).join("∧")})`
                                      : g.map(p => `C${p + 1}`).join("")
                                  )
                                  .join(" ∨ ")
                              : c.premises.map(p => `C${p + 1}`).join(", ")
                          }`
                        : ""}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {showClKeystone && clSens && (
                        <span
                          title={`Load-bearing claim: retracting ${c.label} breaks ${clSens.brokenClaimIds.length} downstream claim${clSens.brokenClaimIds.length !== 1 ? "s" : ""}`}
                          className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-semibold bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800"
                        >
                          SPOF -{clSens.brokenClaimIds.length}C
                        </span>
                      )}
                      {showClLever && clSens && (
                        <span
                          title={`Reinstatement lever: defeating ${c.label} reinstates ${clSens.reinstatedClaimIds.length} claim${clSens.reinstatedClaimIds.length !== 1 ? "s" : ""}`}
                          className="px-1.5 py-0.2 rounded-full text-[9px] font-mono font-semibold bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800"
                        >
                          ↑ +{clSens.reinstatedClaimIds.length}C
                        </span>
                      )}
                      {(() => {
                        const atkCnt = incomingAttackCountsByClaim.get(c.id);
                        if (!atkCnt) return null;
                        return (
                          <span
                            title={`${atkCnt.undercuts} undercut(s), ${atkCnt.rebuts} rebuttal(s) targeting ${c.label}`}
                            className="inline-flex items-center gap-1 text-[9px] font-mono text-rose-600/80 dark:text-rose-400/80"
                          >
                            {atkCnt.undercuts > 0 && <span>⚡{atkCnt.undercuts}</span>}
                            {atkCnt.rebuts > 0 && <span>⚔{atkCnt.rebuts}</span>}
                          </span>
                        );
                      })()}
                      {c.meta.sourceIds && c.meta.sourceIds.length > 0 && (
                        <span className="text-violet-500 dark:text-violet-400 truncate max-w-[100px]">
                          {c.meta.sourceIds[0]}
                          {c.meta.sourceIds.length > 1
                            ? ` +${c.meta.sourceIds.length - 1}`
                            : ""}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            }

            if (node.kind === "view" && node.view) {
              const v = node.view;
              return (
                <button
                  key={node.key}
                  data-graph-node
                  type="button"
                  onMouseEnter={() => setHoveredKey(node.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={e => {
                    e.stopPropagation();
                    inspectView(v.id);
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: node.width,
                    height: node.height,
                  }}
                  className={`absolute text-left rounded-xl border bg-white dark:bg-zinc-900 px-3 py-2 shadow-sm transition-all duration-150 flex flex-col justify-between ${
                    isSelected
                      ? "border-indigo-500 ring-2 ring-indigo-500/40 shadow-md"
                      : isHighlighted
                        ? "border-indigo-400 ring-1 ring-indigo-400/40 shadow"
                        : "border-indigo-200/80 dark:border-indigo-900/80 hover:border-indigo-400 hover:shadow-md"
                  } ${isDimmed ? "opacity-25" : "opacity-100"}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                      {viewKindIcon(v.kind)}
                      {v.kind}
                    </span>
                    {ann && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 rounded-full text-[9px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        <MessageSquare size={8} />
                        {ann.open}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-100 line-clamp-2 leading-snug">
                    {v.title}
                  </div>
                </button>
              );
            }

            if (node.kind === "eigenius" && node.eigeniusLayer) {
              const layer = node.eigeniusLayer;
              const verified = isVerifiedVerdict(layer.topVerdict);
              const failed = isFailedVerdict(layer.topVerdict);
              const isLayerInvalidated = whatIfSim.invalidatedLayerIds.has(
                layer.layerId
              );
              return (
                <button
                  key={node.key}
                  data-graph-node
                  type="button"
                  onMouseEnter={() => setHoveredKey(node.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={e => {
                    e.stopPropagation();
                    inspectEigeniusLayer(layer.layerId);
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: node.width,
                    height: node.height,
                  }}
                  className={`absolute text-left rounded-xl border px-3 py-2.5 shadow-sm transition-all duration-150 flex flex-col justify-between ${
                    isLayerInvalidated
                      ? "border-dashed bg-rose-50/80 dark:bg-rose-950/45 border-rose-500 ring-2 ring-rose-500/50"
                      : verified
                        ? "bg-emerald-50/75 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-800"
                        : failed
                          ? "bg-rose-50/75 dark:bg-rose-950/35 border-rose-300 dark:border-rose-800"
                          : "bg-indigo-50/70 dark:bg-indigo-950/35 border-indigo-300/90 dark:border-indigo-800"
                  } ${
                    !isLayerInvalidated && isSelected
                      ? verified
                        ? "ring-2 ring-emerald-500 shadow-md"
                        : "ring-2 ring-indigo-500 shadow-md"
                      : !isLayerInvalidated && isHighlighted
                        ? verified
                          ? "ring-1 ring-emerald-400 shadow"
                          : "ring-1 ring-indigo-400 shadow"
                        : !isLayerInvalidated
                          ? "hover:shadow-md hover:border-indigo-400 dark:hover:border-indigo-600"
                          : ""
                  } ${isDimmed ? "opacity-25" : "opacity-100"}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Layers
                        size={13}
                        className={
                          isLayerInvalidated
                            ? "text-rose-600 dark:text-rose-400 flex-shrink-0"
                            : verified
                              ? "text-emerald-600 dark:text-emerald-400 flex-shrink-0"
                              : failed
                                ? "text-rose-600 dark:text-rose-400 flex-shrink-0"
                                : "text-indigo-600 dark:text-indigo-400 flex-shrink-0"
                        }
                      />
                      <span className="font-mono text-[11px] font-bold text-zinc-900 dark:text-zinc-100 truncate">
                        {layer.branch}
                      </span>
                    </div>
                    {isLayerInvalidated ? (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-rose-600 text-white flex-shrink-0">
                        invalidated
                      </span>
                    ) : (
                      <span
                        className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded-full border flex-shrink-0 ${verdictBadgeStyle(layer.topVerdict)}`}
                      >
                        {formatVerdictLabel(layer.topVerdict)}
                      </span>
                    )}
                  </div>

                  <div className="space-y-0.5">
                    <div className="font-mono text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 truncate">
                      layer {layer.layerId.slice(0, 12)}…
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-300 truncate">
                      {layer.claimIds.length} claim
                      {layer.claimIds.length !== 1 ? "s" : ""}
                      {layer.evidenceIds.length > 0
                        ? ` · ${layer.evidenceIds.length} evidence`
                        : ""}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-zinc-500 dark:text-zinc-400">
                    <span className="font-medium">Eigenius Kernel</span>
                    <span className="font-mono">
                      {layer.entries.length} linked
                    </span>
                  </div>
                </button>
              );
            }

            return null;
          })}

          {/* Foreground Clickable Labels for Dialectical Attack Edges (above cards, staggered so they never overlap) */}
          {(() => {
            const attackEdges = edges.filter(
              e => e.kind === "rebuts" || e.kind === "undercuts"
            );
            const targetTotals = new Map<string, number>();
            for (const e of attackEdges) {
              targetTotals.set(e.to, (targetTotals.get(e.to) || 0) + 1);
            }
            const targetSeen = new Map<string, number>();

            const cubicPoint = (
              t: number,
              x0: number,
              y0: number,
              cx1: number,
              cy1: number,
              cx2: number,
              cy2: number,
              x3: number,
              y3: number
            ) => {
              const mt = 1 - t;
              const x =
                mt * mt * mt * x0 +
                3 * mt * mt * t * cx1 +
                3 * mt * t * t * cx2 +
                t * t * t * x3;
              const y =
                mt * mt * mt * y0 +
                3 * mt * mt * t * cy1 +
                3 * mt * t * t * cy2 +
                t * t * t * y3;
              return { x, y };
            };

            return attackEdges.map(edge => {
              const from = nodeByKey.get(edge.from);
              const to = nodeByKey.get(edge.to);
              if (!from || !to || edge.attackId === undefined) return null;

              const idxInTarget = targetSeen.get(edge.to) || 0;
              targetSeen.set(edge.to, idxInTarget + 1);
              const totalInTarget = targetTotals.get(edge.to) || 1;
              const t =
                totalInTarget === 1
                  ? 0.5
                  : 0.34 + (idxInTarget / Math.max(1, totalInTarget - 1)) * 0.34;

              const attackActive =
                whatIfSim.simulatedAttackActive.get(edge.attackId) ?? false;
              const isAttackHovered = hoveredAttackId === edge.attackId;
              const isFocusActive = focusKey !== null || hoveredAttackId !== null;
              const isHighlighted =
                isAttackHovered ||
                (focusKey !== null && activeEdges.has(edge.id));
              const isDimmed = isFocusActive && !isHighlighted;

              // Keep the graph calm at rest: only render floating attack pills when
              // focused/hovered, in Focus Attacks mode, or in What-If Mode.
              if (!focusAttacksOnly && !whatIfMode && !isHighlighted) {
                return null;
              }

              let pt: { x: number; y: number };
              if (from.col === to.col) {
                const x1 = from.x + from.width;
                const y1 = from.y + from.height / 2;
                const x2 = to.x + to.width;
                const y2 = to.y + to.height / 2;
                const arcOut = Math.min(96, 52 + Math.abs(y2 - y1) * 0.16);
                pt = cubicPoint(t, x1, y1, x1 + arcOut, y1, x2 + arcOut, y2, x2, y2);
              } else if (from.col > to.col) {
                const x1 = from.x;
                const y1 = from.y + from.height / 2;
                const x2 = to.x + to.width;
                const y2 = to.y + to.height / 2;
                const dx = Math.max(52, (x1 - x2) * 0.48);
                const lift = y1 === y2 ? -64 : (edge.kind === "rebuts" ? -34 : 0);
                pt = cubicPoint(t, x1, y1, x1 - dx, y1 + lift, x2 + dx, y2 + lift, x2, y2);
              } else {
                const x1 = from.x + from.width;
                const y1 = from.y + from.height / 2;
                const x2 = to.x;
                const y2 = to.y + to.height / 2;
                const dx = Math.max(44, (x2 - x1) * 0.48);
                pt = cubicPoint(t, x1, y1, x1 + dx, y1, x2 - dx, y2, x2, y2);
              }

              const attackerId = Number(edge.from.replace("cl:", ""));
              const targetId = Number(edge.to.replace("cl:", ""));
              const fromLabel = from.claim?.label ?? `C${attackerId + 1}`;
              const toLabel = to.claim?.label ?? `C${targetId + 1}`;

              return (
                <button
                  key={`lbl-${edge.id}`}
                  data-graph-node
                  type="button"
                  onMouseEnter={() => setHoveredAttackId(edge.attackId!)}
                  onMouseLeave={() => setHoveredAttackId(null)}
                  onClick={e => {
                    e.stopPropagation();
                    if (whatIfMode) {
                      toggleWhatIfAttack(edge.attackId!);
                    } else if (Number.isFinite(targetId)) {
                      focusClaim(targetId, false);
                    }
                  }}
                  title={
                    `${edge.attackLabel ?? `A${edge.attackId + 1}`}: ${fromLabel} ${edge.kind} ${toLabel}` +
                    (edge.attackReasoning ? ` — ${edge.attackReasoning}` : "") +
                    (whatIfMode
                      ? " (Click to toggle attack in What-If)"
                      : " (Click to inspect target claim)")
                  }
                  style={{
                    left: pt.x,
                    top: pt.y,
                    transform: "translate(-50%, -50%)",
                  }}
                  className={`absolute z-20 px-1.5 py-0.5 rounded-full font-mono text-[9px] font-bold border shadow-sm whitespace-nowrap transition-all ${
                    !attackActive
                      ? "bg-zinc-100/95 text-zinc-500 border-zinc-300 line-through hover:text-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-400 dark:border-zinc-700"
                      : edge.kind === "undercuts"
                        ? "bg-rose-50/95 text-rose-700 border-rose-400 hover:bg-rose-100 dark:bg-rose-950/95 dark:text-rose-200 dark:border-rose-600"
                        : "bg-amber-50/95 text-amber-900 border-amber-500 hover:bg-amber-100 dark:bg-amber-950/95 dark:text-amber-200 dark:border-amber-600"
                  } ${isHighlighted ? "scale-110 shadow-md z-30" : ""} ${
                    isDimmed ? "opacity-15" : "opacity-100"
                  }`}
                >
                  {edge.kind === "undercuts" ? "⚡" : "⚔"} {fromLabel}→{toLabel}{" "}
                  {edge.kind}
                  {!attackActive ? " (off)" : ""}
                </button>
              );
            });
          })()}
        </div>
      </div>
    </div>
  );
}
