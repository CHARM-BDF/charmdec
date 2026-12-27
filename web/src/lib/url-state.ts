import type {
  ClaimKind,
  ClaimStatus,
  InspectorTarget,
  WorkbenchTab,
  WorkspaceSnapshot,
} from "../types.ts";
import type { HypotheticalUndercut } from "./whatif.ts";

export type ProofsViewFilter = "all" | "disputes" | "derivations";

export interface ShareableViewState {
  activeWorkspaceId: string | null;
  workbenchTab: WorkbenchTab;
  inspectorTarget: InspectorTarget | null;
  whatIfEvidenceIds: number[];
  whatIfClaimIds: number[];
  whatIfAttackIds: number[];
  whatIfUndercuts: HypotheticalUndercut[];
  whatIfMode: boolean;
  chatDrawerOpen: boolean;
  walkthroughOpen: boolean;
  showSuperseded: boolean;
  // Tab-level view filters
  canvasActiveViewId: string;
  proofsView: ProofsViewFilter;
  proofsShowUnlinked: boolean;
  claimsKindFilter: ClaimKind | "all";
  claimsStatusFilter: ClaimStatus | "all";
  evidenceShowNonValid: boolean;
  graphShowFailedEv: boolean;
  graphShowViewsCol: boolean;
  graphShowEigeniusCol: boolean;
  graphShowAttacks: boolean;
  graphFocusAttacksOnly: boolean;
}

export type ShareableViewStateWithoutWorkspace = Omit<
  ShareableViewState,
  "activeWorkspaceId"
>;

export const DEFAULT_SHAREABLE_VIEW_STATE: ShareableViewStateWithoutWorkspace = {
  workbenchTab: "graph",
  inspectorTarget: null,
  whatIfEvidenceIds: [],
  whatIfClaimIds: [],
  whatIfAttackIds: [],
  whatIfUndercuts: [],
  whatIfMode: false,
  chatDrawerOpen: false,
  walkthroughOpen: false,
  showSuperseded: false,
  canvasActiveViewId: "all",
  proofsView: "all",
  proofsShowUnlinked: false,
  claimsKindFilter: "all",
  claimsStatusFilter: "all",
  evidenceShowNonValid: false,
  graphShowFailedEv: false,
  graphShowViewsCol: true,
  graphShowEigeniusCol: true,
  graphShowAttacks: true,
  graphFocusAttacksOnly: false,
};

export interface ParsedHashState {
  workspaceId: string | null;
  state: ShareableViewStateWithoutWorkspace;
}

export interface ReconciledHashState {
  state: ShareableViewStateWithoutWorkspace;
  selectedClaimId: number | null;
  selectedEvidenceId: number | null;
  highlightSpan: { startOffset: number; endOffset: number } | null;
  warnings: string[];
}

const VALID_TABS = new Set<WorkbenchTab>([
  "graph",
  "proofs",
  "canvas",
  "eigenius",
  "claims",
  "evidence",
  "scripts",
]);

const VALID_PROOFS_VIEWS = new Set<ProofsViewFilter>([
  "all",
  "disputes",
  "derivations",
]);

const VALID_CLAIM_KINDS = new Set<ClaimKind>([
  "observed",
  "declared",
  "derived",
  "marked",
]);

const VALID_CLAIM_STATUSES = new Set<ClaimStatus>([
  "certified",
  "inferred",
  "contested",
  "defeated",
  "unverified",
  "premise_failed",
  "rejected",
  "superseded",
  "retracted",
]);

const KNOWN_HASH_KEYS = new Set([
  "w",
  "tab",
  "inspect",
  "wi",
  "wi_e",
  "wi_c",
  "wi_a",
  "wi_u",
  "chat",
  "guide",
  "sup",
  "view",
  "pv",
  "unlinked",
  "kind",
  "status",
  "nonvalid",
  "failed_ev",
  "views",
  "eigenius",
  "attacks",
  "attacks_only",
]);

function encodeFragmentValue(value: string): string {
  // Keep readable RFC 3986 fragment characters unescaped while properly
  // encoding &, =, #, %, spaces, etc.
  return encodeURIComponent(value)
    .replace(/%3A/gi, ":")
    .replace(/%2C/gi, ",")
    .replace(/%40/gi, "@");
}

