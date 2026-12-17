import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { statusLabel } from "../lib/epistemic-ui.ts";
import {
  scenariosEqual,
  solveClaimCounterfactuals,
  type CounterfactualSet,
  type WhatIfScenario,
} from "../lib/whatif-analysis.ts";
import type { HydratedClaim } from "../types.ts";

interface ClaimFragilityPanelProps {
  claim: HydratedClaim;
}

export default function ClaimFragilityPanel({ claim }: ClaimFragilityPanelProps) {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const applyWhatIfScenario = useWorkspaceStore(s => s.applyWhatIfScenario);
  const addAnnotation = useWorkspaceStore(s => s.addAnnotation);

  const analysis = useMemo(
    () =>
      snapshot ? solveClaimCounterfactuals(snapshot.ledger, claim.id) : null,
    [snapshot, claim.id]
  );

  // Auto-open only when there's an actionable reinstatement path or hidden shared-evidence trap;
  // otherwise keep a calm 1-line summary that expands on click.
  const defaultOpen = Boolean(
    analysis &&
      (analysis.hiddenSharedEvidenceTrap ||
        (analysis.mode === "reinstate" && analysis.reinstatementSets.length > 0))
  );
  const [expanded, setExpanded] = useState(defaultOpen);
  const [showPremiseView, setShowPremiseView] = useState(false);
  const [fortifySent, setFortifySent] = useState(false);
  const [sendingFortify, setSendingFortify] = useState(false);

  useEffect(() => {
    setExpanded(defaultOpen);
    setShowPremiseView(false);
    setFortifySent(false);
  }, [claim.id, defaultOpen]);

  const currentScenario: WhatIfScenario = useMemo(
    () => ({
      evidenceIds: whatIfEvidenceIds,
      claimIds: whatIfClaimIds,
      attackIds: whatIfAttackIds,
      undercuts: whatIfUndercuts,
    }),
    [whatIfEvidenceIds, whatIfClaimIds, whatIfAttackIds, whatIfUndercuts]
  );

  if (!analysis || analysis.mode === "none") return null;

  // Leaf claims (observed/declared with no premiseGroups) inherently report one
  // source E# and cannot hold disjunctive backup premiseGroups themselves.
  // Only show the panel on leaf claims when they are defeated/contested and can be reinstated.
  const isLeafClaim = claim.premiseGroups.length === 0;
  if (isLeafClaim && analysis.reinstatementSets.length === 0) return null;

  const hasBreakSets =
    !isLeafClaim &&
    (analysis.evidenceCutSets.length > 0 || analysis.claimCutSets.length > 0);
  const hasReinstateSets = analysis.reinstatementSets.length > 0;
  if (!hasBreakSets && !hasReinstateSets) return null;

  const toggleScenario = (scenario: WhatIfScenario) => {
    if (scenariosEqual(currentScenario, scenario)) {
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

  const handleAskFortify = async () => {
    if (sendingFortify) return;
    setSendingFortify(true);
    try {
      const spofs = analysis.evidenceCutSets
        .filter(s => s.size === 1)
        .map(s => s.labels.join(" + "))
        .slice(0, 4)
        .join(", ");
      const trapSuffix = analysis.hiddenSharedEvidenceTrap
        ? " (Multiple disjunctive support paths currently trace back to the same underlying evidence.)"
        : "";
      await addAnnotation({
        targetType: "claim",
        targetId: String(claim.id),
        stance: "note",
        body: `Fragility check: ${claim.label} relies on a single source (${spofs}). Please find an independent corroborating source to add a backup premiseGroup.${trapSuffix}`,
      });
      setFortifySent(true);
    } finally {
      setSendingFortify(false);
    }
  };

  const renderSetRow = (
    set: CounterfactualSet,
    idx: number,
    variant: "break" | "reinstate"
  ) => {
    const active = scenariosEqual(currentScenario, set.scenario);
    const labelText =
      variant === "break"
        ? `Drop ${set.labels.join(" + ")}`
        : set.labels.join(" + ");

    return (
      <button
        key={`${variant}-${idx}-${set.labels.join(",")}`}
        type="button"
        onClick={() => toggleScenario(set.scenario)}
        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
          active
            ? variant === "reinstate"
              ? "border-emerald-400 bg-emerald-50/80 dark:border-emerald-700 dark:bg-emerald-950/40"
              : "border-amber-400 bg-amber-50/80 dark:border-amber-700 dark:bg-amber-950/40"
            : "border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 hover:border-amber-300 dark:hover:border-amber-800"
        }`}
      >
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="font-mono text-[10px] font-semibold text-zinc-800 dark:text-zinc-200">
            {labelText}
          </span>
          <span className="text-[10px] text-zinc-400">
            → {statusLabel(set.resultingStatus)}
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
            active
              ? "bg-amber-500 text-white"
              : "text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40"
          }`}
        >
          <FlaskConical size={9} />
          {active ? "Previewing" : "Preview"}
        </span>
      </button>
    );
  };

  // Plain-English 1-line summary badge
  const summaryBadge = (() => {
    if (analysis.mode === "reinstate") {
      const minSteps = analysis.reinstatementSets[0]?.size ?? 1;
      return {
        icon: <RotateCcw size={11} />,
        text: `Can reinstate (${minSteps} step${minSteps !== 1 ? "s" : ""})`,
        cls: "text-emerald-700 dark:text-emerald-300 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-800",
      };
    }
    if (analysis.hiddenSharedEvidenceTrap) {
      return {
        icon: <AlertTriangle size={11} />,
        text: "Hidden single source",
        cls: "text-amber-800 dark:text-amber-200 bg-amber-50 border-amber-300 dark:bg-amber-950/50 dark:border-amber-800",
      };
    }
    if (analysis.evidenceResilience === 1) {
      return {
        icon: <ShieldAlert size={11} />,
        text: "Relies on 1 source",
        cls: "text-rose-700 dark:text-rose-300 bg-rose-50 border-rose-200 dark:bg-rose-950/50 dark:border-rose-800",
      };
    }
    if (analysis.evidenceResilience && analysis.evidenceResilience >= 2) {
      return {
        icon: <ShieldCheck size={11} />,
        text: `${analysis.evidenceResilience} independent sources`,
        cls: "text-emerald-700 dark:text-emerald-300 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-800",
      };
    }
    return {
      icon: <FlaskConical size={11} />,
      text: "Sensitivity",
      cls: "text-zinc-600 dark:text-zinc-300 bg-zinc-100 border-zinc-200 dark:bg-zinc-800 dark:border-zinc-700",
    };
  })();

  const hasBothBreakViews =
    !isLeafClaim &&
    analysis.evidenceCutSets.length > 0 &&
    analysis.claimCutSets.length > 0;
  const activeBreakSets = isLeafClaim
    ? []
    : showPremiseView && analysis.claimCutSets.length > 0
      ? analysis.claimCutSets
      : analysis.evidenceCutSets.length > 0
        ? analysis.evidenceCutSets
        : analysis.claimCutSets;

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40 transition-colors"
      >
        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-200">
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span>
            {analysis.mode === "reinstate"
              ? "How to reinstate"
              : "Support resilience"}
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${summaryBadge.cls}`}
        >
          {summaryBadge.icon}
          {summaryBadge.text}
        </span>
      </button>

      {expanded && (
        <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-zinc-200/70 dark:border-zinc-800">
          {analysis.hiddenSharedEvidenceTrap && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-2.5 py-2 text-[11px] text-amber-900 dark:text-amber-200">
              <AlertTriangle
                size={13}
                className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400"
              />
              <span>
                All {claim.premiseGroups.length} support paths trace back to the same
                single evidence item — dropping it collapses every path at once.
              </span>
            </div>
          )}

          {activeBreakSets.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
                  What would break {claim.label}:
                </span>
                {hasBothBreakViews && (
                  <button
                    type="button"
                    onClick={() => setShowPremiseView(v => !v)}
                    className="text-[10px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline"
                  >
                    {showPremiseView ? "By evidence" : "By premise"}
                  </button>
                )}
              </div>
              <div className="space-y-1">
                {activeBreakSets.map((s, i) => renderSetRow(s, i, "break"))}
              </div>
            </div>
          )}

          {analysis.reinstatementSets.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] text-emerald-700 dark:text-emerald-300">
                {analysis.currentStatus === "contested"
                  ? `How to resolve contestation on ${claim.label}:`
                  : `How to reinstate ${claim.label}:`}
              </div>
              <div className="space-y-1">
                {analysis.reinstatementSets.map((s, i) =>
                  renderSetRow(s, i, "reinstate")
                )}
              </div>
            </div>
          )}

          {!isLeafClaim && analysis.mode === "break" && analysis.evidenceResilience === 1 && (
            <div className="pt-1.5 flex items-center justify-end border-t border-zinc-200/70 dark:border-zinc-800">
              <button
                type="button"
                disabled={sendingFortify || fortifySent}
                onClick={() => void handleAskFortify()}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-medium transition-colors ${
                  fortifySent
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-amber-50 hover:border-amber-300 dark:hover:bg-amber-950/40"
                }`}
              >
                {fortifySent ? (
                  <>
                    <Check size={10} />
                    Sent to agent
                  </>
                ) : (
                  <>
                    <Sparkles size={10} />
                    {sendingFortify ? "Sending..." : "Ask agent for backup source"}
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
