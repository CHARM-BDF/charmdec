import { useMemo } from "react";
import {
  ArrowUp,
  CheckCircle2,
  ShieldOff,
  Sparkles,
  Swords,
  X,
  Zap,
} from "lucide-react";
import { STATUS_BADGE, statusLabel } from "../../lib/epistemic-ui.ts";
import type { WhatIfSimulation } from "../../lib/whatif.ts";
import type {
  ClaimStatus,
  HydratedAttack,
  HydratedClaim,
  HydratedEvidence,
} from "../../types.ts";

export interface DisputeTreeRoot {
  rootClaimId: number;
  maxDepth: number;
  attackCount: number;
}

/**
 * Partition non-retracted attacks into maximal ASPIC+/Dung Dispute Tree roots:
 * - Primary roots: claims that are attacked, and do not themselves attack another claim
 *   (so full 2-level reinstatement chains like C1 <- C16 <- C4,C5,C6 appear in ONE tree).
 * - Cycle fallback: any remaining attacked claim in a mutual attack cycle.
 * Sorted deepest-first so multi-level reinstatement trees appear at the top.
 */
export function computeDisputeTreeRoots(
  attacks: HydratedAttack[],
  claimsById: Map<number, HydratedClaim>
): DisputeTreeRoot[] {
  const live = attacks.filter(
    a => !a.retracted && claimsById.has(a.attackerId) && claimsById.has(a.targetClaimId)
  );
  if (live.length === 0) return [];

  const incomingByTarget = new Map<number, HydratedAttack[]>();
  const attackerSet = new Set<number>();
  const targetSet = new Set<number>();

  for (const a of live) {
    targetSet.add(a.targetClaimId);
    attackerSet.add(a.attackerId);
    const list = incomingByTarget.get(a.targetClaimId) || [];
    list.push(a);
    incomingByTarget.set(a.targetClaimId, list);
  }

  const measureTree = (
    claimId: number,
    visited: Set<number>
  ): { maxDepth: number; attackCount: number; reached: Set<number> } => {
    const reached = new Set<number>([claimId]);
    const inc = incomingByTarget.get(claimId) || [];
    let maxDepth = 0;
    let attackCount = 0;
    for (const atk of inc) {
      attackCount++;
      if (visited.has(atk.attackerId)) {
        maxDepth = Math.max(maxDepth, 1);
        continue;
      }
      const nextVisited = new Set(visited);
      nextVisited.add(atk.attackerId);
      const sub = measureTree(atk.attackerId, nextVisited);
      maxDepth = Math.max(maxDepth, 1 + sub.maxDepth);
      attackCount += sub.attackCount;
      for (const id of sub.reached) reached.add(id);
    }
    return { maxDepth, attackCount, reached };
  };

  const roots: DisputeTreeRoot[] = [];
  const coveredTargets = new Set<number>();

  // 1. Maximal non-attacker targets first
  const primaryIds = Array.from(targetSet)
    .filter(id => !attackerSet.has(id))
    .sort((a, b) => a - b);

  for (const id of primaryIds) {
    const m = measureTree(id, new Set([id]));
    roots.push({
      rootClaimId: id,
      maxDepth: m.maxDepth,
      attackCount: m.attackCount,
    });
    for (const r of m.reached) coveredTargets.add(r);
  }

  // 2. Fallback for pure cycles where every target is also an attacker
  const remainingIds = Array.from(targetSet)
    .filter(id => !coveredTargets.has(id))
    .sort((a, b) => a - b);

  for (const id of remainingIds) {
    if (coveredTargets.has(id)) continue;
    const m = measureTree(id, new Set([id]));
    roots.push({
      rootClaimId: id,
      maxDepth: m.maxDepth,
      attackCount: m.attackCount,
    });
    for (const r of m.reached) coveredTargets.add(r);
  }

  return roots.sort(
    (a, b) =>
      b.maxDepth - a.maxDepth ||
      b.attackCount - a.attackCount ||
      a.rootClaimId - b.rootClaimId
  );
}