function serializePairs(pairs: Array<[string, string]>): string {
  if (pairs.length === 0) return "";
  return (
    "#" +
    pairs
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeFragmentValue(v)}`)
      .join("&")
  );
}

function encodeSortedUniqueInts(ids: number[]): string {
  const unique = Array.from(
    new Set(ids.filter(n => Number.isInteger(n) && n >= 0))
  ).sort((a, b) => a - b);
  return unique.join(",");
}

function parseEntityId(raw: string, prefix?: "C" | "E" | "A"): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isSafeInteger(n) ? n : null;
  }
  if (prefix) {
    const m = new RegExp(`^${prefix}([1-9]\\d*)$`, "i").exec(trimmed);
    if (m) {
      const n = Number(m[1]) - 1;
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
  }
  return null;
}

function parseIntList(raw: string | null, prefix?: "C" | "E" | "A"): number[] {
  if (!raw) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const part of raw.split(",")) {
    const n = parseEntityId(part, prefix);
    if (n !== null && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function encodeUndercuts(undercuts: HypotheticalUndercut[]): string {
  const dedup = new Map<string, HypotheticalUndercut>();
  for (const u of undercuts) {
    if (!Number.isInteger(u.targetClaimId) || u.targetClaimId < 0) continue;
    const g =
      typeof u.targetGroupIdx === "number" &&
      Number.isInteger(u.targetGroupIdx) &&
      u.targetGroupIdx >= 0
        ? u.targetGroupIdx
        : null;
    const key = g === null ? `${u.targetClaimId}` : `${u.targetClaimId}:${g}`;
    if (!dedup.has(key)) {
      dedup.set(key, { targetClaimId: u.targetClaimId, targetGroupIdx: g });
    }
  }
  return Array.from(dedup.entries())
    .sort(([, a], [, b]) => {
      if (a.targetClaimId !== b.targetClaimId) {
        return a.targetClaimId - b.targetClaimId;
      }
      const ag = a.targetGroupIdx ?? -1;
      const bg = b.targetGroupIdx ?? -1;
      return ag - bg;
    })
    .map(([k]) => k)
    .join(",");
}

function parseUndercuts(raw: string | null): HypotheticalUndercut[] {
  if (!raw) return [];
  const out: HypotheticalUndercut[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const match = /^(?:(\d+)|[cC]([1-9]\d*))(?::(\d+))?$/.exec(trimmed);
    if (!match) continue;
    const targetClaimId =
      match[1] !== undefined ? Number(match[1]) : Number(match[2]) - 1;
    const targetGroupIdx = match[3] !== undefined ? Number(match[3]) : null;
    if (!Number.isSafeInteger(targetClaimId) || targetClaimId < 0) continue;
    if (targetGroupIdx !== null && !Number.isSafeInteger(targetGroupIdx)) continue;
    const key =
      targetGroupIdx === null
        ? `${targetClaimId}`
        : `${targetClaimId}:${targetGroupIdx}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ targetClaimId, targetGroupIdx });
    }
  }
  return out;
}

function encodeInspectorTarget(target: InspectorTarget): string | null {
  switch (target.kind) {
    case "claim":
      return Number.isInteger(target.id) && target.id >= 0
        ? `claim:${target.id}`
        : null;
    case "inference":
      return Number.isInteger(target.claimId) && target.claimId >= 0
        ? `inference:${target.claimId}`
        : null;
    case "evidence": {
      if (!Number.isInteger(target.id) || target.id < 0) return null;
      const span = target.span;
      if (
        span &&
        Number.isInteger(span.startOffset) &&
        Number.isInteger(span.endOffset) &&
        span.startOffset >= 0 &&
        span.endOffset >= span.startOffset
      ) {
        return `evidence:${target.id}@${span.startOffset}-${span.endOffset}`;
      }
      return `evidence:${target.id}`;
    }
    case "view":
      return target.id ? `view:${target.id}` : null;
    case "eigenius":
      return target.layerId ? `eigenius:${target.layerId}` : null;
  }
}

