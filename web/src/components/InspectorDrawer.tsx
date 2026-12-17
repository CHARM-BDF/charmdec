import { useEffect, useRef, useState } from "react";
import {
  X,
  ArrowLeft,
  Ban,
  Zap,
  Code2,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  FileText,
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  XCircle,
  ShieldAlert,
  ShieldOff,
  Swords,
  Plus,
  History,
  Hash,
  Layers,
  Copy,
  Check,
  FlaskConical,
  Sigma,
} from "lucide-react";
import {
  previewRetractClaimImpact,
  previewRetractEvidenceImpact,
} from "../../../core/src/ops.ts";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import {
  EVIDENCE_STATUS_BADGE,
  KIND_BADGE,
  STATUS_BADGE,
  TOOL_CLASS_BADGE,
  statusLabel,
} from "../lib/epistemic-ui.ts";
import {
  buildEigenqlQuery,
  eigeniusNotebooksUrl,
  formatVerdictLabel,
  groupPromotionsByLayer,
  isVerifiedVerdict,
  verdictBadgeStyle,
} from "../lib/eigenius-ui.ts";
import {
  buildBestPromoByClaimId,
  combinatorExprFromPremiseGroups,
  describeCombinator,
  describeEpistemicRule,
  extractProofParts,
  formatCombinatorExpr,
  formatPValue,
  type CombinatorExpr,
} from "../lib/proof-ui.ts";
import AnnotationBar from "./workbench/AnnotationBar.tsx";
import WhatIfImpactList from "./WhatIfImpactList.tsx";
import KernelGuardrailsPanel from "./workbench/KernelGuardrailsPanel.tsx";
import { simulateRetractions } from "../lib/whatif.ts";
import type {
  AttackKind,
  ClaimStatus,
  EigeniusPromotionRecord,
  HydratedClaim,
} from "../types.ts";

function CombinatorTreeView({
  expr,
  claimsById,
  onFocusClaim,
  depth = 0,
}: {
  expr: CombinatorExpr;
  claimsById: Map<number, HydratedClaim>;
  onFocusClaim: (id: number) => void;
  depth?: number;
}) {
  if (expr.kind === "claim") {
    const p = claimsById.get(expr.claimId);
    if (!p) {
      return (
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/70 px-2.5 py-1.5 font-mono text-[11px] text-zinc-500">
          {expr.label || `C${expr.claimId + 1}`}
        </div>
      );
    }
    return (
      <button
        type="button"
        onClick={() => onFocusClaim(p.id)}
        title={`${p.label}: ${p.meta.statement}`}
        className="w-full text-left rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-950/70 px-2.5 py-1.5 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors flex items-start gap-2"
      >
        <span
          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${STATUS_BADGE[p.status]}`}
        >
          {p.label}
        </span>
        <span className="text-[11px] text-zinc-700 dark:text-zinc-300 leading-snug line-clamp-2 flex-1 min-w-0">
          {p.meta.statement}
        </span>
        <ChevronRight size={12} className="text-zinc-400 shrink-0 mt-0.5" />
      </button>
    );
  }

  if (expr.kind === "verdict") {
    const v = expr.verdict;
    return (
      <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/25 px-2.5 py-1.5 space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
            {v.label}
          </span>
          {v.pValue !== undefined && (
            <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
              p = {formatPValue(v.pValue)}
            </span>
          )}
        </div>
        {v.diagnostic && (
          <div className="font-mono text-[10px] text-zinc-600 dark:text-zinc-300">
            {v.diagnostic}
          </div>
        )}
      </div>
    );
  }

  const isOr = expr.kind === "or";
  const opSym = expr.operatorLabel || (isOr ? "∨" : "∧");
  const groupLabel = isOr
    ? expr.sourceKind === "sum"
      ? "Sum (∨) · either branch suffices"
      : "Disjunction (∨) · any branch suffices"
    : expr.sourceKind === "app"
      ? "App (∧) · all required"
      : "Conjunction (∧) · all required";

  const body = (
    <div className="space-y-1.5">
      {expr.children.map((ch, idx) => (
        <div key={idx} className="space-y-1.5">
          {idx > 0 && (
            <div className="flex justify-center">
              <span
                className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold ${
                  isOr
                    ? "bg-violet-100 text-violet-700 dark:bg-violet-950/80 dark:text-violet-300"
                    : "bg-zinc-200/70 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                }`}
              >
                {opSym}
              </span>
            </div>
          )}
          <CombinatorTreeView
            expr={ch}
            claimsById={claimsById}
            onFocusClaim={onFocusClaim}
            depth={depth + 1}
          />
        </div>
      ))}
    </div>
  );

  if (depth === 0) return body;

  return (
    <div
      className={`rounded-lg border p-2 space-y-1.5 ${
        isOr
          ? "border-violet-200/90 dark:border-violet-900/70 bg-violet-50/40 dark:bg-violet-950/20"
          : "border-zinc-200/90 dark:border-zinc-800 bg-zinc-100/50 dark:bg-zinc-900/50"
      }`}
    >
      <div
        className={`text-[9px] font-mono font-semibold uppercase tracking-wider ${
          isOr
            ? "text-violet-700 dark:text-violet-300"
            : "text-zinc-500 dark:text-zinc-400"
        }`}
      >
        {groupLabel}
      </div>
      {body}
    </div>
  );
}