interface DisputeNodeProps {
  claimId: number;
  depth: number;
  incomingByTarget: Map<number, HydratedAttack[]>;
  claimsById: Map<number, HydratedClaim>;
  evById: Map<number, HydratedEvidence>;
  sim: WhatIfSimulation;
  whatIfMode: boolean;
  onInspectClaim: (id: number) => void;
  onInspectEvidence: (
    id: number,
    span: { startOffset: number; endOffset: number } | null
  ) => void;
  onToggleWhatIfClaim: (id: number) => void;
  onToggleWhatIfAttack: (id: number) => void;
  onToggleWhatIfUndercut: (targetClaimId: number, targetGroupIdx?: number | null) => void;
  visited?: Set<number>;
}

function statusDot(status: ClaimStatus) {
  if (status === "certified") {
    return <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />;
  }
  if (status === "inferred") {
    return <Sparkles size={12} className="text-sky-600 dark:text-sky-400 shrink-0" />;
  }
  if (status === "contested") {
    return <Swords size={12} className="text-amber-600 dark:text-amber-400 shrink-0" />;
  }
  return <ShieldOff size={12} className="text-rose-600 dark:text-rose-400 shrink-0" />;
}

function DisputeNode({
  claimId,
  depth,
  incomingByTarget,
  claimsById,
  evById,
  sim,
  whatIfMode,
  onInspectClaim,
  onInspectEvidence,
  onToggleWhatIfClaim,
  onToggleWhatIfAttack,
  onToggleWhatIfUndercut,
  visited = new Set(),
}: DisputeNodeProps) {
  const claim = claimsById.get(claimId);
  if (!claim) return null;

  const isPro = depth % 2 === 0;
  const roleLabel =
    depth === 0 ? "PRO · Thesis" : isPro ? "PRO · Defender" : "CON · Challenger";

  const effectiveStatus = sim.simulatedClaimStatus.get(claim.id) ?? claim.status;
  const isDirectSimClaim = sim.simulatedClaimIds.has(claim.id);
  const isReinstated = sim.reinstatedClaimIds.has(claim.id);
  const isDefeated =
    effectiveStatus === "defeated" ||
    effectiveStatus === "premise_failed" ||
    effectiveStatus === "retracted" ||
    effectiveStatus === "rejected";
  const isContested = effectiveStatus === "contested";
  const hasHypoUndercut = sim.simulatedUndercuts.some(
    u => u.targetClaimId === claim.id
  );

  const incoming = incomingByTarget.get(claim.id) || [];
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

  // Did this thesis reinstate because all its attackers are defeated?
  const allAttackersBlocked =
    depth === 0 &&
    incoming.length > 0 &&
    !isDefeated &&
    !isContested &&
    incoming.every(a => !(sim.simulatedAttackActive.get(a.id) ?? false));

  const nextVisited = new Set(visited);
  nextVisited.add(claim.id);

  const cardWidthClass =
    depth === 0
      ? "w-[440px] max-w-[90vw]"
      : incoming.length > 1
        ? "w-[360px]"
        : "w-[300px]";

  const roleBadgeClass = isPro
    ? "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border-emerald-300/70 dark:border-emerald-800/80"
    : "bg-rose-500/12 text-rose-800 dark:text-rose-300 border-rose-300/70 dark:border-rose-800/80";

  const cardBorderClass = isReinstated
    ? "border-emerald-500 ring-2 ring-emerald-500/45 bg-emerald-50/70 dark:bg-emerald-950/35"
    : isDirectSimClaim
      ? "border-dashed border-amber-500 ring-2 ring-amber-400/50 bg-amber-50/70 dark:bg-amber-950/35"
      : isDefeated
        ? "border-dashed border-rose-300 dark:border-rose-800/80 bg-zinc-50/90 dark:bg-zinc-900/50 opacity-85"
        : isContested
          ? "border-amber-400 dark:border-amber-700 bg-amber-50/45 dark:bg-amber-950/20"
          : isPro
            ? "border-emerald-300/90 dark:border-emerald-800/80 bg-white dark:bg-zinc-900/80"
            : "border-rose-300/80 dark:border-rose-900/80 bg-white dark:bg-zinc-900/80";

  return (
    <div className="inline-flex flex-col items-center">
      {/* Argument Card */}
      <div
        className={`${cardWidthClass} rounded-xl border p-3 shadow-sm transition-all ${cardBorderClass}`}
      >
        {/* Role + Label + Status header */}
        <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border ${roleBadgeClass}`}
            >
              {roleLabel}
            </span>
            <button
              type="button"
              onClick={() =>
                whatIfMode
                  ? onToggleWhatIfClaim(claim.id)
                  : onInspectClaim(claim.id)
              }
              title={
                whatIfMode
                  ? isDirectSimClaim
                    ? "Click to restore claim in What-If"
                    : "Click to simulate retracting this claim"
                  : `Inspect ${claim.label}`
              }
              className={`inline-flex items-center gap-1 font-mono text-xs font-bold hover:underline ${
                isDefeated
                  ? "text-rose-700 dark:text-rose-400 line-through"
                  : "text-zinc-900 dark:text-zinc-100"
              }`}
            >
              {statusDot(effectiveStatus)}
              <span>{claim.label}</span>
            </button>
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            {isReinstated && (
              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                ↑ Reinstated
              </span>
            )}
            {!isReinstated && allAttackersBlocked && (
              <span
                title="All incoming attacks are currently defeated — thesis stands reinstated"
                className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
              >
                Reinstated
              </span>
            )}
            <span
              className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded ${STATUS_BADGE[effectiveStatus]}`}
            >
              {isDirectSimClaim ? "what-if off" : statusLabel(effectiveStatus)}
            </span>
          </div>
        </div>

        {/* Claim Statement (clickable) */}
        <button
          type="button"
          onClick={() =>
            whatIfMode
              ? onToggleWhatIfClaim(claim.id)
              : onInspectClaim(claim.id)
          }
          className="w-full text-left group"
        >
          <p
            className={`text-xs leading-relaxed ${
              isDefeated
                ? "text-zinc-500 dark:text-zinc-400 line-through"
                : "text-zinc-800 dark:text-zinc-200 group-hover:text-zinc-950 dark:group-hover:text-white"
            }`}
          >
            {claim.meta.statement}
          </p>
        </button>

        {/* Quiet grounding / premise provenance line */}
        <div className="mt-2 pt-1.5 border-t border-zinc-200/70 dark:border-zinc-800/80 flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono text-zinc-400">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {ev && (
              <button
                type="button"
                onClick={() => onInspectEvidence(ev.id, span)}
                className="text-emerald-700/85 dark:text-emerald-400/85 hover:underline"
              >
                {ev.label}
              </button>
            )}
            {claim.meta.sourceIds?.[0] && (
              <span className="text-violet-600/85 dark:text-violet-400/85">
                {claim.meta.sourceIds[0]}
              </span>
            )}
            {claim.premises.length > 0 && (
              <span className="inline-flex items-center gap-1 flex-wrap">
                <span>from</span>
                {claim.premises.map((pid, idx) => (
                  <span key={pid} className="inline-flex items-center">
                    {idx > 0 && <span className="mr-0.5">,</span>}
                    <button
                      type="button"
                      onClick={() => onInspectClaim(pid)}
                      className="text-sky-700 dark:text-sky-400 hover:underline font-semibold"
                    >
                      C{pid + 1}
                    </button>
                  </span>
                ))}
              </span>
            )}
          </div>

          {whatIfMode && (
            <div className="flex items-center gap-1">
              {hasHypoUndercut ? (
                <button
                  type="button"
                  onClick={() => onToggleWhatIfUndercut(claim.id, null)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-rose-600 text-white text-[9px] font-semibold"
                >
                  <Zap size={8} />
                  <span>undercut</span>
                  <X size={8} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onToggleWhatIfUndercut(claim.id, null)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded border border-dashed border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400 text-[9px]"
                >
                  <Zap size={8} />
                  <span>Test undercut</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Attackers subtree beneath this argument */}
      {incoming.length > 0 && (
        <div className="flex flex-col items-center">
          {/* Stem pointing UP into the target card */}
          <div className="flex flex-col items-center">
            <ArrowUp
              size={14}
              className={
                incoming.some(a => sim.simulatedAttackActive.get(a.id) ?? false)
                  ? incoming.some(
                      a =>
                        a.kind === "undercuts" &&
                        (sim.simulatedAttackActive.get(a.id) ?? false)
                    )
                    ? "text-rose-500 -mb-1"
                    : "text-amber-500 -mb-1"
                  : "text-zinc-300 dark:text-zinc-700 -mb-1"
              }
            />
            <div
              className={`h-4 border-l-2 ${
                incoming.some(a => sim.simulatedAttackActive.get(a.id) ?? false)
                  ? "border-dashed border-rose-400/80 dark:border-rose-600/80"
                  : "border-dotted border-zinc-300 dark:border-zinc-700"
              }`}
            />
          </div>

          {/* Horizontal bracket across siblings when > 1 attacker */}
          <div className="flex items-start justify-center gap-6">
            {incoming.map((atk, idx) => {
              const active = sim.simulatedAttackActive.get(atk.id) ?? false;
              const isCycleRef = visited.has(atk.attackerId);
              const isSingle = incoming.length === 1;
              const isFirst = idx === 0;
              const isLast = idx === incoming.length - 1;
              const groupTag =
                atk.targetGroupIdx.tag === "present"
                  ? ` [path ${atk.targetGroupIdx.id + 1}]`
                  : "";

              return (
                <div
                  key={atk.id}
                  className="relative flex flex-col items-center pt-0"
                >
                  {/* Top horizontal connector rail for sibling branches */}
                  {!isSingle && (
                    <div className="w-full flex items-center h-0">
                      <div
                        className={`flex-1 ${
                          isFirst
                            ? ""
                            : "border-t border-zinc-300 dark:border-zinc-700"
                        }`}
                      />
                      <div
                        className={`flex-1 ${
                          isLast
                            ? ""
                            : "border-t border-zinc-300 dark:border-zinc-700"
                        }`}
                      />
                    </div>
                  )}

                  {/* Vertical drop to relation pill */}
                  <div
                    className={`h-3.5 border-l-2 ${
                      !active
                        ? "border-dotted border-zinc-300 dark:border-zinc-700"
                        : atk.kind === "undercuts"
                          ? "border-dashed border-rose-400 dark:border-rose-600"
                          : "border-dashed border-amber-400 dark:border-amber-600"
                    }`}
                  />

                  {/* Attack relation badge + concise rationale */}
                  <div className="flex flex-col items-center max-w-[280px] px-1">
                    <button
                      type="button"
                      onClick={() =>
                        whatIfMode
                          ? onToggleWhatIfAttack(atk.id)
                          : onInspectClaim(atk.attackerId)
                      }
                      title={
                        `${atk.label}: C${atk.attackerId + 1} ${atk.kind} ${claim.label}${groupTag}` +
                        (atk.meta.reasoning ? ` — ${atk.meta.reasoning}` : "") +
                        (whatIfMode
                          ? " (Click to toggle this attack in What-If)"
                          : " (Click to inspect attacker)")
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold border transition-colors ${
                        !active
                          ? "bg-zinc-100 text-zinc-400 border-zinc-300 line-through dark:bg-zinc-900 dark:text-zinc-500 dark:border-zinc-700"
                          : atk.kind === "undercuts"
                            ? "bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800"
                            : "bg-amber-50 text-amber-900 border-amber-400 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700"
                      }`}
                    >
                      {atk.kind === "undercuts" ? (
                        <Zap size={9} />
                      ) : (
                        <Swords size={9} />
                      )}
                      <span>
                        {atk.kind === "undercuts" ? "unless · undercuts" : "rebuts"}
                        {groupTag}
                        {!active ? " · blocked" : ""}
                      </span>
                    </button>
                    {atk.meta.reasoning && (
                      <p className="mt-1 text-[10px] text-center text-zinc-500 dark:text-zinc-400 leading-snug line-clamp-2">
                        {atk.meta.reasoning}
                      </p>
                    )}
                  </div>

                  {/* Vertical drop into attacker card */}
                  <div
                    className={`h-3.5 border-l-2 ${
                      !active
                        ? "border-dotted border-zinc-300 dark:border-zinc-700"
                        : atk.kind === "undercuts"
                          ? "border-dashed border-rose-400 dark:border-rose-600"
                          : "border-dashed border-amber-400 dark:border-amber-600"
                    }`}
                  />

                  {isCycleRef ? (
                    <button
                      type="button"
                      onClick={() => onInspectClaim(atk.attackerId)}
                      className="px-2.5 py-1 rounded-lg border border-dashed border-amber-400 bg-amber-50/70 dark:bg-amber-950/30 font-mono text-[11px] text-amber-800 dark:text-amber-300"
                    >
                      ↺ cycle → C{atk.attackerId + 1}
                    </button>
                  ) : (
                    <DisputeNode
                      claimId={atk.attackerId}
                      depth={depth + 1}
                      incomingByTarget={incomingByTarget}
                      claimsById={claimsById}
                      evById={evById}
                      sim={sim}
                      whatIfMode={whatIfMode}
                      onInspectClaim={onInspectClaim}
                      onInspectEvidence={onInspectEvidence}
                      onToggleWhatIfClaim={onToggleWhatIfClaim}
                      onToggleWhatIfAttack={onToggleWhatIfAttack}
                      onToggleWhatIfUndercut={onToggleWhatIfUndercut}
                      visited={nextVisited}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

interface DisputeTreeSectionProps {
  root: DisputeTreeRoot;
  attacks: HydratedAttack[];
  claimsById: Map<number, HydratedClaim>;
  evById: Map<number, HydratedEvidence>;
  sim: WhatIfSimulation;
  whatIfMode: boolean;
  onInspectClaim: (id: number) => void;
  onInspectEvidence: (
    id: number,
    span: { startOffset: number; endOffset: number } | null
  ) => void;
  onToggleWhatIfClaim: (id: number) => void;
  onToggleWhatIfAttack: (id: number) => void;
  onToggleWhatIfUndercut: (targetClaimId: number, targetGroupIdx?: number | null) => void;
}

export default function DisputeTreeSection({
  root,
  attacks,
  claimsById,
  evById,
  sim,
  whatIfMode,
  onInspectClaim,
  onInspectEvidence,
  onToggleWhatIfClaim,
  onToggleWhatIfAttack,
  onToggleWhatIfUndercut,
}: DisputeTreeSectionProps) {
  const incomingByTarget = useMemo(() => {
    const map = new Map<number, HydratedAttack[]>();
    for (const a of attacks) {
      if (a.retracted) continue;
      if (!claimsById.has(a.attackerId) || !claimsById.has(a.targetClaimId)) {
        continue;
      }
      const list = map.get(a.targetClaimId) || [];
      list.push(a);
      map.set(a.targetClaimId, list);
    }
    return map;
  }, [attacks, claimsById]);

  const rootClaim = claimsById.get(root.rootClaimId);
  if (!rootClaim) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4 text-[11px] text-zinc-400">
        <span className="font-mono uppercase tracking-wider">
          Dispute Tree · {rootClaim.label}
          {root.maxDepth >= 2 ? " · Multi-Level Reinstatement" : ""}
        </span>
        <span className="font-mono">
          {root.attackCount} attack{root.attackCount !== 1 ? "s" : ""} · depth{" "}
          {root.maxDepth}
        </span>
      </div>

      <div className="overflow-x-auto pb-2">
        <div className="w-max min-w-full flex justify-center px-2">
          <DisputeNode
            claimId={root.rootClaimId}
            depth={0}
            incomingByTarget={incomingByTarget}
            claimsById={claimsById}
            evById={evById}
            sim={sim}
            whatIfMode={whatIfMode}
            onInspectClaim={onInspectClaim}
            onInspectEvidence={onInspectEvidence}
            onToggleWhatIfClaim={onToggleWhatIfClaim}
            onToggleWhatIfAttack={onToggleWhatIfAttack}
            onToggleWhatIfUndercut={onToggleWhatIfUndercut}
          />
        </div>
      </div>
    </div>
  );
}