function parseInspectorTarget(raw: string | null): InspectorTarget | null {
  if (!raw) return null;
  const colonIdx = raw.indexOf(":");
  if (colonIdx <= 0) return null;
  const kind = raw.slice(0, colonIdx);
  const rest = raw.slice(colonIdx + 1);
  if (!rest) return null;

  switch (kind) {
    case "claim": {
      const id = parseEntityId(rest, "C");
      return id !== null ? { kind: "claim", id } : null;
    }
    case "inference": {
      const claimId = parseEntityId(rest, "C");
      return claimId !== null ? { kind: "inference", claimId } : null;
    }
    case "evidence": {
      const m = /^(?:(\d+)|[eE]([1-9]\d*))(?:@(\d+)-(\d+))?$/.exec(rest);
      if (!m) return null;
      const id = m[1] !== undefined ? Number(m[1]) : Number(m[2]) - 1;
      if (!Number.isSafeInteger(id) || id < 0) return null;
      let span: { startOffset: number; endOffset: number } | null = null;
      if (m[3] !== undefined && m[4] !== undefined) {
        const startOffset = Number(m[3]);
        const endOffset = Number(m[4]);
        if (
          Number.isSafeInteger(startOffset) &&
          Number.isSafeInteger(endOffset) &&
          endOffset >= startOffset
        ) {
          span = { startOffset, endOffset };
        }
      }
      return { kind: "evidence", id, span };
    }
    case "view":
      return { kind: "view", id: rest };
    case "eigenius":
      return { kind: "eigenius", layerId: rest };
    default:
      return null;
  }
}

export function encodeStateToHash(state: ShareableViewState): string {
  if (!state.activeWorkspaceId) return "";

  const pairs: Array<[string, string]> = [["w", state.activeWorkspaceId]];

  if (state.workbenchTab !== "graph") {
    pairs.push(["tab", state.workbenchTab]);
  }

  if (state.inspectorTarget) {
    const encoded = encodeInspectorTarget(state.inspectorTarget);
    if (encoded) pairs.push(["inspect", encoded]);
  }

  // What-If state (only when non-empty / active)
  const wiE = encodeSortedUniqueInts(state.whatIfEvidenceIds);
  if (wiE) pairs.push(["wi_e", wiE]);
  const wiC = encodeSortedUniqueInts(state.whatIfClaimIds);
  if (wiC) pairs.push(["wi_c", wiC]);
  const wiA = encodeSortedUniqueInts(state.whatIfAttackIds);
  if (wiA) pairs.push(["wi_a", wiA]);
  const wiU = encodeUndercuts(state.whatIfUndercuts);
  if (wiU) pairs.push(["wi_u", wiU]);
  if (state.whatIfMode) pairs.push(["wi", "1"]);

  // Global toggles
  if (state.chatDrawerOpen) pairs.push(["chat", "1"]);
  if (state.walkthroughOpen) pairs.push(["guide", "1"]);
  if (state.showSuperseded) pairs.push(["sup", "1"]);

  // Active-tab-only non-default filters
  switch (state.workbenchTab) {
    case "canvas":
      if (state.canvasActiveViewId && state.canvasActiveViewId !== "all") {
        pairs.push(["view", state.canvasActiveViewId]);
      }
      break;
    case "proofs":
      if (state.proofsView !== "all") {
        pairs.push(["pv", state.proofsView]);
      }
      if (state.proofsShowUnlinked) {
        pairs.push(["unlinked", "1"]);
      }
      break;
    case "claims":
      if (state.claimsKindFilter !== "all") {
        pairs.push(["kind", state.claimsKindFilter]);
      }
      if (state.claimsStatusFilter !== "all") {
        pairs.push(["status", state.claimsStatusFilter]);
      }
      break;
    case "evidence":
      if (state.evidenceShowNonValid) {
        pairs.push(["nonvalid", "1"]);
      }
      break;
    case "graph":
      if (state.graphShowFailedEv) pairs.push(["failed_ev", "1"]);
      if (!state.graphShowViewsCol) pairs.push(["views", "0"]);
      if (!state.graphShowEigeniusCol) pairs.push(["eigenius", "0"]);
      if (!state.graphShowAttacks) {
        pairs.push(["attacks", "0"]);
      } else if (state.graphFocusAttacksOnly) {
        pairs.push(["attacks_only", "1"]);
      }
      break;
    case "eigenius":
    case "scripts":
      break;
  }

  return serializePairs(pairs);
}

