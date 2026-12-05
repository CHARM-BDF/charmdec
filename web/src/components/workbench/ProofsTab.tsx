import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FlaskConical,
  X,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import { isVerifiedVerdict } from "../../lib/eigenius-ui.ts";
import { simulateRetractions, type WhatIfSimulation } from "../../lib/whatif.ts";
import type {
  EigeniusPromotionRecord,
  HydratedClaim,
  HydratedEvidence,
  JustificationNode,
} from "../../types.ts";

interface RuleMeta {
  label: string;
  formula?: string;
  description?: string;
  resourceIri?: string;
}

function sourceLink(sid: string): string | null {
  const m = sid.match(/^PMID[:\s]*(\d+)$/i);
  if (m) return `https://pubmed.ncbi.nlm.nih.gov/${m[1]}/`;
  return null;
}

function shortToolServer(toolName: string): string {
  const idx = toolName.indexOf("__");
  return idx === -1 ? toolName : toolName.slice(0, idx);
}

function parseClaimIdRef(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const labelMatch = trimmed.match(/^C(\d+)$/i);
    if (labelMatch) {
      const n = Number(labelMatch[1]) - 1;
      return n >= 0 ? n : null;
    }
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
  }
  return null;
}

function shortIriTail(iri: unknown): string | null {
  if (typeof iri !== "string" || !iri.trim()) return null;
  const parts = iri.trim().split(/[:/#]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : iri.trim();
}

function extractProofParts(
  tree: JustificationNode | undefined
): { rules: RuleMeta[]; premiseClaimIds: number[] } {
  const rules: RuleMeta[] = [];
  const premiseClaimIds: number[] = [];
  const seen = new Set<number>();

  const walk = (raw: unknown) => {
    if (!raw || typeof raw !== "object") return;
    const node = raw as Record<string, unknown>;
    const kind = typeof node.kind === "string" ? node.kind : "";
    const kindLower = kind.toLowerCase();

    if (kindLower === "rule") {
      rules.push({
        label:
          (typeof node.label === "string" && node.label) ||
          shortIriTail(node.resourceIri) ||
          "rule",
        formula: typeof node.formula === "string" ? node.formula : undefined,
        description:
          typeof node.description === "string" ? node.description : undefined,
        resourceIri:
          typeof node.resourceIri === "string" ? node.resourceIri : undefined,
      });
      return;
    }

    if (kindLower === "institutionverdict") {
      const diag =
        typeof node.diagnostic === "string" ? node.diagnostic : undefined;
      const pVal =
        typeof node.pValue === "number"
          ? `p = ${node.pValue < 0.001 ? node.pValue.toExponential(2) : node.pValue.toFixed(4)}`
          : undefined;
      rules.push({
        label:
          shortIriTail(node.planIri) ||
          (typeof node.label === "string" && node.label) ||
          "InstitutionVerdict",
        formula: [diag, pVal].filter(Boolean).join(" · ") || undefined,
        resourceIri:
          typeof node.planIri === "string" ? node.planIri : undefined,
      });
      return;
    }

    const cid = parseClaimIdRef(node.claimId);
    if (kindLower === "claim" || cid !== null) {
      if (cid !== null && !seen.has(cid)) {
        seen.add(cid);
        premiseClaimIds.push(cid);
      }
      return;
    }

    // Recurse across any standard child container shape (n-ary or binary App trees)
    let walkedChild = false;
    for (const key of ["children", "premises", "args"] as const) {
      const arr = node[key];
      if (Array.isArray(arr)) {
        walkedChild = true;
        for (const ch of arr) walk(ch);
      }
    }
    if (node.left && typeof node.left === "object") {
      walkedChild = true;
      walk(node.left);
    }
    if (node.right && typeof node.right === "object") {
      walkedChild = true;
      walk(node.right);
    }

    // Leaf non-claim resource in an App tree (e.g. `{ kind: "Declared", resourceIri: "...:rule_..." }`)
    if (!walkedChild && (typeof node.resourceIri === "string" || typeof node.label === "string")) {
      rules.push({
        label:
          (typeof node.label === "string" && node.label) ||
          shortIriTail(node.resourceIri) ||
          kind ||
          "rule",
        resourceIri:
          typeof node.resourceIri === "string" ? node.resourceIri : undefined,
      });
    }
  };

  walk(tree);
  return { rules, premiseClaimIds };
}

interface DerivationProps {
  claim: HydratedClaim;
  claimsById: Map<number, HydratedClaim>;
  evById: Map<number, HydratedEvidence>;
  promoByClaimId: Map<number, EigeniusPromotionRecord>;
  sim: WhatIfSimulation;
  whatIfMode: boolean;
  hoveredClaimId: number | null;
  onHoverClaim: (id: number | null) => void;
  onInspectClaim: (id: number) => void;
  onInspectEvidence: (
    id: number,
    span: { startOffset: number; endOffset: number } | null
  ) => void;
  onToggleWhatIfClaim: (id: number) => void;
  onToggleWhatIfEvidence: (id: number) => void;
  onInspectLayer: (layerId: string) => void;
  visited?: Set<number>;
}

/**
 * Pure Gentzen natural-deduction renderer:
 *
 *      E6 · PMID:41184395                 E6 · PMID:32799423
 *      ────────────────── declared        ────────────────── declared
 *      C1: ...                            C2: ...
 *      ═══════════════════════════════════════════════════════════════  C8MultiTissueConvergenceRule ✓ Holds
 *                       C8: ...
 */
function GentzenNode({
  claim,
  claimsById,
  evById,
  promoByClaimId,
  sim,
  whatIfMode,
  hoveredClaimId,
  onHoverClaim,
  onInspectClaim,
  onInspectEvidence,
  onToggleWhatIfClaim,
  onToggleWhatIfEvidence,
  onInspectLayer,
  visited = new Set(),
}: DerivationProps) {
  const promo = promoByClaimId.get(claim.id);
  const verified = isVerifiedVerdict(promo?.verdict);
  const effectiveStatus = sim.simulatedClaimStatus.get(claim.id) ?? claim.status;
  const isDirectSimClaim = sim.simulatedClaimIds.has(claim.id);
  const isCascadedSimClaim = sim.cascadedClaimIds.has(claim.id);
  const isSimBroken = isDirectSimClaim || isCascadedSimClaim;
  const failed =
    effectiveStatus === "premise_failed" ||
    effectiveStatus === "rejected" ||
    effectiveStatus === "unverified" ||
    effectiveStatus === "retracted";

  const { rules, premiseClaimIds } = extractProofParts(promo?.proof?.tree);

  // Use explicit Eigenius proof premises when available, otherwise CharmDec ledger premises
  const childIds = useMemo(() => {
    const raw =
      premiseClaimIds.length > 0 ? premiseClaimIds : claim.premises;
    return raw.filter(pid => pid !== claim.id && !visited.has(pid) && claimsById.has(pid));
  }, [premiseClaimIds, claim.premises, claim.id, visited, claimsById]);

  const ev =
    claim.evidenceId.tag === "present"
      ? evById.get(claim.evidenceId.id)
      : undefined;
  const isSimEvBroken = ev ? sim.brokenEvidenceIds.has(ev.id) : false;
  const isDirectSimEv = ev ? sim.simulatedEvidenceIds.has(ev.id) : false;
  const witness = claim.meta.witness;
  const span =
    witness?.verified &&
    typeof witness.startOffset === "number" &&
    typeof witness.endOffset === "number"
      ? { startOffset: witness.startOffset, endOffset: witness.endOffset }
      : null;

  const nextVisited = new Set(visited);
  nextVisited.add(claim.id);

  // Leaf grounding step (raw evidence / PMID above a thin hairline, claim below)
  if (childIds.length === 0) {
    const primarySource = claim.meta.sourceIds?.[0];
    const sourceHref = primarySource ? sourceLink(primarySource) : null;
    const isHovered = hoveredClaimId === claim.id;

    return (
      <div className="inline-flex flex-col items-center min-w-[220px] max-w-[290px] shrink-0">
        {/* Grounding line above leaf */}
        {ev && (
          <div className="w-full flex flex-col items-center mb-1">
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
              <button
                type="button"
                onClick={() =>
                  whatIfMode
                    ? onToggleWhatIfEvidence(ev.id)
                    : onInspectEvidence(ev.id, span)
                }
                title={
                  whatIfMode
                    ? isDirectSimEv
                      ? "Click to restore evidence in What-If"
                      : "Click to simulate retracting this evidence"
                    : "Inspect evidence"
                }
                className={`rounded px-1 transition-colors ${
                  isSimEvBroken
                    ? "text-amber-700 dark:text-amber-300 line-through bg-amber-100/80 dark:bg-amber-950/60"
                    : whatIfMode
                      ? "hover:bg-amber-100/80 dark:hover:bg-amber-950/50 hover:text-amber-800 dark:hover:text-amber-200"
                      : "hover:text-zinc-900 dark:hover:text-zinc-100 hover:underline"
                }`}
              >
                {ev.label} · {shortToolServer(ev.meta.toolName)}
              </button>
              {primarySource && (
                <>
                  <span className="text-zinc-300 dark:text-zinc-700">·</span>
                  {sourceHref ? (
                    <a
                      href={sourceHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-violet-600 dark:text-violet-400 hover:underline"
                    >
                      {primarySource}
                      <ExternalLink size={9} />
                    </a>
                  ) : (
                    <span className="text-violet-600 dark:text-violet-400">
                      {primarySource}
                    </span>
                  )}
                </>
              )}
            </div>

            <div className="w-full flex items-center gap-2 mt-1">
              <div
                className={`flex-1 ${
                  failed
                    ? "border-t border-dashed border-rose-400"
                    : verified
                      ? "border-t-[3px] border-double border-emerald-600 dark:border-emerald-400"
                      : "border-t border-zinc-300 dark:border-zinc-700"
                }`}
              />
              <span
                className={`text-[10px] font-mono whitespace-nowrap ${
                  isSimBroken
                    ? "text-rose-500 dark:text-rose-400"
                    : verified
                      ? "text-emerald-700 dark:text-emerald-300 font-semibold"
                      : "text-zinc-400 dark:text-zinc-500"
                }`}
              >
                {isDirectSimClaim
                  ? "simulated retract"
                  : isCascadedSimClaim
                    ? "broken"
                    : verified && rules[0]?.label
                      ? rules[0].label
                      : claim.effectiveKind}
              </span>
              {verified && promo && !failed && (
                <button
                  type="button"
                  onClick={() => onInspectLayer(promo.layerId)}
                  title={`Eigenius kernel Verdict: Holds (layer ${promo.layerId.slice(0, 12)})`}
                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                >
                  <Check size={11} strokeWidth={2.5} />
                  <span>Holds</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Claim statement */}
        <button
          type="button"
          onMouseEnter={() => onHoverClaim(claim.id)}
          onMouseLeave={() => onHoverClaim(null)}
          onClick={() =>
            whatIfMode ? onToggleWhatIfClaim(claim.id) : onInspectClaim(claim.id)
          }
          title={
            whatIfMode
              ? isDirectSimClaim
                ? "Click to restore claim in What-If"
                : "Click to simulate retracting this premise"
              : "Inspect claim"
          }
          className={`text-center px-2 py-1 rounded-md transition-colors leading-snug ${
            isDirectSimClaim
              ? "bg-amber-50 dark:bg-amber-950/40 ring-1 ring-dashed ring-amber-400 dark:ring-amber-700"
              : isCascadedSimClaim
                ? "bg-rose-50/80 dark:bg-rose-950/30 ring-1 ring-rose-300 dark:ring-rose-800/80"
                : whatIfMode
                  ? "hover:bg-amber-50/80 dark:hover:bg-amber-950/30 hover:ring-1 hover:ring-amber-300 dark:hover:ring-amber-800 cursor-pointer"
                  : isHovered
                    ? "bg-zinc-100/90 dark:bg-zinc-800/70"
                    : "hover:bg-zinc-50 dark:hover:bg-zinc-900"
          }`}
        >
          <span
            className={`font-mono text-xs font-bold mr-1.5 ${
              failed
                ? "text-rose-600 dark:text-rose-400 line-through"
                : "text-zinc-900 dark:text-zinc-100"
            }`}
          >
            {claim.label}
          </span>
          <span
            className={`text-xs ${
              failed
                ? "text-zinc-400 dark:text-zinc-500 line-through"
                : "text-zinc-700 dark:text-zinc-300"
            }`}
          >
            {claim.meta.statement}
          </span>
        </button>
      </div>
    );
  }

  // Compound derivation step (premises side-by-side above the bar, rule on the right, conclusion below)
  const ruleLabel =
    rules[0]?.label ||
    (claim.effectiveKind === "marked" ? "synthesis" : claim.effectiveKind);

  return (
    <div className="inline-flex flex-col items-center">
      {/* Premises side-by-side */}
      <div className="flex items-end justify-center gap-9 pb-2.5 px-3">
        {childIds.map(pid => {
          const prem = claimsById.get(pid)!;
          return (
            <GentzenNode
              key={pid}
              claim={prem}
              claimsById={claimsById}
              evById={evById}
              promoByClaimId={promoByClaimId}
              sim={sim}
              whatIfMode={whatIfMode}
              hoveredClaimId={hoveredClaimId}
              onHoverClaim={onHoverClaim}
              onInspectClaim={onInspectClaim}
              onInspectEvidence={onInspectEvidence}
              onToggleWhatIfClaim={onToggleWhatIfClaim}
              onToggleWhatIfEvidence={onToggleWhatIfEvidence}
              onInspectLayer={onInspectLayer}
              visited={nextVisited}
            />
          );
        })}
      </div>

      {/* Horizontal Gentzen inference bar + rule name */}
      <div className="w-full flex items-center gap-3">
        <div
          className={`flex-1 ${
            failed
              ? "border-t-2 border-dashed border-rose-500"
              : verified
                ? "border-t-[3px] border-double border-emerald-600 dark:border-emerald-400"
                : "border-t-[1.5px] border-zinc-400 dark:border-zinc-500"
          }`}
        />
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span
            className={`font-mono text-[11px] ${
              failed
                ? "text-rose-600 dark:text-rose-400 line-through"
                : verified
                  ? "text-emerald-700 dark:text-emerald-300 font-semibold"
                  : "text-zinc-500 dark:text-zinc-400"
            }`}
          >
            {ruleLabel}
          </span>
          {verified && promo && (
            failed ? (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                <X size={12} strokeWidth={2.5} />
                <span>Invalidated</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onInspectLayer(promo.layerId)}
                title={`Eigenius kernel Verdict: Holds (layer ${promo.layerId.slice(0, 12)})`}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <Check size={12} strokeWidth={2.5} />
                <span>Holds</span>
              </button>
            )
          )}
          {!verified && isSimBroken && (
            <span className="text-[10px] font-mono font-semibold text-rose-600 dark:text-rose-400">
              {isDirectSimClaim ? "retracted (what-if)" : "premise failed"}
            </span>
          )}
        </div>
      </div>

      {/* Conclusion below the bar */}
      <button
        type="button"
        onMouseEnter={() => onHoverClaim(claim.id)}
        onMouseLeave={() => onHoverClaim(null)}
        onClick={() =>
          whatIfMode ? onToggleWhatIfClaim(claim.id) : onInspectClaim(claim.id)
        }
        title={
          whatIfMode
            ? isDirectSimClaim
              ? "Click to restore claim in What-If"
              : "Click to simulate retracting this derivation"
            : "Inspect claim"
        }
        className={`mt-2.5 px-3 py-1 rounded-md transition-colors text-center max-w-2xl leading-relaxed ${
          isDirectSimClaim
            ? "bg-amber-50 dark:bg-amber-950/40 ring-1 ring-amber-400 dark:ring-amber-700"
            : isCascadedSimClaim
              ? "bg-rose-50/70 dark:bg-rose-950/30 ring-1 ring-rose-300 dark:ring-rose-800/80"
              : whatIfMode
                ? "hover:bg-amber-50/80 dark:hover:bg-amber-950/30 hover:ring-1 hover:ring-amber-300 dark:hover:ring-amber-800"
                : "hover:bg-zinc-50 dark:hover:bg-zinc-900"
        }`}
      >
        <span
          className={`font-mono text-sm font-bold mr-2 ${
            failed
              ? "text-rose-600 dark:text-rose-400 line-through"
              : verified
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-zinc-900 dark:text-zinc-100"
          }`}
        >
          {claim.label}
        </span>
        <span
          className={`text-[13px] font-medium ${
            failed
              ? "text-zinc-500 dark:text-zinc-400 line-through"
              : "text-zinc-900 dark:text-zinc-100"
          }`}
        >
          {claim.meta.statement}
        </span>
      </button>
    </div>
  );
}

export default function ProofsTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const inspectEigeniusLayer = useWorkspaceStore(s => s.inspectEigeniusLayer);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfMode = useWorkspaceStore(s => s.whatIfMode);
  const setWhatIfMode = useWorkspaceStore(s => s.setWhatIfMode);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);

  const [hoveredByRoot, setHoveredByRoot] = useState<Record<number, number | null>>(
    {}
  );
  const [showUnlinked, setShowUnlinked] = useState(false);

  const sim = useMemo(
    () =>
      snapshot
        ? simulateRetractions(
            snapshot.ledger,
            snapshot.promotions,
            whatIfEvidenceIds,
            whatIfClaimIds
          )
        : simulateRetractions(
            { evidence: [], claims: [] },
            [],
            [],
            []
          ),
    [snapshot, whatIfEvidenceIds, whatIfClaimIds]
  );

  const claimsById = useMemo(
    () => new Map((snapshot?.claims || []).map(c => [c.id, c])),
    [snapshot?.claims]
  );

  const evById = useMemo(
    () => new Map((snapshot?.evidence || []).map(e => [e.id, e])),
    [snapshot?.evidence]
  );

  const promoByClaimId = useMemo(() => {
    const map = new Map<number, EigeniusPromotionRecord>();
    for (const p of snapshot?.promotions || []) {
      if (p.targetType !== "claim") continue;
      const cid = Number(p.targetId);
      if (!Number.isFinite(cid)) continue;
      const prev = map.get(cid);
      const score = (r: EigeniusPromotionRecord) =>
        (r.proof ? 4 : 0) + (isVerifiedVerdict(r.verdict) ? 2 : 0) + 1;
      if (!prev || score(p) > score(prev)) map.set(cid, p);
    }
    return map;
  }, [snapshot?.promotions]);

  // Top-level derived conclusions: active claims that either have premises or an Eigenius proof,
  // and aren't solely an intermediate premise of another derived conclusion.
  const { rootProofs, unlinkedFacts } = useMemo(() => {
    const active = (snapshot?.claims || []).filter(
      c => c.status !== "superseded" && c.status !== "retracted"
    );
    const usedAsPremise = new Set<number>();
    for (const c of active) {
      for (const p of c.premises) usedAsPremise.add(p);
      const promo = promoByClaimId.get(c.id);
      if (promo?.proof?.tree) {
        for (const p of extractProofParts(promo.proof.tree).premiseClaimIds) {
          usedAsPremise.add(p);
        }
      }
    }

    const derived = active
      .filter(c => c.premises.length > 0 || Boolean(promoByClaimId.get(c.id)?.proof))
      .filter(c => !usedAsPremise.has(c.id))
      .sort((a, b) => {
        const av = isVerifiedVerdict(promoByClaimId.get(a.id)?.verdict) ? 0 : 1;
        const bv = isVerifiedVerdict(promoByClaimId.get(b.id)?.verdict) ? 0 : 1;
        return av - bv || a.id - b.id;
      });

    const inAnyDerivation = new Set<number>();
    for (const d of derived) inAnyDerivation.add(d.id);
    for (const p of usedAsPremise) inAnyDerivation.add(p);

    const standalone = active.filter(c => !inAnyDerivation.has(c.id));
    return { rootProofs: derived, unlinkedFacts: standalone };
  }, [snapshot?.claims, promoByClaimId]);

  if (!snapshot) return null;

  if (rootProofs.length === 0 && unlinkedFacts.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center">
        <p className="text-xs text-zinc-400">
          No derivations yet. Multi-premise claims and Eigenius proofs will render here as
          natural-deduction trees.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-zinc-950">
      <div className="max-w-7xl mx-auto px-6 py-7 space-y-12">
        {/* Quiet What-If Mode Toggle */}
        <div className="flex items-center justify-end -mb-6">
          <button
            type="button"
            onClick={() => setWhatIfMode(!whatIfMode)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
              whatIfMode
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                : "border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-900"
            }`}
            title="Click any premise or evidence in the tree to simulate retraction without modifying the ledger"
          >
            <FlaskConical size={12} />
            <span>{whatIfMode ? "What-If Mode: On" : "What-If Mode"}</span>
          </button>
        </div>

        {rootProofs.map((root, idx) => {
          const promo = promoByClaimId.get(root.id);
          const verified = isVerifiedVerdict(promo?.verdict);
          const { rules } = extractProofParts(promo?.proof?.tree);
          const hoveredId = hoveredByRoot[root.id] ?? null;
          const hoveredClaim = hoveredId !== null ? claimsById.get(hoveredId) : undefined;
          const hoveredQuote = hoveredClaim?.meta.witness?.matchedText;

          return (
            <section
              key={root.id}
              className={
                idx > 0
                  ? "pt-10 border-t border-zinc-200/80 dark:border-zinc-800/80"
                  : ""
              }
            >
              {/* Quiet figure label */}
              <div className="flex items-center justify-between gap-4 mb-6 text-[11px] text-zinc-400">
                <span className="font-mono uppercase tracking-wider">
                  Derivation {root.label}
                  {verified ? " · Eigenius Kernel" : " · CharmDec Ledger"}
                </span>
                {promo && (
                  <button
                    type="button"
                    onClick={() => inspectEigeniusLayer(promo.layerId)}
                    className="font-mono hover:text-zinc-700 dark:hover:text-zinc-200 hover:underline"
                  >
                    {promo.branch} @ {promo.layerId.slice(0, 10)}…
                  </button>
                )}
              </div>

              {/* Centered scrollable Gentzen proof tree (w-max inner prevents left-edge flex clipping) */}
              <div className="overflow-x-auto pb-3">
                <div className="w-max min-w-full flex justify-center px-2">
                  <GentzenNode
                    claim={root}
                    claimsById={claimsById}
                    evById={evById}
                    promoByClaimId={promoByClaimId}
                    sim={sim}
                    whatIfMode={whatIfMode}
                    hoveredClaimId={hoveredId}
                    onHoverClaim={id =>
                      setHoveredByRoot(prev => ({ ...prev, [root.id]: id }))
                    }
                    onInspectClaim={id => focusClaim(id, false)}
                    onInspectEvidence={(id, span) => focusEvidence(id, span)}
                    onToggleWhatIfClaim={toggleWhatIfClaim}
                    onToggleWhatIfEvidence={toggleWhatIfEvidence}
                    onInspectLayer={inspectEigeniusLayer}
                  />
                </div>
              </div>

              {/* Single-line quiet footnote: shows verbatim quote on hover, or formal rule formula at rest */}
              <div className="mt-5 min-h-[22px] text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                {whatIfMode ? (
                  <span className="text-amber-700 dark:text-amber-400">
                    What-If Mode: click any premise or E# to toggle simulated failure — ledger is never modified
                  </span>
                ) : hoveredClaim && hoveredQuote ? (
                  <span className="font-mono text-emerald-700 dark:text-emerald-400">
                    {hoveredClaim.label} verbatim: "{hoveredQuote}"
                  </span>
                ) : rules[0]?.formula ? (
                  <span className="font-mono text-zinc-400 dark:text-zinc-500">
                    {rules[0].formula}
                  </span>
                ) : (
                  <span className="text-zinc-400/80">
                    Hover any premise to preview its verbatim anchor · Click to inspect
                  </span>
                )}
              </div>
            </section>
          );
        })}

        {/* Quiet disclosure for standalone facts not part of a derivation */}
        {unlinkedFacts.length > 0 && (
          <div className="pt-6 border-t border-zinc-200/70 dark:border-zinc-800/70">
            <button
              type="button"
              onClick={() => setShowUnlinked(v => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
            >
              {showUnlinked ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>
                Standalone grounded claims ({unlinkedFacts.length}:{" "}
                {unlinkedFacts.map(c => c.label).join(", ")})
              </span>
            </button>

            {showUnlinked && (
              <div className="mt-6 flex flex-wrap justify-center gap-10">
                {unlinkedFacts.map(c => (
                  <GentzenNode
                    key={c.id}
                    claim={c}
                    claimsById={claimsById}
                    evById={evById}
                    promoByClaimId={promoByClaimId}
                    sim={sim}
                    whatIfMode={whatIfMode}
                    hoveredClaimId={null}
                    onHoverClaim={() => {}}
                    onInspectClaim={id => focusClaim(id, false)}
                    onInspectEvidence={(id, span) => focusEvidence(id, span)}
                    onToggleWhatIfClaim={toggleWhatIfClaim}
                    onToggleWhatIfEvidence={toggleWhatIfEvidence}
                    onInspectLayer={inspectEigeniusLayer}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
