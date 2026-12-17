import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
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

  const [fortifySent, setFortifySent] = useState(false);
  const [sendingFortify, setSendingFortify] = useState(false);

  const analysis = useMemo(
    () =>
      snapshot ? solveClaimCounterfactuals(snapshot.ledger, claim.id) : null,
    [snapshot, claim.id]
  );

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

  const hasBreakSets =
    analysis.evidenceCutSets.length > 0 || analysis.claimCutSets.length > 0;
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
        ? " (Note: multiple disjunctive premiseGroups currently trace back to the same underlying evidence.)"
        : "";
      await addAnnotation({
        targetType: "claim",
        targetId: String(claim.id),
        stance: "note",
        body: `Fragility audit: ${claim.label} has evidence resilience k=1 (single point of failure on ${spofs}). Please gather an independent corroborating source to add a backup premiseGroup.${trapSuffix}`,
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
    const chipCls =
      variant === "reinstate"
        ? active
          ? "bg-emerald-600 text-white border-emerald-700"
          : "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800"
        : active
          ? "bg-amber-600 text-white border-amber-700"
          : "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800";

    return (
      <div
        key={`${variant}-${idx}-${set.labels.join(",")}`}
        className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-[11px] transition-colors ${
          active
            ? variant === "reinstate"
              ? "border-emerald-400 bg-emerald-50/70 dark:border-emerald-700 dark:bg-emerald-950/40"
              : "border-amber-400 bg-amber-50/80 dark:border-amber-700 dark:bg-amber-950/40"
            : "border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/60"
        }`}
      >
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="font-mono text-[10px] font-semibold text-zinc-800 dark:text-zinc-200">
            {set.labels.join(" + ")}
          </span>
          <span className="text-[10px] text-zinc-400">→</span>
          <span
            className={`text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.2 rounded border ${chipCls}`}
          >
            {statusLabel(set.resultingStatus)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => toggleScenario(set.scenario)}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 transition-colors ${
            active
              ? "border-amber-500 bg-amber-500 text-white hover:bg-amber-600"
              : "border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60"
          }`}
        >
          <FlaskConical size={10} />
          {active ? "Active" : "Load"}
        </button>
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <FlaskConical size={11} className="text-amber-600 dark:text-amber-400" />
          <span>
            {analysis.mode === "break"
              ? "Counterfactual Resilience"
              : "Minimal Reinstatement Paths"}
          </span>
        </div>

        {analysis.mode === "break" && analysis.evidenceResilience !== null && (
          <span
            title={`Minimum independent evidence retractions needed to knock ${claim.label} out of standing status`}
            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
              analysis.evidenceResilience === 1
                ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800"
                : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
            }`}
          >
            {analysis.evidenceResilience === 1 ? (
              <>
                <ShieldAlert size={10} />
                Fragile · SPOF (k=1)
              </>
            ) : (
              <>
                <ShieldCheck size={10} />
                Corroborated (k={analysis.evidenceResilience})
              </>
            )}
          </span>
        )}

        {analysis.mode === "reinstate" && analysis.reinstatementSets.length > 0 && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
            <RotateCcw size={10} />
            Min k={analysis.reinstatementSets[0].size}
          </span>
        )}
      </div>

      {/* Hidden shared-evidence trap callout */}
      {analysis.hiddenSharedEvidenceTrap && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-2.5 py-2 text-[11px] text-amber-900 dark:text-amber-200">
          <AlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>Hidden single point of failure:</strong> {claim.label} has{" "}
            {claim.premiseGroups.length} disjunctive paths (claim resilience{" "}
            <code className="font-mono">k={analysis.claimResilience ?? "≥2"}</code>),
            but all paths trace back to a single evidence item.
          </span>
        </div>
      )}

      {/* Minimal Evidence Cut-Sets */}
      {analysis.evidenceCutSets.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
            Minimal evidence cut-sets (dropping any row breaks {claim.label}):
          </div>
          <div className="space-y-1">
            {analysis.evidenceCutSets.map((s, i) => renderSetRow(s, i, "break"))}
          </div>
        </div>
      )}

      {/* Minimal Upstream Claim Cut-Sets */}
      {analysis.claimCutSets.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
            Minimal upstream premise cut-sets:
          </div>
          <div className="space-y-1">
            {analysis.claimCutSets.map((s, i) => renderSetRow(s, i, "break"))}
          </div>
        </div>
      )}

      {/* Minimal Reinstatement Sets (shown for defeated/premise_failed AND contested claims!) */}
      {analysis.reinstatementSets.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
            {analysis.currentStatus === "contested"
              ? `Clear contestation on ${claim.label}:`
              : `Minimal interventions to reinstate ${claim.label}:`}
          </div>
          <div className="space-y-1">
            {analysis.reinstatementSets.map((s, i) =>
              renderSetRow(s, i, "reinstate")
            )}
          </div>
        </div>
      )}

      {/* Ask Agent to Fortify (closes loop back to MCP agent on fragile claims) */}
      {analysis.mode === "break" && analysis.evidenceResilience === 1 && (
        <div className="pt-1 flex items-center justify-between gap-2 border-t border-zinc-200/70 dark:border-zinc-800">
          <span className="text-[10px] text-zinc-500 dark:text-zinc-400">
            Single-source dependency detected.
          </span>
          <button
            type="button"
            disabled={sendingFortify || fortifySent}
            onClick={() => void handleAskFortify()}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10px] font-semibold transition-colors ${
              fortifySent
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-amber-50 hover:border-amber-300 dark:hover:bg-amber-950/40"
            }`}
          >
            {fortifySent ? (
              <>
                <Check size={10} />
                Queued for agent
              </>
            ) : (
              <>
                <Sparkles size={10} />
                {sendingFortify ? "Sending..." : "Ask agent to fortify"}
              </>
            )}
          </button>
        </div>
      )}

      {analysis.truncated && (
        <div className="text-[10px] text-zinc-400 italic">
          Search capped at minimal sets up to k=3.
        </div>
      )}
    </div>
  );
}