export function decodeHashToState(hash: string): ParsedHashState | null {
  let raw = (hash || "").trim();
  if (raw.startsWith("#")) raw = raw.slice(1);
  if (raw.startsWith("?")) raw = raw.slice(1);
  if (!raw) return null;

  const params = new URLSearchParams(raw);
  let hasKnownKey = false;
  for (const key of params.keys()) {
    if (KNOWN_HASH_KEYS.has(key)) {
      hasKnownKey = true;
      break;
    }
  }
  if (!hasKnownKey) return null;

  const workspaceIdRaw = params.get("w")?.trim() || null;

  const tabRaw = params.get("tab");
  const workbenchTab: WorkbenchTab =
    tabRaw && VALID_TABS.has(tabRaw as WorkbenchTab)
      ? (tabRaw as WorkbenchTab)
      : "graph";

  const inspectorTarget = parseInspectorTarget(params.get("inspect"));

  const whatIfEvidenceIds = parseIntList(params.get("wi_e"), "E");
  const whatIfClaimIds = parseIntList(params.get("wi_c"), "C");
  const whatIfAttackIds = parseIntList(params.get("wi_a"), "A");
  const whatIfUndercuts = parseUndercuts(params.get("wi_u"));
  const whatIfMode = params.get("wi") === "1";

  const chatDrawerOpen = params.get("chat") === "1";
  const walkthroughOpen = params.get("guide") === "1";
  const showSuperseded = params.get("sup") === "1";

  const canvasActiveViewId = params.get("view")?.trim() || "all";

  const pvRaw = params.get("pv");
  const proofsView: ProofsViewFilter =
    pvRaw && VALID_PROOFS_VIEWS.has(pvRaw as ProofsViewFilter)
      ? (pvRaw as ProofsViewFilter)
      : "all";
  const proofsShowUnlinked = params.get("unlinked") === "1";

  const kindRaw = params.get("kind");
  const claimsKindFilter: ClaimKind | "all" =
    kindRaw && VALID_CLAIM_KINDS.has(kindRaw as ClaimKind)
      ? (kindRaw as ClaimKind)
      : "all";

  const statusRaw = params.get("status");
  const claimsStatusFilter: ClaimStatus | "all" =
    statusRaw && VALID_CLAIM_STATUSES.has(statusRaw as ClaimStatus)
      ? (statusRaw as ClaimStatus)
      : "all";

  const evidenceShowNonValid = params.get("nonvalid") === "1";

  const graphShowFailedEv = params.get("failed_ev") === "1";
  const graphShowViewsCol = params.get("views") !== "0";
  const graphShowEigeniusCol = params.get("eigenius") !== "0";
  const graphShowAttacks = params.get("attacks") !== "0";
  const graphFocusAttacksOnly =
    graphShowAttacks && params.get("attacks_only") === "1";

  return {
    workspaceId: workspaceIdRaw,
    state: {
      workbenchTab,
      inspectorTarget,
      whatIfEvidenceIds,
      whatIfClaimIds,
      whatIfAttackIds,
      whatIfUndercuts,
      whatIfMode,
      chatDrawerOpen,
      walkthroughOpen,
      showSuperseded,
      canvasActiveViewId,
      proofsView,
      proofsShowUnlinked,
      claimsKindFilter,
      claimsStatusFilter,
      evidenceShowNonValid,
      graphShowFailedEv,
      graphShowViewsCol,
      graphShowEigeniusCol,
      graphShowAttacks,
      graphFocusAttacksOnly,
    },
  };
}