function EigeniusPromotionCard({
  promotions,
  workspaceId,
  onInspectLayer,
}: {
  promotions: EigeniusPromotionRecord[];
  workspaceId?: string;
  onInspectLayer: (layerId: string) => void;
}) {
  if (promotions.length === 0) return null;
  return (
    <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/50 dark:bg-indigo-950/25 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
          <Layers size={11} />
          Promoted to Eigenius
        </span>
      </div>
      {promotions.map(p => {
        const { rules } = extractProofParts(p.proof?.tree);
        const showGuardrails = Boolean(
          p.proof &&
            ((p.proof.negativeControls && p.proof.negativeControls.length > 0) ||
              rules.some(r => r.formula?.includes("∀")))
        );
        return (
          <div
            key={p.id}
            className="rounded-lg bg-white/80 dark:bg-zinc-900/70 border border-indigo-200/60 dark:border-indigo-900/50 p-2 space-y-1 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onInspectLayer(p.layerId)}
                className="inline-flex items-center gap-1 font-mono font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
              >
                <span>{p.branch}</span>
                <span className="text-[10px] font-normal text-indigo-500">
                  @ {p.layerId.slice(0, 10)}… →
                </span>
              </button>
              <span
                className={`text-[9px] uppercase font-semibold px-1.5 py-0.2 rounded-full border ${verdictBadgeStyle(p.verdict)}`}
              >
                {formatVerdictLabel(p.verdict)}
              </span>
            </div>
            <div className="font-mono text-[10px] text-zinc-600 dark:text-zinc-300 break-all">
              {p.resourceIri}
            </div>
            {p.taskId && (
              <div className="font-mono text-[10px] text-zinc-400">
                task: {p.taskId}
              </div>
            )}
            {p.notes && (
              <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                {p.notes}
              </div>
            )}
            {showGuardrails && p.proof && (
              <KernelGuardrailsPanel
                controls={p.proof.negativeControls ?? []}
                approvedProposition={p.proof.proposition}
                workspaceId={workspaceId}
                promotionId={p.id}
                compact
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function ClaimIcon({ status }: { status: ClaimStatus }) {
  switch (status) {
    case "certified":
      return <CheckCircle2 size={14} className="text-emerald-500" />;
    case "inferred":
      return <Sparkles size={14} className="text-sky-500" />;
    case "contested":
      return <Swords size={14} className="text-amber-600 dark:text-amber-400" />;
    case "defeated":
      return <ShieldOff size={14} className="text-rose-600" />;
    case "unverified":
      return <AlertTriangle size={14} className="text-amber-500" />;
    case "premise_failed":
      return <XCircle size={14} className="text-rose-500" />;
    case "rejected":
      return <ShieldAlert size={14} className="text-red-500" />;
    case "retracted":
      return <Ban size={14} className="text-zinc-500" />;
    case "superseded":
      return <History size={14} className="text-zinc-400" />;
  }
}

function sourceLink(sid: string): string | null {
  const m = sid.match(/^PMID[:\s]*(\d+)$/i);
  if (m) return `https://pubmed.ncbi.nlm.nih.gov/${m[1]}/`;
  return null;
}

export default function InspectorDrawer() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const settings = useWorkspaceStore(s => s.settings);
  const target = useWorkspaceStore(s => s.inspectorTarget);
  const history = useWorkspaceStore(s => s.inspectorHistory);
  const inspectorBack = useWorkspaceStore(s => s.inspectorBack);
  const closeInspector = useWorkspaceStore(s => s.closeInspector);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const inspectEigeniusLayer = useWorkspaceStore(s => s.inspectEigeniusLayer);
  const retractClaim = useWorkspaceStore(s => s.retractClaim);
  const retractEvidence = useWorkspaceStore(s => s.retractEvidence);
  const assertAttack = useWorkspaceStore(s => s.assertAttack);
  const retractAttack = useWorkspaceStore(s => s.retractAttack);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);
  const toggleWhatIfAttack = useWorkspaceStore(s => s.toggleWhatIfAttack);
  const clearWhatIf = useWorkspaceStore(s => s.clearWhatIf);
  const setWorkbenchTab = useWorkspaceStore(s => s.setWorkbenchTab);

  const [showArgs, setShowArgs] = useState(false);
  const [showProofAst, setShowProofAst] = useState(false);
  const [confirmRetractKey, setConfirmRetractKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showAttackForm, setShowAttackForm] = useState(false);
  const [attackDirection, setAttackDirection] = useState<"outgoing" | "incoming">("incoming");
  const [attackKind, setAttackKind] = useState<AttackKind>("undercuts");
  const [attackPeerClaimId, setAttackPeerClaimId] = useState<string>("");
  const [attackGroupIdx, setAttackGroupIdx] = useState<string>("all");
  const [attackReasoning, setAttackReasoning] = useState("");
  const [submittingAttack, setSubmittingAttack] = useState(false);
  const markRef = useRef<HTMLElement>(null);

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey(cur => (cur === key ? null : cur));
    }, 1500);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeInspector();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeInspector]);

  useEffect(() => {
    setShowArgs(false);
    setShowProofAst(false);
    setConfirmRetractKey(null);
    setShowAttackForm(false);
    setAttackPeerClaimId("");
    setAttackGroupIdx("all");
    setAttackReasoning("");
    if (markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [target]);

  if (!snapshot || !target) return null;

  const claimsById = new Map(snapshot.claims.map(c => [c.id, c]));
  const evById = new Map(snapshot.evidence.map(e => [e.id, e]));
  const activeWhatIfSim =
    whatIfEvidenceIds.length > 0 ||
    whatIfClaimIds.length > 0 ||
    whatIfAttackIds.length > 0 ||
    whatIfUndercuts.length > 0
      ? simulateRetractions(
          snapshot.ledger,
          snapshot.promotions,
          whatIfEvidenceIds,
          whatIfClaimIds,
          whatIfAttackIds,
          whatIfUndercuts
        )
      : null;

  // ---------------- INFERENCE STEP INSPECTOR ----------------
  if (target.kind === "inference") {
    const claim = claimsById.get(target.claimId);
    if (!claim) return null;

    const promoByClaimId = buildBestPromoByClaimId(
      snapshot.promotions,
      isVerifiedVerdict
    );
    const promo = promoByClaimId.get(claim.id);
    const verified = isVerifiedVerdict(promo?.verdict);
    const {
      rules,
      verdicts,
      premiseClaimIds,
      combinator,
      operatorLabel,
      expr: proofExpr,
    } = extractProofParts(promo?.proof?.tree);

    const rawPremiseIds =
      premiseClaimIds.length > 0 ? premiseClaimIds : claim.premises;
    const premiseClaims = rawPremiseIds
      .filter(pid => pid !== claim.id)
      .flatMap(pid => {
        const p = claimsById.get(pid);
        return p ? [p] : [];
      });

    // Preserve the exact nested combinator structure from Eigenius when available;
    // otherwise construct the DNF combinator tree directly from CharmDec's premiseGroups.
    const ledgerPremiseExpr = combinatorExprFromPremiseGroups(claim.premiseGroups);
    const premiseExpr: CombinatorExpr | null =
      proofExpr && (proofExpr.kind !== "claim" || proofExpr.claimId !== claim.id)
        ? proofExpr
        : ledgerPremiseExpr ??
          (premiseClaims.length === 1
            ? { kind: "claim", claimId: premiseClaims[0].id }
            : premiseClaims.length > 1
              ? {
                  kind: "and",
                  sourceKind: "and",
                  children: premiseClaims.map(p => ({
                    kind: "claim",
                    claimId: p.id,
                  })),
                }
              : null);

    const effectiveCombinator =
      combinator ??
      (premiseExpr?.kind === "or"
        ? "or"
        : premiseExpr?.kind === "and"
          ? "and"
          : null);

    const ev =
      claim.evidenceId.tag === "present"
        ? evById.get(claim.evidenceId.id)
        : undefined;
    const witness = claim.meta.witness;
    const span =
      witness?.verified &&
      typeof witness.startOffset === "number" &&
      typeof witness.endOffset === "number"
        ? { startOffset: witness.startOffset, endOffset: witness.endOffset }
        : null;

    const ruleLabel =
      rules[0]?.label ||
      (effectiveCombinator === "sum"
        ? "Sum (∨)"
        : effectiveCombinator === "or"
          ? claim.premiseGroups.length > 1
            ? `∨ (${claim.premiseGroups.length} paths)`
            : "or (∨)"
          : premiseClaims.length > 0
            ? claim.effectiveKind === "marked"
              ? "synthesis"
              : claim.effectiveKind
            : claim.effectiveKind);
    const combinatorInfo = describeCombinator(effectiveCombinator, operatorLabel);
    const degradedSupport = activeWhatIfSim?.degradedClaimIds.get(claim.id);
    const epistemicNote = describeEpistemicRule(
      claim,
      premiseClaims,
      ev,
      verified
    );
    const hasExplicitRationale = Boolean(
      claim.meta.reasoning ||
        promo?.notes ||
        rules.some(r => r.description || r.formula) ||
        verdicts.length > 0 ||
        ev?.meta.codeText
    );
    const effectiveStatus =
      activeWhatIfSim?.simulatedClaimStatus.get(claim.id) ?? claim.status;
    const failed =
      effectiveStatus === "premise_failed" ||
      effectiveStatus === "rejected" ||
      effectiveStatus === "unverified" ||
      effectiveStatus === "retracted";

    const anns = (snapshot.annotations || []).filter(
      a => a.targetType === "claim" && a.targetId === String(claim.id)
    );
    const exprSummary = premiseExpr
      ? formatCombinatorExpr(premiseExpr, claimsById)
      : ev
        ? ev.label
        : "premises";
    const hasNestedGroup =
      (premiseExpr?.kind === "and" || premiseExpr?.kind === "or") &&
      premiseExpr.children.some(ch => ch.kind === "and" || ch.kind === "or");

    return (
      <aside className="w-[460px] max-w-[46vw] flex-shrink-0 flex flex-col border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-xl z-30">
        {/* Header */}
        <header className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {history.length > 0 && (
              <button
                type="button"
                onClick={inspectorBack}
                title="Back"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <ArrowLeft size={14} />
              </button>
            )}
            <Sigma
              size={14}
              className={
                verified
                  ? "text-emerald-600 dark:text-emerald-400 flex-shrink-0"
                  : "text-zinc-500 dark:text-zinc-400 flex-shrink-0"
              }
            />
            <span className="font-mono text-sm font-bold truncate">
              Inference → {claim.label}
            </span>
              {verified ? (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 shrink-0">
                <Check size={10} strokeWidth={2.5} />
                Holds
              </span>
            ) : (
              <span
                className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded shrink-0 ${KIND_BADGE[claim.effectiveKind]}`}
              >
                {claim.effectiveKind}
              </span>
            )}
            {degradedSupport && !failed && (
              <span
                title={`What-If: ${degradedSupport.surviving} of ${degradedSupport.total} disjunctive support paths remain intact`}
                className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 shrink-0"
              >
                survives ({degradedSupport.surviving}/{degradedSupport.total})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={closeInspector}
            title="Close inspector (Esc)"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={15} />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Visual Premises -> Rule -> Conclusion schematic */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                {premiseExpr ? "Premises" : "Grounding"}
              </span>
              {(premiseExpr?.kind === "and" || premiseExpr?.kind === "or") && (
                <span
                  className={`text-[10px] font-mono ${
                    premiseExpr.kind === "or"
                      ? "text-violet-700 dark:text-violet-300"
                      : "text-zinc-500 dark:text-zinc-400"
                  }`}
                >
                  {combinatorInfo.symbol} {combinatorInfo.text}
                </span>
              )}
            </div>

            {hasNestedGroup && (
              <div className="rounded-md bg-white/80 dark:bg-zinc-950/60 border border-zinc-200/80 dark:border-zinc-800 px-2 py-1 font-mono text-[10px] text-zinc-600 dark:text-zinc-300">
                {exprSummary} ⊢ {claim.label}
              </div>
            )}

            {premiseExpr ? (
              <CombinatorTreeView
                expr={premiseExpr}
                claimsById={claimsById}
                onFocusClaim={id => focusClaim(id, false)}
              />
            ) : ev ? (
              <button
                type="button"
                onClick={() => focusEvidence(ev.id, span)}
                className="w-full text-left rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-950/70 px-2.5 py-1.5 hover:border-emerald-400 dark:hover:border-emerald-700 transition-colors flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[11px] font-bold text-zinc-800 dark:text-zinc-200 shrink-0">
                    {ev.label}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500 truncate">
                    {ev.meta.toolName}
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  Inspect →
                </span>
              </button>
            ) : (
              <div className="text-[11px] text-zinc-400 italic">
                No upstream premises recorded.
              </div>
            )}

            {/* Inference bar */}
            <div className="flex items-center gap-2 py-0.5">
              <div
                className={`flex-1 ${
                  failed
                    ? "border-t-2 border-dashed border-rose-500"
                    : verified
                      ? "border-t-[3px] border-double border-emerald-600 dark:border-emerald-400"
                      : "border-t-[1.5px] border-zinc-400 dark:border-zinc-500"
                }`}
              />
              <span
                className={`font-mono text-[11px] font-semibold whitespace-nowrap ${
                  failed
                    ? "text-rose-600 dark:text-rose-400 line-through"
                    : verified
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-zinc-600 dark:text-zinc-300"
                }`}
              >
                {ruleLabel}
              </span>
            </div>

            {/* Conclusion */}
            <button
              type="button"
              onClick={() => focusClaim(claim.id, false)}
              className="w-full text-left rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-2 hover:border-emerald-400 dark:hover:border-emerald-700 transition-colors flex items-start gap-2"
            >
              <span
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${STATUS_BADGE[claim.status]}`}
              >
                {claim.label}
              </span>
              <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 leading-snug flex-1 min-w-0">
                {claim.meta.statement}
              </span>
              <ChevronRight
                size={13}
                className="text-zinc-400 shrink-0 mt-0.5"
              />
            </button>
          </div>

          {/* How premises combine: Eigenius formal rule / statistical verdict */}
          {promo && (
            <div
              className={`rounded-xl border p-3 space-y-2.5 ${
                verified
                  ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20"
                  : "border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  className={`flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider ${
                    verified
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-indigo-700 dark:text-indigo-300"
                  }`}
                >
                  <Layers size={11} />
                  Eigenius Formal Rule
                </div>
                <button
                  type="button"
                  onClick={() => inspectEigeniusLayer(promo.layerId)}
                  className="text-[11px] font-mono font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                >
                  {promo.branch} @ {promo.layerId.slice(0, 8)}… →
                </button>
              </div>

              {rules.map((r, idx) => (
                <div key={`${r.label}-${idx}`} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      {r.label}
                    </span>
                    {r.resourceIri && (
                      <span
                        title={r.resourceIri}
                        className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400 truncate max-w-[240px]"
                      >
                        {r.resourceIri}
                      </span>
                    )}
                  </div>
                  {r.formula && (
                    <div className="rounded-lg bg-white/90 dark:bg-zinc-950/80 border border-emerald-200/80 dark:border-emerald-900/70 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-emerald-950 dark:text-emerald-200 break-words">
                      {r.formula}
                    </div>
                  )}
                  {r.description && (
                    <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                      {r.description}
                    </p>
                  )}
                </div>
              ))}

              {verdicts.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-emerald-200/60 dark:border-emerald-900/50">
                  {verdicts.map((v, idx) => (
                    <div
                      key={`${v.label}-${idx}`}
                      className="text-[11px] space-y-0.5 text-zinc-700 dark:text-zinc-300"
                    >
                      {v.diagnostic && (
                        <div>
                          <span className="text-zinc-400">Diagnostic: </span>
                          <span className="font-mono">{v.diagnostic}</span>
                        </div>
                      )}
                      {v.pValue !== undefined && (
                        <div>
                          <span className="text-zinc-400">p-value: </span>
                          <span className="font-mono font-semibold">
                            {formatPValue(v.pValue)}
                          </span>
                        </div>
                      )}
                      {v.planIri && (
                        <div className="font-mono text-[10px] text-zinc-400 truncate">
                          plan: {v.planIri}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {promo.proof?.proposition && (
                <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400 mr-1.5">
                    Proposition
                  </span>
                  <span className="font-mono">{promo.proof.proposition}</span>
                </div>
              )}

              {promo.notes && (
                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  {promo.notes}
                </p>
              )}

              {promo.proof &&
                ((promo.proof.negativeControls &&
                  promo.proof.negativeControls.length > 0) ||
                  rules.some(r => r.formula?.includes("∀"))) && (
                  <KernelGuardrailsPanel
                    controls={promo.proof.negativeControls ?? []}
                    approvedProposition={promo.proof.proposition}
                    workspaceId={snapshot.workspace.id}
                    promotionId={promo.id}
                    compact
                  />
                )}

              {promo.proof?.tree && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowProofAst(v => !v)}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                  >
                    {showProofAst ? (
                      <ChevronDown size={11} />
                    ) : (
                      <ChevronRight size={11} />
                    )}
                    {showProofAst ? "Hide proof AST" : "View proof AST"}
                  </button>
                  {showProofAst && (
                    <pre className="mt-1.5 p-2 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-[10px] font-mono overflow-x-auto max-h-48 overflow-y-auto text-zinc-700 dark:text-zinc-300">
                      {JSON.stringify(promo.proof.tree, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Synthesis / Derivation Reasoning */}
          {claim.meta.reasoning && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                How Premises Combine
              </div>
              <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                {claim.meta.reasoning}
              </p>
            </div>
          )}

          {/* Backing Computation Script or Verbatim Anchor */}
          {ev && (ev.meta.codeText || witness?.matchedText) && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  {ev.meta.codeText && <Code2 size={11} />}
                  {ev.meta.codeText
                    ? `Derivation Code (${ev.meta.runtime})`
                    : "Verified Anchor Witness"}
                </span>
                <button
                  type="button"
                  onClick={() => focusEvidence(ev.id, span)}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Inspect {ev.label} →
                </button>
              </div>
              {ev.meta.codeText ? (
                <pre className="p-2 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-[10px] font-mono overflow-x-auto max-h-44 overflow-y-auto whitespace-pre-wrap text-zinc-800 dark:text-zinc-200">
                  {ev.meta.codeText}
                </pre>
              ) : (
                witness?.matchedText && (
                  <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-emerald-950 dark:text-emerald-200">
                    "{witness.matchedText}"
                  </div>
                )
              )}
            </div>
          )}

          {/* Epistemic Rule Note */}
          <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 px-3 py-2.5 space-y-1 text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Epistemic Rule
            </div>
            <p>{epistemicNote}</p>
            {!hasExplicitRationale && (
              <p className="text-zinc-400 dark:text-zinc-500 italic">
                No explicit combination rationale was attached to this step — leave a
                note below to ask your agent to explain or formalize it.
              </p>
            )}
          </div>

          {/* Reviewer Annotation on this Inference Step */}
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Annotate Inference Step (synced via MCP)
            </div>
            <AnnotationBar
              targetType="claim"
              targetId={String(claim.id)}
              annotations={anns}
              placeholder={`Question or dispute how ${exprSummary} combine into ${claim.label}...`}
            />
          </div>
        </div>
      </aside>
    );
  }

  // ---------------- CLAIM INSPECTOR ----------------
  if (target.kind === "claim") {
    const claim = claimsById.get(target.id);
    if (!claim) return null;

    const ev =
      claim.evidenceId.tag === "present"
        ? evById.get(claim.evidenceId.id)
        : undefined;
    const dependents = snapshot.claims.filter(
      c => c.status !== "superseded" && c.premises.includes(claim.id)
    );
    const impactIds = previewRetractClaimImpact(snapshot.ledger, claim.id);
    const anns = (snapshot.annotations || []).filter(
      a => a.targetType === "claim" && a.targetId === String(claim.id)
    );
    const claimPromotions = (snapshot.promotions || []).filter(
      p => p.targetType === "claim" && p.targetId === String(claim.id)
    );

    const witness = claim.meta.witness;
    const span =
      witness?.verified &&
      typeof witness.startOffset === "number" &&
      typeof witness.endOffset === "number"
        ? { startOffset: witness.startOffset, endOffset: witness.endOffset }
        : null;

    return (
      <aside className="w-[440px] max-w-[44vw] flex-shrink-0 flex flex-col border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-xl z-30">
        {/* Header */}
        <header className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {history.length > 0 && (
              <button
                type="button"
                onClick={inspectorBack}
                title="Back"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <ArrowLeft size={14} />
              </button>
            )}
            <ClaimIcon status={claim.status} />
            <span className="font-mono text-sm font-bold">{claim.label}</span>
            <span
              className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${KIND_BADGE[claim.effectiveKind]}`}
            >
              {claim.effectiveKind}
            </span>
            <span
              className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${STATUS_BADGE[claim.status]}`}
            >
              {statusLabel(claim.status)}
            </span>
          </div>
          <button
            type="button"
            onClick={closeInspector}
            title="Close inspector (Esc)"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={15} />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Statement */}
          <div className="space-y-2">
            <p className="text-[13px] leading-relaxed text-zinc-900 dark:text-zinc-100 font-medium">
              {claim.meta.statement}
            </p>
            {claim.claimedKind !== claim.effectiveKind && (
              <div className="inline-block text-[10px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                Reclassified from {claim.claimedKind} → {claim.effectiveKind}
              </div>
            )}
            {claim.meta.reasoning && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {claim.meta.reasoning}
              </p>
            )}
          </div>

          {/* Literature Source IDs */}
          {claim.meta.sourceIds && claim.meta.sourceIds.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
                Sources
              </span>
              {claim.meta.sourceIds.map(sid => {
                const href = sourceLink(sid);
                return href ? (
                  <a
                    key={sid}
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-mono text-[10px] hover:underline"
                  >
                    {sid}
                    <ExternalLink size={9} />
                  </a>
                ) : (
                  <span
                    key={sid}
                    className="px-2 py-0.5 rounded-full bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-mono text-[10px]"
                  >
                    {sid}
                  </span>
                );
              })}
            </div>
          )}

          {/* Grounded Evidence & Verified Quote */}
          {ev && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Grounded In
                </span>
                <button
                  type="button"
                  onClick={() => focusEvidence(ev.id, span)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Inspect {ev.label} payload →
                </button>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono font-bold text-zinc-800 dark:text-zinc-200">
                  {ev.label}
                </span>
                <span className="font-mono text-[11px] text-zinc-500 truncate">
                  {ev.meta.toolName}
                </span>
              </div>

              {witness?.matchedText && (
                <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-emerald-950 dark:text-emerald-200">
                  "{witness.matchedText}"
                </div>
              )}

              {claim.meta.anchor?.type === "jsonpath" && (
                <div className="font-mono text-[10px] text-zinc-500">
                  path: {claim.meta.anchor.path}
                </div>
              )}

              {witness && !witness.verified && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300">
                  Anchor check failed: {witness.reason}
                </div>
              )}
            </div>
          )}

          {/* Connections: Upstream Premises & Downstream Dependents */}
          {(claim.premises.length > 0 || dependents.length > 0) && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Graph Connections
              </div>
              {claim.premises.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] text-zinc-500">
                    {claim.premiseGroups.length > 1
                      ? `Supported by any of ${claim.premiseGroups.length} premise groups (∨):`
                      : "Depends on premises:"}
                  </div>
                  {claim.premiseGroups.length > 1 ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {claim.premiseGroups.map((grp, gIdx) => (
                        <div key={`pg-${gIdx}`} className="inline-flex items-center gap-1.5">
                          {gIdx > 0 && (
                            <span className="px-1 py-0.2 rounded font-mono text-[10px] font-bold bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300">
                              ∨
                            </span>
                          )}
                          <div className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60 px-1.5 py-0.5">
                            {grp.map((pid, pIdx) => {
                              const p = claimsById.get(pid);
                              return (
                                <span
                                  key={`pg-${gIdx}-${pid}`}
                                  className="inline-flex items-center gap-1"
                                >
                                  {pIdx > 0 && (
                                    <span className="font-mono text-[9px] text-zinc-400">
                                      ∧
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => focusClaim(pid, false)}
                                    className={`px-1.5 py-0.2 rounded font-mono text-[11px] font-semibold hover:brightness-95 ${
                                      p ? STATUS_BADGE[p.status] : "bg-red-100 text-red-700"
                                    }`}
                                  >
                                    {p ? p.label : `C${pid + 1}`}
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {claim.premises.map(pid => {
                        const p = claimsById.get(pid);
                        return (
                          <button
                            key={pid}
                            type="button"
                            onClick={() => focusClaim(pid, false)}
                            className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold hover:brightness-95 ${
                              p ? STATUS_BADGE[p.status] : "bg-red-100 text-red-700"
                            }`}
                          >
                            {p ? p.label : `C${pid + 1}`}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              {dependents.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] text-zinc-500">Supports downstream:</div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {dependents.map(d => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => focusClaim(d.id, false)}
                        className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold hover:brightness-95 ${STATUS_BADGE[d.status]}`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Dialectical Attacks (Rebuttals & Undercutters) */}
          {(() => {
            const incomingAttacks = (snapshot.attacks || []).filter(
              a => !a.retracted && a.targetClaimId === claim.id
            );
            const outgoingAttacks = (snapshot.attacks || []).filter(
              a => !a.retracted && a.attackerId === claim.id
            );
            const peerCandidates = snapshot.claims.filter(
              c =>
                c.id !== claim.id &&
                c.status !== "superseded" &&
                c.status !== "retracted"
            );
            const targetClaimForForm =
              attackDirection === "incoming"
                ? claim
                : attackPeerClaimId !== ""
                  ? claimsById.get(Number(attackPeerClaimId))
                  : undefined;

            const handleCreateAttack = async (e: React.FormEvent) => {
              e.preventDefault();
              if (attackPeerClaimId === "" || submittingAttack) return;
              const peerId = Number(attackPeerClaimId);
              if (!Number.isFinite(peerId)) return;
              const attackerClaimId =
                attackDirection === "outgoing" ? claim.id : peerId;
              const targetClaimId =
                attackDirection === "outgoing" ? peerId : claim.id;
              const targetGroupIdxVal =
                attackKind === "undercuts" && attackGroupIdx !== "all"
                  ? Number(attackGroupIdx)
                  : null;
              setSubmittingAttack(true);
              try {
                await assertAttack({
                  attackerClaimId,
                  targetClaimId,
                  kind: attackKind,
                  targetGroupIdx: targetGroupIdxVal,
                  reasoning: attackReasoning.trim() || undefined,
                });
                setShowAttackForm(false);
                setAttackPeerClaimId("");
                setAttackGroupIdx("all");
                setAttackReasoning("");
              } finally {
                setSubmittingAttack(false);
              }
            };

            return (
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <Swords size={11} className="text-rose-500" />
                    Dialectical Attacks (
                    {incomingAttacks.length + outgoingAttacks.length})
                  </span>
                  {claim.status !== "retracted" &&
                    claim.status !== "superseded" &&
                    peerCandidates.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAttackForm(v => !v)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border border-rose-200 dark:border-rose-800/80 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50"
                      >
                        <Plus size={10} />
                        {showAttackForm ? "Cancel" : "Add attack"}
                      </button>
                    )}
                </div>

                {incomingAttacks.length === 0 &&
                  outgoingAttacks.length === 0 &&
                  !showAttackForm && (
                    <div className="text-[11px] text-zinc-400 italic">
                      No rebuttals or undercutters linked to {claim.label}.
                    </div>
                  )}

                {incomingAttacks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] text-zinc-400 font-medium">
                      Attacked by:
                    </div>
                    {incomingAttacks.map(atk => {
                      const attacker = claimsById.get(atk.attackerId);
                      const simActive = activeWhatIfSim
                        ? activeWhatIfSim.simulatedAttackActive.get(atk.id) ?? false
                        : atk.active;
                      const isSimOff = whatIfAttackIds.includes(atk.id);
                      return (
                        <div
                          key={atk.id}
                          className={`rounded-lg border p-2 space-y-1 ${
                            simActive
                              ? "border-rose-200 dark:border-rose-900/70 bg-rose-50/40 dark:bg-rose-950/20"
                              : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 opacity-75"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[10px] font-bold text-zinc-500">
                                {atk.label}
                              </span>
                              <button
                                type="button"
                                onClick={() => focusClaim(atk.attackerId, false)}
                                className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold hover:brightness-95 ${
                                  attacker
                                    ? STATUS_BADGE[attacker.status]
                                    : "bg-zinc-100 text-zinc-700"
                                }`}
                              >
                                {attacker?.label ?? `C${atk.attackerId + 1}`}
                              </button>
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  atk.kind === "undercuts"
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-amber-700 dark:text-amber-300"
                                }`}
                              >
                                {atk.kind}
                                {atk.targetGroupIdx.tag === "present"
                                  ? ` [path ${atk.targetGroupIdx.id + 1}]`
                                  : ""}
                              </span>
                              {!simActive && (
                                <span className="text-[9px] uppercase font-mono px-1 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-500">
                                  inactive
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleWhatIfAttack(atk.id)}
                                title={
                                  isSimOff
                                    ? "Restore attack in What-If"
                                    : "Simulate retracting this attack (test reinstatement)"
                                }
                                className={`px-1.5 py-0.5 rounded text-[9px] font-medium border ${
                                  isSimOff
                                    ? "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                                    : "bg-white dark:bg-zinc-900 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-50"
                                }`}
                              >
                                {isSimOff ? "What-if: off" : "What-if off"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void retractAttack(atk.id)}
                                title="Permanently retract this attack"
                                className="p-0.5 rounded text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                              >
                                <Ban size={11} />
                              </button>
                            </div>
                          </div>
                          {atk.meta.reasoning && (
                            <div className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-snug">
                              {atk.meta.reasoning}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {outgoingAttacks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] text-zinc-400 font-medium">
                      Attacks:
                    </div>
                    {outgoingAttacks.map(atk => {
                      const tgt = claimsById.get(atk.targetClaimId);
                      const simActive = activeWhatIfSim
                        ? activeWhatIfSim.simulatedAttackActive.get(atk.id) ?? false
                        : atk.active;
                      const isSimOff = whatIfAttackIds.includes(atk.id);
                      return (
                        <div
                          key={atk.id}
                          className={`rounded-lg border p-2 space-y-1 ${
                            simActive
                              ? "border-amber-200 dark:border-amber-900/70 bg-amber-50/35 dark:bg-amber-950/20"
                              : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 opacity-75"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[10px] font-bold text-zinc-500">
                                {atk.label}
                              </span>
                              <span
                                className={`text-[10px] font-mono font-semibold ${
                                  atk.kind === "undercuts"
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-amber-700 dark:text-amber-300"
                                }`}
                              >
                                {atk.kind} →
                              </span>
                              <button
                                type="button"
                                onClick={() => focusClaim(atk.targetClaimId, false)}
                                className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold hover:brightness-95 ${
                                  tgt
                                    ? STATUS_BADGE[tgt.status]
                                    : "bg-zinc-100 text-zinc-700"
                                }`}
                              >
                                {tgt?.label ?? `C${atk.targetClaimId + 1}`}
                              </button>
                              {!simActive && (
                                <span className="text-[9px] uppercase font-mono px-1 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-500">
                                  inactive
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleWhatIfAttack(atk.id)}
                                className={`px-1.5 py-0.5 rounded text-[9px] font-medium border ${
                                  isSimOff
                                    ? "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                                    : "bg-white dark:bg-zinc-900 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-50"
                                }`}
                              >
                                {isSimOff ? "What-if: off" : "What-if off"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void retractAttack(atk.id)}
                                title="Permanently retract this attack"
                                className="p-0.5 rounded text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                              >
                                <Ban size={11} />
                              </button>
                            </div>
                          </div>
                          {atk.meta.reasoning && (
                            <div className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-snug">
                              {atk.meta.reasoning}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {showAttackForm && (
                  <form
                    onSubmit={handleCreateAttack}
                    className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/30 dark:bg-rose-950/20 p-2.5 space-y-2 text-[11px]"
                  >
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={attackDirection}
                        onChange={e =>
                          setAttackDirection(
                            e.target.value as "outgoing" | "incoming"
                          )
                        }
                        className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-1 text-[11px]"
                      >
                        <option value="incoming">← Attacked by</option>
                        <option value="outgoing">{claim.label} attacks →</option>
                      </select>
                      <select
                        value={attackKind}
                        onChange={e =>
                          setAttackKind(e.target.value as AttackKind)
                        }
                        className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-1 text-[11px]"
                      >
                        <option value="undercuts">⚡ undercuts (inference)</option>
                        <option value="rebuts">⚔ rebuts (conclusion)</option>
                      </select>
                    </div>

                    <select
                      value={attackPeerClaimId}
                      onChange={e => {
                        setAttackPeerClaimId(e.target.value);
                        setAttackGroupIdx("all");
                      }}
                      required
                      className="w-full rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-1 text-[11px]"
                    >
                      <option value="">
                        {attackDirection === "incoming"
                          ? "Select attacking claim..."
                          : "Select target claim..."}
                      </option>
                      {peerCandidates.map(pc => (
                        <option key={pc.id} value={String(pc.id)}>
                          {pc.label}: {pc.meta.statement.slice(0, 72)}
                        </option>
                      ))}
                    </select>

                    {attackKind === "undercuts" &&
                      targetClaimForForm &&
                      targetClaimForForm.premiseGroups.length > 1 && (
                        <select
                          value={attackGroupIdx}
                          onChange={e => setAttackGroupIdx(e.target.value)}
                          className="w-full rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-1 text-[11px]"
                        >
                          <option value="all">
                            Target entire claim (all paths)
                          </option>
                          {targetClaimForForm.premiseGroups.map((grp, idx) => (
                            <option key={idx} value={String(idx)}>
                              Path {idx + 1}:{" "}
                              {grp.map(p => `C${p + 1}`).join(" ∧ ")}
                            </option>
                          ))}
                        </select>
                      )}

                    <input
                      type="text"
                      value={attackReasoning}
                      onChange={e => setAttackReasoning(e.target.value)}
                      placeholder="Why does this attack hold? (optional rationale)"
                      className="w-full rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-[11px]"
                    />

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={!attackPeerClaimId || submittingAttack}
                        className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700 disabled:opacity-50"
                      >
                        {submittingAttack ? "Asserting..." : "Assert attack"}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })()}

          {/* Actions: Safe What-If Simulation & Confirmed Retract */}
          {claim.status !== "retracted" && claim.status !== "superseded" && (() => {
            const isSimulating = whatIfClaimIds.includes(claim.id);
            const isCascadedBroken = Boolean(
              !isSimulating && activeWhatIfSim?.brokenClaimIds.has(claim.id)
            );
            const isReinstated = Boolean(
              activeWhatIfSim?.reinstatedClaimIds.has(claim.id)
            );
            const key = `claim:${claim.id}`;
            const confirming = confirmRetractKey === key;
            const impactClaims = impactIds.flatMap(id => {
              const c = claimsById.get(id);
              return c ? [c] : [];
            });
            return (
              <div className="space-y-2">
                {isReinstated && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 px-2.5 py-1.5 text-[11px] text-emerald-900 dark:text-emerald-200">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <FlaskConical size={12} className="shrink-0" />
                      <span className="truncate font-medium">
                        ↑ Reinstated in active What-If simulation
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={clearWhatIf}
                      className="px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-zinc-900 text-[10px] font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 shrink-0"
                    >
                      Stop simulation
                    </button>
                  </div>
                )}

                {isCascadedBroken && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <FlaskConical size={12} className="shrink-0" />
                      <span className="truncate">
                        Broken in active What-If simulation
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={clearWhatIf}
                      className="px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-zinc-900 text-[10px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/60 shrink-0"
                    >
                      Stop simulation
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => toggleWhatIfClaim(claim.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                      isSimulating
                        ? "bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700"
                        : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 hover:bg-amber-100/80"
                    }`}
                  >
                    <FlaskConical size={12} />
                    {isSimulating
                      ? "Stop simulating"
                      : impactIds.length > 0
                        ? `What-if retract (breaks ${impactIds.length})`
                        : "What-if retract"}
                  </button>

                  {confirming ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRetractKey(null);
                          void retractClaim(claim.id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-600 text-white hover:bg-rose-700"
                      >
                        <Ban size={12} />
                        Confirm permanent retract
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRetractKey(null)}
                        className="px-2 py-1.5 rounded-lg text-[11px] text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRetractKey(key)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 hover:bg-rose-100"
                    >
                      <Ban size={12} />
                      Retract claim
                    </button>
                  )}
                </div>

                {(isSimulating || confirming) && impactClaims.length > 0 && (
                  <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/35 p-2.5 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      {isSimulating
                        ? "Simulating retraction — breaks"
                        : "Retracting will break"}{" "}
                      {impactClaims.length} downstream claim
                      {impactClaims.length !== 1 ? "s" : ""}
                    </div>
                    <WhatIfImpactList
                      items={impactClaims.map(c => ({
                        claim: c,
                        simulatedStatus: "premise_failed",
                      }))}
                      maxHeightClass="max-h-40"
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {/* Eigenius Kernel Promotion Record */}
          <EigeniusPromotionCard
            promotions={claimPromotions}
            workspaceId={snapshot.workspace.id}
            onInspectLayer={inspectEigeniusLayer}
          />

          {/* Reviewer Feedback */}
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Reviewer Feedback (synced via MCP)
            </div>
            <AnnotationBar
              targetType="claim"
              targetId={String(claim.id)}
              annotations={anns}
              placeholder={`Leave a note or dispute ${claim.label} for your agent...`}
            />
          </div>
        </div>
      </aside>
    );
  }

  // ---------------- EVIDENCE INSPECTOR ----------------
  if (target.kind === "evidence") {
    const ev = evById.get(target.id);
    if (!ev) return null;

    const linkedClaims = snapshot.claims.filter(
      c =>
        c.status !== "superseded" &&
        c.evidenceId.tag === "present" &&
        c.evidenceId.id === ev.id
    );
    const derivedChildren = snapshot.evidence.filter(e =>
      e.derivedFrom.includes(ev.id)
    );
    const impactIds = previewRetractEvidenceImpact(snapshot.ledger, ev.id);
    const anns = (snapshot.annotations || []).filter(
      a => a.targetType === "evidence" && a.targetId === String(ev.id)
    );
    const evPromotions = (snapshot.promotions || []).filter(
      p => p.targetType === "evidence" && p.targetId === String(ev.id)
    );

    const text = ev.meta.prettyText || ev.meta.contentText || "(empty)";
    const span = target.span ?? null;
    const hasValidSpan =
      span !== null &&
      span.startOffset >= 0 &&
      span.endOffset <= text.length &&
      span.endOffset > span.startOffset;

    return (
      <aside className="w-[460px] max-w-[46vw] flex-shrink-0 flex flex-col border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-xl z-30">
        {/* Header */}
        <header className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {history.length > 0 && (
              <button
                type="button"
                onClick={inspectorBack}
                title="Back"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <ArrowLeft size={14} />
              </button>
            )}
            <span className="font-mono text-sm font-bold">{ev.label}</span>
            <span
              className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${TOOL_CLASS_BADGE[ev.toolClass]}`}
            >
              {ev.toolClass}
            </span>
            <span
              className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${EVIDENCE_STATUS_BADGE[ev.status]}`}
            >
              {ev.status}
            </span>
          </div>
          <button
            type="button"
            onClick={closeInspector}
            title="Close inspector (Esc)"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={15} />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Tool metadata */}
          <div className="space-y-1.5">
            <div className="font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200 break-all">
              {ev.meta.toolName}
            </div>
            <div className="flex items-center gap-3 text-[10px] text-zinc-400 font-mono flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Hash size={10} />
                {ev.meta.contentHash.slice(0, 12)}
              </span>
              {ev.meta.runtime && <span>runtime: {ev.meta.runtime}</span>}
              <span>{text.length.toLocaleString()} chars</span>
            </div>

            {ev.meta.args && Object.keys(ev.meta.args).length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowArgs(v => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                >
                  {showArgs ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  Query arguments
                </button>
                {showArgs && (
                  <pre className="mt-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 p-2 text-[10px] font-mono overflow-x-auto">
                    {JSON.stringify(ev.meta.args, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* Connections */}
          {(ev.derivedFrom.length > 0 ||
            derivedChildren.length > 0 ||
            linkedClaims.length > 0) && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2">
              {ev.derivedFrom.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                  <span className="text-zinc-400">Derived from:</span>
                  {ev.derivedFrom.map(pid => (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => focusEvidence(pid, null)}
                      className="px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 font-mono text-[10px] font-semibold"
                    >
                      E{pid + 1}
                    </button>
                  ))}
                </div>
              )}
              {linkedClaims.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] text-zinc-400">
                    Grounds {linkedClaims.length} claim
                    {linkedClaims.length !== 1 ? "s" : ""}:
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {linkedClaims.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => focusClaim(c.id, false)}
                        className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold hover:brightness-95 ${STATUS_BADGE[c.status]}`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {derivedChildren.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                  <span className="text-zinc-400">Feeds derivations:</span>
                  {derivedChildren.map(ch => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => focusEvidence(ch.id, null)}
                      className="px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 font-mono text-[10px] font-semibold"
                    >
                      {ch.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Retract & Safe What-If Simulation */}
          {ev.status === "valid" && (() => {
            const isSimulating = whatIfEvidenceIds.includes(ev.id);
            const isCascadedBroken = Boolean(
              !isSimulating && activeWhatIfSim?.brokenEvidenceIds.has(ev.id)
            );
            const key = `ev:${ev.id}`;
            const confirming = confirmRetractKey === key;
            const evSim =
              (isSimulating || confirming) && impactIds.length > 0
                ? simulateRetractions(snapshot.ledger, snapshot.promotions, [ev.id], [])
                : null;
            const impactClaims = impactIds.flatMap(id => {
              const c = claimsById.get(id);
              return c ? [c] : [];
            });
            return (
              <div className="space-y-2">
                {isCascadedBroken && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <FlaskConical size={12} className="shrink-0" />
                      <span className="truncate">
                        Broken in active What-If simulation
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={clearWhatIf}
                      className="px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-zinc-900 text-[10px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/60 shrink-0"
                    >
                      Stop simulation
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => toggleWhatIfEvidence(ev.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                      isSimulating
                        ? "bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700"
                        : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 hover:bg-amber-100/80"
                    }`}
                  >
                    <FlaskConical size={12} />
                    {isSimulating
                      ? "Stop simulating"
                      : impactIds.length > 0
                        ? `What-if retract (breaks ${impactIds.length})`
                        : "What-if retract"}
                  </button>

                  {confirming ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRetractKey(null);
                          void retractEvidence(ev.id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-600 text-white hover:bg-rose-700"
                      >
                        <Ban size={12} />
                        Confirm permanent retract
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRetractKey(null)}
                        className="px-2 py-1.5 rounded-lg text-[11px] text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRetractKey(key)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 hover:bg-rose-100"
                    >
                      <Ban size={12} />
                      Retract evidence
                    </button>
                  )}
                </div>

                {(isSimulating || confirming) && impactClaims.length > 0 && (
                  <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/35 p-2.5 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                      {isSimulating
                        ? "Simulating retraction — breaks"
                        : "Retracting will break"}{" "}
                      {impactClaims.length} claim
                      {impactClaims.length !== 1 ? "s" : ""}
                    </div>
                    <WhatIfImpactList
                      items={impactClaims.map(c => ({
                        claim: c,
                        simulatedStatus: evSim?.simulatedClaimStatus.get(c.id),
                      }))}
                      maxHeightClass="max-h-40"
                    />
                  </div>
                )}
              </div>
            );
          })()}

          {/* Derivation code */}
          {ev.meta.codeText && (
            <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/20 p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-300 mb-1">
                <Code2 size={11} />
                Derivation Code ({ev.meta.runtime})
              </div>
              <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap text-zinc-800 dark:text-zinc-200">
                {ev.meta.codeText}
              </pre>
            </div>
          )}

          {/* Attached images */}
          {ev.meta.artifacts && ev.meta.artifacts.length > 0 && (
            <div className="space-y-2">
              {ev.meta.artifacts.map(art =>
                art.type === "image" ? (
                  <div
                    key={art.id}
                    className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-2 bg-white dark:bg-zinc-900"
                  >
                    <div className="text-[10px] font-mono text-zinc-500 mb-1">
                      {art.title}
                    </div>
                    <img
                      src={art.content}
                      alt={art.title}
                      className="max-w-full rounded"
                    />
                  </div>
                ) : null
              )}
            </div>
          )}

          {/* Eigenius Kernel Promotion Record */}
          <EigeniusPromotionCard
            promotions={evPromotions}
            onInspectLayer={inspectEigeniusLayer}
          />

          {/* Payload with exact anchor highlight */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 overflow-hidden">
            <div className="px-3 py-1.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-[10px] text-zinc-500">
              <span className="font-semibold uppercase tracking-wider">
                {ev.meta.isJson ? "JSON Output" : "Raw Output"}
              </span>
              {hasValidSpan && (
                <span className="text-emerald-600 dark:text-emerald-400 font-mono">
                  exact span [{span!.startOffset}..{span!.endOffset}]
                </span>
              )}
            </div>
            <pre className="p-3 text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap break-words max-h-[380px] overflow-y-auto text-zinc-800 dark:text-zinc-200">
              {hasValidSpan ? (
                <>
                  {text.slice(0, span!.startOffset)}
                  <mark
                    ref={markRef}
                    className="bg-emerald-300/90 dark:bg-emerald-600/70 text-zinc-950 dark:text-white rounded px-0.5 py-0.5 ring-2 ring-emerald-500"
                  >
                    {text.slice(span!.startOffset, span!.endOffset)}
                  </mark>
                  {text.slice(span!.endOffset)}
                </>
              ) : (
                text
              )}
            </pre>
          </div>

          {/* Reviewer Feedback */}
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Reviewer Feedback (synced via MCP)
            </div>
            <AnnotationBar
              targetType="evidence"
              targetId={String(ev.id)}
              annotations={anns}
              placeholder={`Add a note or dispute ${ev.label} for your agent...`}
            />
          </div>
        </div>
      </aside>
    );
  }

  // ---------------- VIEW INSPECTOR ----------------
  if (target.kind === "view") {
    const view = snapshot.views.find(v => v.id === target.id);
    if (!view) return null;
    const anns = (snapshot.annotations || []).filter(
      a => a.targetType === "view" && a.targetId === view.id
    );

    return (
      <aside className="w-[420px] max-w-[44vw] flex-shrink-0 flex flex-col border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-xl z-30">
        <header className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {history.length > 0 && (
              <button
                type="button"
                onClick={inspectorBack}
                title="Back"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <ArrowLeft size={14} />
              </button>
            )}
            <FileText size={14} className="text-indigo-500 flex-shrink-0" />
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
              Notebook {view.kind}
            </span>
          </div>
          <button
            type="button"
            onClick={closeInspector}
            title="Close inspector (Esc)"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {view.title}
            </h3>
            {view.description && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {view.description}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setWorkbenchTab("canvas");
              closeInspector();
            }}
            className="w-full py-2 px-3 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 text-xs font-medium hover:opacity-90 transition-opacity"
          >
            Read full {view.kind} in Notebook →
          </button>

          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Reviewer Feedback (synced via MCP)
            </div>
            <AnnotationBar
              targetType="view"
              targetId={view.id}
              annotations={anns}
              placeholder={`Feedback on "${view.title}" for your agent...`}
            />
          </div>
        </div>
      </aside>
    );
  }

  // ---------------- EIGENIUS LAYER INSPECTOR ----------------
  if (target.kind === "eigenius") {
    const layers = groupPromotionsByLayer(snapshot.promotions);
    const layer = layers.find(l => l.layerId === target.layerId);
    if (!layer) return null;

    const claimEntries = layer.entries.filter(e => e.targetType === "claim");
    const evEntries = layer.entries.filter(e => e.targetType === "evidence");
    const eigenql = buildEigenqlQuery(layer);

    return (
      <aside className="w-[460px] max-w-[46vw] flex-shrink-0 flex flex-col border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-xl z-30">
        <header className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {history.length > 0 && (
              <button
                type="button"
                onClick={inspectorBack}
                title="Back"
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <ArrowLeft size={14} />
              </button>
            )}
            <Layers size={14} className="text-indigo-500 flex-shrink-0" />
            <span className="font-mono text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
              Eigenius · {layer.branch}
            </span>
            <span
              className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded-full border flex-shrink-0 ${verdictBadgeStyle(layer.topVerdict)}`}
            >
              {formatVerdictLabel(layer.topVerdict)}
            </span>
          </div>
          <button
            type="button"
            onClick={closeInspector}
            title="Close inspector (Esc)"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Layer Hash & Actions */}
          <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/40 dark:bg-indigo-950/20 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                Committed Layer ID
              </span>
              <button
                type="button"
                onClick={() => copyText("layerId", layer.layerId)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-white dark:bg-zinc-900 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50"
              >
                {copiedKey === "layerId" ? <Check size={10} /> : <Copy size={10} />}
                {copiedKey === "layerId" ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200 break-all">
              {layer.layerId}
            </div>
            {layer.notes && (
              <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed">
                {layer.notes}
              </p>
            )}
            <div className="flex items-center gap-2 pt-1 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setWorkbenchTab("eigenius");
                  closeInspector();
                }}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 text-[11px] font-medium hover:opacity-90"
              >
                Open Eigenius Tab →
              </button>
              <a
                href={eigeniusNotebooksUrl(settings)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              >
                Eigenius UI
                <ExternalLink size={10} />
              </a>
            </div>
          </div>

          {/* Promoted Claims */}
          {claimEntries.length > 0 && (
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Promoted Claims ({claimEntries.length})
              </div>
              <div className="space-y-1.5">
                {claimEntries.map(entry => {
                  const cid = Number(entry.targetId);
                  const claim = claimsById.get(cid);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => focusClaim(cid, false)}
                      className="w-full text-left rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-700 bg-white dark:bg-zinc-900/60 p-2.5 space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {claim && <ClaimIcon status={claim.status} />}
                          <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                            {claim ? claim.label : `C${cid + 1}`}
                          </span>
                          {claim && (
                            <span className="text-[10px] text-zinc-400 capitalize">
                              {claim.effectiveKind}
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded-full border ${verdictBadgeStyle(entry.verdict)}`}
                        >
                          {formatVerdictLabel(entry.verdict)}
                        </span>
                      </div>
                      {claim && (
                        <p className="text-[11px] text-zinc-700 dark:text-zinc-200 line-clamp-2 leading-snug">
                          {claim.meta.statement}
                        </p>
                      )}
                      <div className="font-mono text-[10px] text-zinc-400 break-all">
                        {entry.resourceIri}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Promoted Evidence */}
          {evEntries.length > 0 && (
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Promoted Evidence ({evEntries.length})
              </div>
              <div className="space-y-1.5">
                {evEntries.map(entry => {
                  const eid = Number(entry.targetId);
                  const ev = evById.get(eid);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => focusEvidence(eid, null)}
                      className="w-full text-left rounded-xl border border-zinc-200 dark:border-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-700 bg-white dark:bg-zinc-900/60 p-2.5 space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-zinc-900 dark:text-zinc-100">
                          {ev ? ev.label : `E${eid + 1}`}
                        </span>
                        {ev && (
                          <span className="font-mono text-[10px] text-zinc-500 truncate">
                            {ev.meta.toolName}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400 break-all">
                        {entry.resourceIri}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Copyable EigenQL Query */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 overflow-hidden">
            <div className="px-3 py-1.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-[10px] text-zinc-500">
              <span className="font-semibold uppercase tracking-wider">
                EigenQL Query
              </span>
              <button
                type="button"
                onClick={() => copyText("eigenql", eigenql)}
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
              >
                {copiedKey === "eigenql" ? <Check size={10} /> : <Copy size={10} />}
                {copiedKey === "eigenql" ? "Copied" : "Copy"}
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono leading-relaxed overflow-x-auto text-zinc-800 dark:text-zinc-200">
              {eigenql}
            </pre>
          </div>
        </div>
      </aside>
    );
  }

  return null;
}
