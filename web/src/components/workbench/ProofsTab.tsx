import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FlaskConical,
  ShieldOff,
  Swords,
  X,
  Zap,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import { isVerifiedVerdict } from "../../lib/eigenius-ui.ts";
import {
  buildBestPromoByClaimId,
  extractProofParts,
} from "../../lib/proof-ui.ts";
import { simulateRetractions, type WhatIfSimulation } from "../../lib/whatif.ts";
import DisputeTreeSection, { computeDisputeTreeRoots } from "./DisputeTree.tsx";
import KernelGuardrailsPanel from "./KernelGuardrailsPanel.tsx";
import type {
  EigeniusPromotionRecord,
  HydratedAttack,
  HydratedClaim,
  HydratedEvidence,
} from "../../types.ts";

function sourceLink(sid: string): string | null {
  const m = sid.match(/^PMID[:\s]*(\d+)$/i);
  if (m) return `https://pubmed.ncbi.nlm.nih.gov/${m[1]}/`;
  return null;
}

function shortToolServer(toolName: string): string {
  const idx = toolName.indexOf("__");
  return idx === -1 ? toolName : toolName.slice(0, idx);
}

interface DerivationProps {
  claim: HydratedClaim;
  isRoot?: boolean;
  claimsById: Map<number, HydratedClaim>;
  evById: Map<number, HydratedEvidence>;
  attacks: HydratedAttack[];
  promoByClaimId: Map<number, EigeniusPromotionRecord>;
  sim: WhatIfSimulation;
  whatIfMode: boolean;
  hoveredClaimId: number | null;
  activeInferenceClaimId: number | null;
  onHoverClaim: (id: number | null) => void;
  onInspectClaim: (id: number) => void;
  onInspectInference: (claimId: number) => void;
  onInspectEvidence: (
    id: number,
    span: { startOffset: number; endOffset: number } | null
  ) => void;
  onToggleWhatIfClaim: (id: number) => void;
  onToggleWhatIfEvidence: (id: number) => void;
  onToggleWhatIfAttack: (id: number) => void;
  onToggleWhatIfUndercut: (targetClaimId: number, targetGroupIdx?: number | null) => void;
  onInspectLayer: (layerId: string) => void;
  visited?: Set<number>;
}

/**
 * Pure Gentzen natural-deduction renderer with live defeasible attack hooks:
 *
 *      E6 · PMID:41184395                 E6 · PMID:32799423
 *      ────────────────── declared        ────────────────── declared
 *      C1: ...                            C2: ...
 *      ═══════════════════════════════════════════════════════════  Rule   - - ⚡ undercut by C4
 *                       C8: ...   [⚔ rebutted by C5]
 */