export function reconcileStateWithSnapshot(
  parsed: ShareableViewStateWithoutWorkspace,
  snapshot: WorkspaceSnapshot
): ReconciledHashState {
  const warnings: string[] = [];

  const claimById = new Map(snapshot.claims.map(c => [c.id, c]));
  const evIds = new Set(snapshot.evidence.map(e => e.id));
  const attackIds = new Set(snapshot.attacks.map(a => a.id));
  const viewIds = new Set(snapshot.views.map(v => v.id));
  const viewIdBySlug = new Map<string, string>();
  for (const v of snapshot.views) {
    if (v.slug) viewIdBySlug.set(v.slug, v.id);
  }
  const layerIds = new Set(snapshot.promotions.map(p => p.layerId));

  let inspectorTarget: InspectorTarget | null = parsed.inspectorTarget;
  let selectedClaimId: number | null = null;
  let selectedEvidenceId: number | null = null;
  let highlightSpan: { startOffset: number; endOffset: number } | null = null;

  if (inspectorTarget) {
    switch (inspectorTarget.kind) {
      case "claim": {
        const claim = claimById.get(inspectorTarget.id);
        if (!claim) {
          warnings.push(
            `Shared claim C${inspectorTarget.id + 1} was not found in this workspace.`
          );
          inspectorTarget = null;
        } else {
          selectedClaimId = claim.id;
          selectedEvidenceId =
            claim.evidenceId.tag === "present" ? claim.evidenceId.id : null;
          const witness = claim.meta.witness;
          highlightSpan =
            witness?.verified &&
            typeof witness.startOffset === "number" &&
            typeof witness.endOffset === "number"
              ? {
                  startOffset: witness.startOffset,
                  endOffset: witness.endOffset,
                }
              : null;
        }
        break;
      }
      case "inference": {
        if (!claimById.has(inspectorTarget.claimId)) {
          warnings.push(
            `Shared inference for C${inspectorTarget.claimId + 1} was not found in this workspace.`
          );
          inspectorTarget = null;
        } else {
          selectedClaimId = inspectorTarget.claimId;
        }
        break;
      }
      case "evidence": {
        if (!evIds.has(inspectorTarget.id)) {
          warnings.push(
            `Shared evidence E${inspectorTarget.id + 1} was not found in this workspace.`
          );
          inspectorTarget = null;
        } else {
          selectedEvidenceId = inspectorTarget.id;
          highlightSpan = inspectorTarget.span ?? null;
        }
        break;
      }
      case "view": {
        if (!viewIds.has(inspectorTarget.id)) {
          const resolvedId = viewIdBySlug.get(inspectorTarget.id);
          if (resolvedId) {
            inspectorTarget = { kind: "view", id: resolvedId };
          } else {
            warnings.push(`Shared notebook view was not found in this workspace.`);
            inspectorTarget = null;
          }
        }
        break;
      }
      case "eigenius": {
        if (!layerIds.has(inspectorTarget.layerId)) {
          warnings.push(`Shared Eigenius layer was not found in this workspace.`);
          inspectorTarget = null;
        }
        break;
      }
    }
  }

  let canvasActiveViewId = parsed.canvasActiveViewId;
  if (canvasActiveViewId !== "all" && !viewIds.has(canvasActiveViewId)) {
    const resolvedId = viewIdBySlug.get(canvasActiveViewId);
    if (resolvedId) {
      canvasActiveViewId = resolvedId;
    } else {
      warnings.push(`Shared notebook view filter was not found — showing all views.`);
      canvasActiveViewId = "all";
    }
  }

  const whatIfEvidenceIds = parsed.whatIfEvidenceIds.filter(id => evIds.has(id));
  const whatIfClaimIds = parsed.whatIfClaimIds.filter(id => claimById.has(id));
  const whatIfAttackIds = parsed.whatIfAttackIds.filter(id => attackIds.has(id));
  const whatIfUndercuts = parsed.whatIfUndercuts.filter(u =>
    claimById.has(u.targetClaimId)
  );

  return {
    state: {
      ...parsed,
      inspectorTarget,
      canvasActiveViewId,
      whatIfEvidenceIds,
      whatIfClaimIds,
      whatIfAttackIds,
      whatIfUndercuts,
    },
    selectedClaimId,
    selectedEvidenceId,
    highlightSpan,
    warnings,
  };
}

export function buildShareUrl(
  state: ShareableViewState,
  loc: { origin: string; pathname: string; search: string }
): string {
  const hash = encodeStateToHash(state);
  return `${loc.origin}${loc.pathname}${loc.search}${hash}`;
}

export type ResolvedWalkthroughHref =
  | { inApp: true; hash: string; targetWorkspaceId: string | null }
  | { inApp: false };

/**
 * Determine whether a link clicked inside the Walkthrough Markdown pane should
 * navigate CharmDec in-app (without reloading) or open externally.
 *
 * Accepts:
 * - Relative CharmDec hashes: `#tab=canvas&view=summary&inspect=claim:C5`
 * - Same-workspace full URLs (even across hostnames, e.g. production links opened locally)
 */
export function resolveWalkthroughHref(
  href: string | undefined,
  activeWorkspaceId: string | null
): ResolvedWalkthroughHref {
  const trimmed = (href || "").trim();
  if (!trimmed) return { inApp: false };

  if (trimmed.startsWith("#")) {
    const parsed = decodeHashToState(trimmed);
    if (!parsed) return { inApp: false };
    return {
      inApp: true,
      hash: trimmed,
      targetWorkspaceId: parsed.workspaceId,
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (!url.hash) return { inApp: false };
      const parsed = decodeHashToState(url.hash);
      if (!parsed) return { inApp: false };
      if (!parsed.workspaceId || parsed.workspaceId === activeWorkspaceId) {
        return {
          inApp: true,
          hash: url.hash,
          targetWorkspaceId: parsed.workspaceId,
        };
      }
    } catch {
      return { inApp: false };
    }
  }

  return { inApp: false };
}

/**
 * Build a readable, workspace-portable relative hash link (`#tab=...`) and
 * suggested label for inserting into a Markdown walkthrough.
 */