function GentzenNode({
  claim,
  isRoot = false,
  claimsById,
  evById,
  attacks,
  promoByClaimId,
  sim,
  whatIfMode,
  hoveredClaimId,
  activeInferenceClaimId,
  onHoverClaim,
  onInspectClaim,
  onInspectInference,
  onInspectEvidence,
  onToggleWhatIfClaim,
  onToggleWhatIfEvidence,
  onToggleWhatIfAttack,
  onToggleWhatIfUndercut,
  onInspectLayer,
  visited = new Set(),
}: DerivationProps) {
  const promo = promoByClaimId.get(claim.id);
  const verified = isVerifiedVerdict(promo?.verdict);
  const effectiveStatus = sim.simulatedClaimStatus.get(claim.id) ?? claim.status;
  const isDirectSimClaim = sim.simulatedClaimIds.has(claim.id);
  const isCascadedSimClaim = sim.cascadedClaimIds.has(claim.id);
  const isSimBroken = isDirectSimClaim || isCascadedSimClaim;
  const isReinstated = sim.reinstatedClaimIds.has(claim.id);
  const isDefeated = effectiveStatus === "defeated";
  const isContested = effectiveStatus === "contested";
  const degraded = sim.degradedClaimIds.get(claim.id);
  const failed =
    effectiveStatus === "premise_failed" ||
    effectiveStatus === "defeated" ||
    effectiveStatus === "rejected" ||
    effectiveStatus === "unverified" ||
    effectiveStatus === "retracted";

  const incomingUndercuts = attacks.filter(
    a => !a.retracted && a.kind === "undercuts" && a.targetClaimId === claim.id
  );
  const incomingRebuts = attacks.filter(a => {
    if (a.retracted || a.kind !== "rebuts" || a.targetClaimId !== claim.id) {
      return false;
    }
    // On non-root premises inside another proof tree, only show active rebuttals
    // (or all rebuttals when What-If Mode is active) so defeated cross-tree attacks
    // don't clutter unrelated derivations.
    const active = sim.simulatedAttackActive.get(a.id) ?? false;
    return isRoot || whatIfMode || active;
  });
  // Only show outgoing attack notes on the root conclusion of a derivation,
  // never on leaf/intermediate premises inside unrelated proof trees.
  const outgoingAttacks = isRoot
    ? attacks.filter(a => !a.retracted && a.attackerId === claim.id)
    : [];
  const hasHypoUndercut = sim.simulatedUndercuts.some(
    u => u.targetClaimId === claim.id
  );

  const { rules, premiseClaimIds, combinator } = extractProofParts(
    promo?.proof?.tree
  );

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

  const renderUndercutHooks = () => {
    const anyActiveUndercut = incomingUndercuts.some(
      a => sim.simulatedAttackActive.get(a.id) ?? false
    );
    return (
      <>
        {incomingUndercuts.length > 0 && (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span
              className={`w-3 border-t-2 border-dashed ${
                anyActiveUndercut
                  ? "border-rose-500 dark:border-rose-400"
                  : "border-zinc-300 dark:border-zinc-700"
              }`}
            />
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono border ${
                anyActiveUndercut
                  ? "bg-rose-50/90 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800"
                  : "bg-zinc-100/80 text-zinc-400 border-zinc-200 dark:bg-zinc-900 dark:text-zinc-500 dark:border-zinc-800"
              }`}
            >
              <Zap size={9} className="shrink-0" />
              <span className="font-medium">undercut by</span>
              {incomingUndercuts.map((atk, idx) => {
                const active = sim.simulatedAttackActive.get(atk.id) ?? false;
                const attacker = claimsById.get(atk.attackerId);
                const groupSuffix =
                  atk.targetGroupIdx.tag === "present"
                    ? `[g${atk.targetGroupIdx.id + 1}]`
                    : "";
                return (
                  <span key={atk.id} className="inline-flex items-center">
                    {idx > 0 && <span className="text-zinc-400 mr-0.5">,</span>}
                    <button
                      type="button"
                      onClick={() =>
                        whatIfMode
                          ? onToggleWhatIfAttack(atk.id)
                          : onInspectClaim(atk.attackerId)
                      }
                      title={
                        `${atk.label}: ${attacker?.label ?? `C${atk.attackerId + 1}`} undercuts ${claim.label}${groupSuffix}` +
                        (atk.meta.reasoning ? ` — ${atk.meta.reasoning}` : "") +
                        (whatIfMode
                          ? " (Click to toggle attack in What-If)"
                          : " (Click to inspect attacker)")
                      }
                      className={`font-bold hover:underline px-0.5 rounded ${
                        active
                          ? "text-rose-800 dark:text-rose-200"
                          : "text-zinc-400 dark:text-zinc-500 line-through"
                      }`}
                    >
                      {attacker?.label ?? `C${atk.attackerId + 1}`}
                      {groupSuffix}
                    </button>
                  </span>
                );
              })}
            </span>
          </span>
        )}
        {hasHypoUndercut && (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="w-3 border-t-2 border-dashed border-rose-500" />
            <button
              type="button"
              onClick={() => onToggleWhatIfUndercut(claim.id, null)}
              title="Click to remove hypothetical undercut"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-rose-600 text-white hover:bg-rose-700"
            >
              <Zap size={9} />
              <span>what-if undercut</span>
              <X size={9} />
            </button>
          </span>
        )}
        {whatIfMode && !hasHypoUndercut && (
          <button
            type="button"
            onClick={() => onToggleWhatIfUndercut(claim.id, null)}
            title={`Test a hypothetical undercut on ${claim.label}'s inference bar without modifying the ledger`}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-medium border border-dashed border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400 dark:hover:bg-rose-950/40 whitespace-nowrap"
          >
            <Zap size={8} />
            <span>Test undercut</span>
          </button>
        )}
      </>
    );
  };

  const renderRebuttalChips = () => {
    if (incomingRebuts.length === 0 && outgoingAttacks.length === 0) return null;
    const anyActiveRebut = incomingRebuts.some(
      a => sim.simulatedAttackActive.get(a.id) ?? false
    );
    return (
      <div className="mt-1 flex items-center justify-center gap-2.5 flex-wrap text-[10px] font-mono">
        {incomingRebuts.length > 0 && (
          <span
            className={`inline-flex items-center gap-1 ${
              anyActiveRebut
                ? "text-amber-800 dark:text-amber-300"
                : "text-zinc-400 dark:text-zinc-500"
            }`}
          >
            <Swords size={9} className="shrink-0" />
            <span>rebutted by</span>
            {incomingRebuts.map((atk, idx) => {
              const active = sim.simulatedAttackActive.get(atk.id) ?? false;
              const attacker = claimsById.get(atk.attackerId);
              return (
                <span key={`in-${atk.id}`} className="inline-flex items-center">
                  {idx > 0 && <span className="text-zinc-400 mr-0.5">,</span>}
                  <button
                    type="button"
                    onClick={() =>
                      whatIfMode
                        ? onToggleWhatIfAttack(atk.id)
                        : onInspectClaim(atk.attackerId)
                    }
                    title={
                      `${atk.label}: ${attacker?.label ?? `C${atk.attackerId + 1}`} rebuts ${claim.label}` +
                      (atk.meta.reasoning ? ` — ${atk.meta.reasoning}` : "") +
                      (whatIfMode
                        ? " (Click to toggle rebuttal in What-If)"
                        : " (Click to inspect rebutting claim)")
                    }
                    className={`font-semibold hover:underline ${
                      active ? "" : "line-through opacity-70"
                    }`}
                  >
                    {attacker?.label ?? `C${atk.attackerId + 1}`}
                    {!active ? " (defeated)" : ""}
                  </button>
                </span>
              );
            })}
          </span>
        )}
        {outgoingAttacks.length > 0 && (
          <span className="inline-flex items-center gap-1 text-zinc-400 dark:text-zinc-500">
            {outgoingAttacks.map((atk, idx) => {
              const active = sim.simulatedAttackActive.get(atk.id) ?? false;
              const target = claimsById.get(atk.targetClaimId);
              return (
                <span key={`out-${atk.id}`} className="inline-flex items-center gap-0.5">
                  {idx > 0 && <span className="mx-0.5">·</span>}
                  <button
                    type="button"
                    onClick={() =>
                      whatIfMode
                        ? onToggleWhatIfAttack(atk.id)
                        : onInspectClaim(atk.targetClaimId)
                    }
                    title={
                      `${atk.label}: ${claim.label} ${atk.kind} ${target?.label ?? `C${atk.targetClaimId + 1}`}` +
                      (atk.meta.reasoning ? ` — ${atk.meta.reasoning}` : "") +
                      (whatIfMode
                        ? " (Click to toggle attack in What-If)"
                        : " (Click to inspect target claim)")
                    }
                    className={`hover:underline ${
                      !active
                        ? "line-through text-zinc-400 dark:text-zinc-500"
                        : atk.kind === "undercuts"
                          ? "text-rose-600/80 dark:text-rose-400/80"
                          : "text-amber-700/90 dark:text-amber-400/90"
                    }`}
                  >
                    → {atk.kind} {target?.label ?? `C${atk.targetClaimId + 1}`}
                    {!active ? " (off)" : ""}
                  </button>
                </span>
              );
            })}
          </span>
        )}
      </div>
    );
  };

  // Leaf grounding step (raw evidence / PMID above a thin hairline, claim below)
  if (childIds.length === 0) {
    const primarySource = claim.meta.sourceIds?.[0];
    const sourceHref = primarySource ? sourceLink(primarySource) : null;
    const isHovered = hoveredClaimId === claim.id;

    return (
      <div className="inline-flex flex-col items-center min-w-[220px] max-w-[310px] shrink-0">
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

            <div className="w-full flex items-center gap-1.5 mt-1 flex-wrap justify-center">
              <button
                type="button"
                onClick={() => onInspectInference(claim.id)}
                title={
                  rules[0]?.formula
                    ? `${rules[0].label}: ${rules[0].formula} — Click to inspect grounding & inference`
                    : `Click to inspect how ${ev.label} grounds ${claim.label}`
                }
                className={`group flex-1 min-w-[120px] flex items-center gap-2 py-0.5 px-1 -mx-1 rounded transition-colors ${
                  activeInferenceClaimId === claim.id
                    ? "bg-emerald-50/90 dark:bg-emerald-950/40 ring-1 ring-emerald-300 dark:ring-emerald-800"
                    : "hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60"
                }`}
              >
                <div
                  className={`flex-1 ${
                    failed
                      ? "border-t border-dashed border-rose-500"
                      : isContested
                        ? "border-t-2 border-dotted border-amber-500"
                        : verified
                          ? "border-t-[3px] border-double border-emerald-600 dark:border-emerald-400"
                          : "border-t border-zinc-300 dark:border-zinc-700 group-hover:border-zinc-500 dark:group-hover:border-zinc-400"
                  }`}
                />
                <span
                  className={`text-[10px] font-mono whitespace-nowrap ${
                    isSimBroken || isDefeated
                      ? "text-rose-500 dark:text-rose-400"
                      : isContested
                        ? "text-amber-700 dark:text-amber-400 font-semibold"
                        : verified
                          ? "text-emerald-700 dark:text-emerald-300 font-semibold group-hover:underline"
                          : "text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 group-hover:underline"
                  }`}
                >
                  {isDirectSimClaim
                    ? "simulated retract"
                    : isDefeated
                      ? "defeated"
                      : isCascadedSimClaim
                        ? "broken"
                        : verified && rules[0]?.label
                          ? rules[0].label
                          : claim.effectiveKind}
                </span>
              </button>
              {verified && promo && !failed && !isContested && (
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
              {renderUndercutHooks()}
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
            isReinstated
              ? "bg-emerald-50/90 dark:bg-emerald-950/40 ring-2 ring-emerald-500/60"
              : isDirectSimClaim
                ? "bg-amber-50 dark:bg-amber-950/40 ring-1 ring-dashed ring-amber-400 dark:ring-amber-700"
                : isCascadedSimClaim || isDefeated
                  ? "bg-rose-50/80 dark:bg-rose-950/30 ring-1 ring-dashed ring-rose-400 dark:ring-rose-800/80"
                  : isContested
                    ? "bg-amber-50/70 dark:bg-amber-950/30 ring-1 ring-rose-300 dark:ring-rose-800/80"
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
                : isContested
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-zinc-900 dark:text-zinc-100"
            }`}
          >
            {claim.label}
          </span>
          {isReinstated && (
            <span className="inline-flex items-center mr-1.5 px-1 py-0.2 rounded bg-emerald-600 text-white font-mono text-[9px] font-bold uppercase">
              ↑ Reinstated
            </span>
          )}
          {!isReinstated && isContested && (
            <span className="inline-flex items-center mr-1.5 px-1 py-0.2 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 font-mono text-[9px] font-bold uppercase">
              ⚔ Contested
            </span>
          )}
          {!isReinstated && isDefeated && (
            <span className="inline-flex items-center mr-1.5 px-1 py-0.2 rounded bg-rose-600/15 text-rose-700 dark:text-rose-300 font-mono text-[9px] font-bold uppercase">
              Defeated
            </span>
          )}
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

        {renderRebuttalChips()}
      </div>
    );
  }

  // Compound derivation step (premises side-by-side above the bar, rule + undercut hooks on the right, conclusion below)
  const ruleLabel =
    rules[0]?.label ||
    (combinator === "sum"
      ? "Sum (∨)"
      : combinator === "or"
        ? "or (∨)"
        : claim.premiseGroups.length > 1
          ? `∨ (${claim.premiseGroups.length} paths)`
          : claim.effectiveKind === "marked"
            ? "synthesis"
            : claim.effectiveKind);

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
              attacks={attacks}
              promoByClaimId={promoByClaimId}
              sim={sim}
              whatIfMode={whatIfMode}
              hoveredClaimId={hoveredClaimId}
              activeInferenceClaimId={activeInferenceClaimId}
              onHoverClaim={onHoverClaim}
              onInspectClaim={onInspectClaim}
              onInspectInference={onInspectInference}
              onInspectEvidence={onInspectEvidence}
              onToggleWhatIfClaim={onToggleWhatIfClaim}
              onToggleWhatIfEvidence={onToggleWhatIfEvidence}
              onToggleWhatIfAttack={onToggleWhatIfAttack}
              onToggleWhatIfUndercut={onToggleWhatIfUndercut}
              onInspectLayer={onInspectLayer}
              visited={nextVisited}
            />
          );
        })}
      </div>

      {/* Horizontal Gentzen inference bar + rule name + crimson dashed undercutter hooks */}
      <div className="w-full flex items-center gap-2 flex-wrap justify-center">
        <button
          type="button"
          onClick={() => onInspectInference(claim.id)}
          title={
            rules[0]?.description || rules[0]?.formula
              ? `${ruleLabel}: ${rules[0].description || rules[0].formula} — Click to inspect inference step`
              : `Click to inspect how premises combine into ${claim.label}`
          }
          className={`group flex-1 min-w-[200px] flex items-center gap-3 py-1 px-1.5 -mx-1.5 rounded-md transition-colors ${
            activeInferenceClaimId === claim.id
              ? verified
                ? "bg-emerald-50/90 dark:bg-emerald-950/40 ring-1 ring-emerald-300 dark:ring-emerald-800"
                : "bg-zinc-100/90 dark:bg-zinc-800/70 ring-1 ring-zinc-300 dark:ring-zinc-700"
              : verified
                ? "hover:bg-emerald-50/60 dark:hover:bg-emerald-950/30"
                : "hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60"
          }`}
        >
          <div
            className={`flex-1 ${
              failed
                ? "border-t-2 border-dashed border-rose-500"
                : isContested
                  ? "border-t-2 border-dotted border-amber-500"
                  : verified
                    ? "border-t-[3px] border-double border-emerald-600 dark:border-emerald-400"
                    : "border-t-[1.5px] border-zinc-400 dark:border-zinc-500 group-hover:border-zinc-600 dark:group-hover:border-zinc-300"
            }`}
          />
          <span
            className={`font-mono text-[11px] whitespace-nowrap ${
              failed
                ? "text-rose-600 dark:text-rose-400 line-through"
                : isContested
                  ? "text-amber-700 dark:text-amber-400 font-semibold"
                  : verified
                    ? "text-emerald-700 dark:text-emerald-300 font-semibold group-hover:underline"
                    : "text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-900 dark:group-hover:text-zinc-100 group-hover:underline"
            }`}
          >
            {ruleLabel}
          </span>
        </button>

        <div className="flex items-center gap-2 whitespace-nowrap flex-wrap">
          {verified && promo && (
            failed ? (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                <X size={12} strokeWidth={2.5} />
                <span>{isDefeated ? "Defeated" : "Invalidated"}</span>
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
          {!verified && isDefeated && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold text-rose-600 dark:text-rose-400">
              <ShieldOff size={11} />
              <span>defeated</span>
            </span>
          )}
          {!verified && !isDefeated && isSimBroken && (
            <span className="text-[10px] font-mono font-semibold text-rose-600 dark:text-rose-400">
              {isDirectSimClaim ? "retracted (what-if)" : "premise failed"}
            </span>
          )}
          {degraded && !failed && (
            <span
              title={`What-If: ${degraded.surviving} of ${degraded.total} disjunctive support paths remain intact`}
              className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
            >
              survives ({degraded.surviving}/{degraded.total} paths)
            </span>
          )}
          {renderUndercutHooks()}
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
          isReinstated
            ? "bg-emerald-50/90 dark:bg-emerald-950/40 ring-2 ring-emerald-500/60"
            : isDirectSimClaim
              ? "bg-amber-50 dark:bg-amber-950/40 ring-1 ring-amber-400 dark:ring-amber-700"
              : isCascadedSimClaim || isDefeated
                ? "bg-rose-50/70 dark:bg-rose-950/30 ring-1 ring-dashed ring-rose-400 dark:ring-rose-800/80"
                : isContested
                  ? "bg-amber-50/60 dark:bg-amber-950/30 ring-1 ring-rose-300 dark:ring-rose-800/80"
                  : degraded
                    ? "bg-amber-50/50 dark:bg-amber-950/25 ring-1 ring-dashed ring-amber-400 dark:ring-amber-700"
                    : whatIfMode
                      ? "hover:bg-amber-50/80 dark:hover:bg-amber-950/30 hover:ring-1 hover:ring-amber-300 dark:hover:ring-amber-800"
                      : "hover:bg-zinc-50 dark:hover:bg-zinc-900"
        }`}
      >
        <span
          className={`font-mono text-sm font-bold mr-2 ${
            failed
              ? "text-rose-600 dark:text-rose-400 line-through"
              : isContested
                ? "text-amber-700 dark:text-amber-300"
                : verified
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-zinc-900 dark:text-zinc-100"
          }`}
        >
          {claim.label}
        </span>
        {isReinstated && (
          <span className="inline-flex items-center mr-1.5 px-1.5 py-0.2 rounded bg-emerald-600 text-white font-mono text-[10px] font-bold uppercase">
            ↑ Reinstated
          </span>
        )}
        {!isReinstated && isContested && (
          <span className="inline-flex items-center mr-1.5 px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 font-mono text-[10px] font-bold uppercase">
            ⚔ Contested
          </span>
        )}
        {!isReinstated && isDefeated && (
          <span className="inline-flex items-center mr-1.5 px-1.5 py-0.2 rounded bg-rose-600/15 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-bold uppercase">
            Defeated
          </span>
        )}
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

      {renderRebuttalChips()}
    </div>
  );
}

export default function ProofsTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const inspectInference = useWorkspaceStore(s => s.inspectInference);
  const inspectEigeniusLayer = useWorkspaceStore(s => s.inspectEigeniusLayer);
  const inspectorTarget = useWorkspaceStore(s => s.inspectorTarget);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const whatIfMode = useWorkspaceStore(s => s.whatIfMode);
  const setWhatIfMode = useWorkspaceStore(s => s.setWhatIfMode);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);
  const toggleWhatIfAttack = useWorkspaceStore(s => s.toggleWhatIfAttack);
  const toggleWhatIfUndercut = useWorkspaceStore(s => s.toggleWhatIfUndercut);

  const activeInferenceClaimId =
    inspectorTarget?.kind === "inference" ? inspectorTarget.claimId : null;

  const [hoveredByRoot, setHoveredByRoot] = useState<Record<number, number | null>>(
    {}
  );
  const showUnlinked = useWorkspaceStore(s => s.proofsShowUnlinked);
  const setShowUnlinked = useWorkspaceStore(s => s.setProofsShowUnlinked);
  const proofView = useWorkspaceStore(s => s.proofsView);
  const setProofView = useWorkspaceStore(s => s.setProofsView);

  const sim = useMemo(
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

  const claimsById = useMemo(
    () => new Map((snapshot?.claims || []).map(c => [c.id, c])),
    [snapshot?.claims]
  );

  const evById = useMemo(
    () => new Map((snapshot?.evidence || []).map(e => [e.id, e])),
    [snapshot?.evidence]
  );

  const attacks = snapshot?.attacks || [];

  const promoByClaimId = useMemo(
    () => buildBestPromoByClaimId(snapshot?.promotions, isVerifiedVerdict),
    [snapshot?.promotions]
  );

  const disputeRoots = useMemo(
    () => computeDisputeTreeRoots(attacks, claimsById),
    [attacks, claimsById]
  );

  // Top-level derived conclusions: active claims that either have premises or an Eigenius proof,
  // and aren't solely an intermediate premise of another derivation.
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
      .filter(
        c =>
          c.premises.length > 0 ||
          Boolean(promoByClaimId.get(c.id)?.proof)
      )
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
        {/* Top bar: Clean view switcher (Dispute Trees vs Gentzen Derivations) + What-If Mode Toggle */}
        <div className="flex items-center justify-between gap-3 flex-wrap -mb-4">
          {disputeRoots.length > 0 ? (
            <div className="inline-flex items-center rounded-lg bg-zinc-100/90 dark:bg-zinc-800/80 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setProofView("all")}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  proofView === "all"
                    ? "bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setProofView("disputes")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                  proofView === "disputes"
                    ? "bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                <Swords size={11} className="text-rose-500" />
                <span>Dispute Trees</span>
                <span className="font-mono text-[10px] text-zinc-400">
                  {disputeRoots.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setProofView("derivations")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                  proofView === "derivations"
                    ? "bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-semibold shadow-sm"
                    : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                }`}
              >
                <span>Derivations</span>
                <span className="font-mono text-[10px] text-zinc-400">
                  {rootProofs.length}
                </span>
              </button>
            </div>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={() => setWhatIfMode(!whatIfMode)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors shrink-0 ${
              whatIfMode
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                : "border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-900"
            }`}
            title="Click any claim, attack edge, or 'Test undercut' to run bidirectional What-If simulation without modifying the ledger"
          >
            <FlaskConical size={12} />
            <span>{whatIfMode ? "What-If Mode: On" : "What-If Mode"}</span>
          </button>
        </div>

        {/* ASPIC+ / Dung Dispute Trees (PRO / CON / Reinstatement) */}
        {disputeRoots.length > 0 &&
          (proofView === "all" || proofView === "disputes") && (
            <div className="space-y-10">
              {disputeRoots.map((dRoot, dIdx) => (
                <section
                  key={`dispute-${dRoot.rootClaimId}`}
                  id={`proof-claim-${dRoot.rootClaimId}`}
                  className={
                    dIdx > 0
                      ? "pt-10 border-t border-zinc-200/80 dark:border-zinc-800/80"
                      : ""
                  }
                >
                  <DisputeTreeSection
                    root={dRoot}
                    attacks={attacks}
                    claimsById={claimsById}
                    evById={evById}
                    sim={sim}
                    whatIfMode={whatIfMode}
                    onInspectClaim={id => focusClaim(id, false)}
                    onInspectEvidence={(id, span) => focusEvidence(id, span)}
                    onToggleWhatIfClaim={toggleWhatIfClaim}
                    onToggleWhatIfAttack={toggleWhatIfAttack}
                    onToggleWhatIfUndercut={toggleWhatIfUndercut}
                  />
                </section>
              ))}
            </div>
          )}

        {/* Gentzen Natural-Deduction Derivations */}
        {(proofView === "all" || proofView === "derivations") &&
          rootProofs.map((root, idx) => {
          const promo = promoByClaimId.get(root.id);
          const verified = isVerifiedVerdict(promo?.verdict);
          const { rules } = extractProofParts(promo?.proof?.tree);
          const hoveredId = hoveredByRoot[root.id] ?? null;
          const hoveredClaim = hoveredId !== null ? claimsById.get(hoveredId) : undefined;
          const hoveredQuote = hoveredClaim?.meta.witness?.matchedText;

          return (
            <section
              key={root.id}
              id={`proof-claim-${root.id}`}
              className={
                idx > 0 || (proofView === "all" && disputeRoots.length > 0)
                  ? "pt-10 border-t border-zinc-200/80 dark:border-zinc-800/80"
                  : ""
              }
            >
              {/* Quiet figure label */}
              <div className="flex items-center justify-between gap-4 mb-6 text-[11px] text-zinc-400">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono uppercase tracking-wider">
                    Derivation {root.label}
                    {verified ? " · Eigenius Kernel" : " · CharmDec Ledger"}
                  </span>
                  {promo?.proof?.negativeControls &&
                    promo.proof.negativeControls.length > 0 && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/80"
                        title="Illegal leaps tested and rejected by the Eigenius typechecker"
                      >
                        {promo.proof.negativeControls.length} guardrail
                        {promo.proof.negativeControls.length === 1 ? "" : "s"} tested
                      </span>
                    )}
                </div>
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
                    isRoot
                    claimsById={claimsById}
                    evById={evById}
                    attacks={attacks}
                    promoByClaimId={promoByClaimId}
                    sim={sim}
                    whatIfMode={whatIfMode}
                    hoveredClaimId={hoveredId}
                    activeInferenceClaimId={activeInferenceClaimId}
                    onHoverClaim={id =>
                      setHoveredByRoot(prev => ({ ...prev, [root.id]: id }))
                    }
                    onInspectClaim={id => focusClaim(id, false)}
                    onInspectInference={inspectInference}
                    onInspectEvidence={(id, span) => focusEvidence(id, span)}
                    onToggleWhatIfClaim={toggleWhatIfClaim}
                    onToggleWhatIfEvidence={toggleWhatIfEvidence}
                    onToggleWhatIfAttack={toggleWhatIfAttack}
                    onToggleWhatIfUndercut={toggleWhatIfUndercut}
                    onInspectLayer={inspectEigeniusLayer}
                  />
                </div>
              </div>

              {/* Single-line quiet footnote: shows verbatim quote on hover, or formal rule formula at rest */}
              <div className="mt-5 min-h-[22px] text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                {whatIfMode ? (
                  <span className="text-amber-700 dark:text-amber-400">
                    What-If Mode: click any premise, E#, attack hook, or "Test undercut" — watch failures &amp; reinstatements live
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
                    Hover any premise for its verbatim anchor · Click any claim, bar, or attack hook to inspect
                  </span>
                )}
              </div>

              {promo?.proof?.negativeControls &&
                promo.proof.negativeControls.length > 0 && (
                  <KernelGuardrailsPanel
                    controls={promo.proof.negativeControls}
                    approvedProposition={promo.proof.proposition}
                  />
                )}
            </section>
          );
        })}

        {/* Quiet disclosure for standalone facts not part of a derivation */}
        {(proofView === "all" || proofView === "derivations") &&
          unlinkedFacts.length > 0 && (
          <div className="pt-6 border-t border-zinc-200/70 dark:border-zinc-800/70">
            <button
              type="button"
              onClick={() => setShowUnlinked(!showUnlinked)}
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
                    attacks={attacks}
                    promoByClaimId={promoByClaimId}
                    sim={sim}
                    whatIfMode={whatIfMode}
                    hoveredClaimId={null}
                    activeInferenceClaimId={activeInferenceClaimId}
                    onHoverClaim={() => {}}
                    onInspectClaim={id => focusClaim(id, false)}
                    onInspectInference={inspectInference}
                    onInspectEvidence={(id, span) => focusEvidence(id, span)}
                    onToggleWhatIfClaim={toggleWhatIfClaim}
                    onToggleWhatIfEvidence={toggleWhatIfEvidence}
                    onToggleWhatIfAttack={toggleWhatIfAttack}
                    onToggleWhatIfUndercut={toggleWhatIfUndercut}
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