export function buildWalkthroughRelativeLink(
  state: ShareableViewState,
  snapshot: WorkspaceSnapshot | null
): { hash: string; label: string } {
  const pairs: Array<[string, string]> = [];
  const labelParts: string[] = [];

  const tabLabels: Record<WorkbenchTab, string> = {
    graph: "Graph",
    proofs: "Proofs",
    canvas: "Notebook",
    eigenius: "Eigenius",
    claims: "Claims",
    evidence: "Evidence",
    scripts: "Scripts",
  };
  labelParts.push(tabLabels[state.workbenchTab]);

  if (state.workbenchTab !== "graph") {
    pairs.push(["tab", state.workbenchTab]);
  }

  // Active-tab filters (preferring readable view slug over UUID)
  switch (state.workbenchTab) {
    case "canvas":
      if (state.canvasActiveViewId && state.canvasActiveViewId !== "all") {
        const view = snapshot?.views.find(v => v.id === state.canvasActiveViewId);
        pairs.push(["view", view?.slug || state.canvasActiveViewId]);
        if (view?.title) labelParts.push(view.title);
      }
      break;
    case "proofs":
      if (state.proofsView !== "all") {
        pairs.push(["pv", state.proofsView]);
        labelParts.push(
          state.proofsView === "disputes" ? "Disputes" : "Derivations"
        );
      }
      if (state.proofsShowUnlinked) pairs.push(["unlinked", "1"]);
      break;
    case "claims":
      if (state.claimsKindFilter !== "all") {
        pairs.push(["kind", state.claimsKindFilter]);
        labelParts.push(state.claimsKindFilter);
      }
      if (state.claimsStatusFilter !== "all") {
        pairs.push(["status", state.claimsStatusFilter]);
        labelParts.push(state.claimsStatusFilter);
      }
      break;
    case "evidence":
      if (state.evidenceShowNonValid) pairs.push(["nonvalid", "1"]);
      break;
    case "graph":
      if (state.graphShowFailedEv) pairs.push(["failed_ev", "1"]);
      if (!state.graphShowViewsCol) pairs.push(["views", "0"]);
      if (!state.graphShowEigeniusCol) pairs.push(["eigenius", "0"]);
      if (!state.graphShowAttacks) {
        pairs.push(["attacks", "0"]);
      } else if (state.graphFocusAttacksOnly) {
        pairs.push(["attacks_only", "1"]);
        labelParts.push("Attacks");
      }
      break;
    case "eigenius":
    case "scripts":
      break;
  }

  // Inspector target using readable C#/E# labels & view slugs
  if (state.inspectorTarget) {
    switch (state.inspectorTarget.kind) {
      case "claim":
        pairs.push(["inspect", `claim:C${state.inspectorTarget.id + 1}`]);
        labelParts.push(`C${state.inspectorTarget.id + 1}`);
        break;
      case "inference":
        pairs.push(["inspect", `inference:C${state.inspectorTarget.claimId + 1}`]);
        labelParts.push(`Inference C${state.inspectorTarget.claimId + 1}`);
        break;
      case "evidence": {
        const sp = state.inspectorTarget.span;
        const base = `evidence:E${state.inspectorTarget.id + 1}`;
        pairs.push([
          "inspect",
          sp ? `${base}@${sp.startOffset}-${sp.endOffset}` : base,
        ]);
        labelParts.push(`E${state.inspectorTarget.id + 1}`);
        break;
      }
      case "view": {
        const targetView = snapshot?.views.find(
          v =>
            state.inspectorTarget?.kind === "view" &&
            v.id === state.inspectorTarget.id
        );
        pairs.push(["inspect", `view:${targetView?.slug || state.inspectorTarget.id}`]);
        if (targetView?.title) labelParts.push(targetView.title);
        break;
      }
      case "eigenius":
        pairs.push(["inspect", `eigenius:${state.inspectorTarget.layerId}`]);
        labelParts.push(`Layer ${state.inspectorTarget.layerId.slice(0, 8)}`);
        break;
    }
  }

  // What-If state using E#/C#/A# labels
  const wiTokens: string[] = [];
  if (state.whatIfEvidenceIds.length > 0) {
    const sorted = Array.from(new Set(state.whatIfEvidenceIds)).sort((a, b) => a - b);
    const val = sorted.map(id => `E${id + 1}`).join(",");
    pairs.push(["wi_e", val]);
    wiTokens.push(val);
  }
  if (state.whatIfClaimIds.length > 0) {
    const sorted = Array.from(new Set(state.whatIfClaimIds)).sort((a, b) => a - b);
    const val = sorted.map(id => `C${id + 1}`).join(",");
    pairs.push(["wi_c", val]);
    wiTokens.push(val);
  }
  if (state.whatIfAttackIds.length > 0) {
    const sorted = Array.from(new Set(state.whatIfAttackIds)).sort((a, b) => a - b);
    const val = sorted.map(id => `A${id + 1}`).join(",");
    pairs.push(["wi_a", val]);
    wiTokens.push(val);
  }
  if (state.whatIfUndercuts.length > 0) {
    const val = state.whatIfUndercuts
      .map(u =>
        u.targetGroupIdx === null
          ? `C${u.targetClaimId + 1}`
          : `C${u.targetClaimId + 1}:${u.targetGroupIdx}`
      )
      .join(",");
    pairs.push(["wi_u", val]);
    wiTokens.push(`undercut ${val}`);
  }
  if (state.whatIfMode) {
    pairs.push(["wi", "1"]);
    labelParts.push(
      wiTokens.length > 0 ? `What-If (${wiTokens.join(", ")})` : "What-If"
    );
  }

  if (state.showSuperseded) pairs.push(["sup", "1"]);

  const hash = pairs.length > 0 ? serializePairs(pairs) : "#tab=graph";
  return { hash, label: labelParts.join(" · ") };
}

/**
 * Check whether a walkthrough hash matches the user's current view state
 * (ignoring drawer open/close flags so the active link stays highlighted).
 */
export function isWalkthroughHashActive(
  linkHash: string,
  currentState: ShareableViewState,
  snapshot: WorkspaceSnapshot | null
): boolean {
  if (!snapshot || !currentState.activeWorkspaceId) return false;
  const parsed = decodeHashToState(linkHash);
  if (!parsed) return false;
  const reconciled = reconcileStateWithSnapshot(parsed.state, snapshot);
  const linkCanonical = encodeStateToHash({
    ...reconciled.state,
    activeWorkspaceId: currentState.activeWorkspaceId,
    walkthroughOpen: false,
    chatDrawerOpen: false,
  });
  const currentCanonical = encodeStateToHash({
    ...currentState,
    walkthroughOpen: false,
    chatDrawerOpen: false,
  });
  return linkCanonical === currentCanonical;
}
