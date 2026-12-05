import { useEffect } from "react";
import { ChevronRight } from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { statusLabel } from "../lib/epistemic-ui.ts";
import type { ClaimStatus, HydratedClaim } from "../types.ts";

export interface ImpactClaimEntry {
  claim: HydratedClaim;
  simulatedStatus?: ClaimStatus;
  isDirect?: boolean;
}

interface WhatIfImpactListProps {
  items: ImpactClaimEntry[];
  maxHeightClass?: string;
}

export default function WhatIfImpactList({
  items,
  maxHeightClass = "max-h-36",
}: WhatIfImpactListProps) {
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const inspectorTarget = useWorkspaceStore(s => s.inspectorTarget);
  const setImpactHighlight = useWorkspaceStore(s => s.setImpactHighlight);

  useEffect(() => {
    return () => setImpactHighlight([]);
  }, [setImpactHighlight]);

  if (items.length === 0) return null;

  return (
    <div className={`${maxHeightClass} overflow-y-auto space-y-1 pr-0.5`}>
      {items.map(({ claim, simulatedStatus, isDirect }) => {
        const isActive =
          inspectorTarget?.kind === "claim" && inspectorTarget.id === claim.id;
        const reasonLabel = simulatedStatus
          ? isDirect
            ? "retracted"
            : statusLabel(simulatedStatus)
          : null;

        return (
          <button
            key={claim.id}
            type="button"
            onMouseEnter={() => setImpactHighlight([claim.id])}
            onMouseLeave={() => setImpactHighlight([])}
            onClick={() => {
              setImpactHighlight([]);
              focusClaim(claim.id, false);
            }}
            title={`${claim.label}: ${claim.meta.statement} (click to open in inspector)`}
            className={`group w-full flex items-center gap-2 px-2 py-1 rounded-md border text-left transition-colors ${
              isActive
                ? "bg-white dark:bg-zinc-900 border-amber-400 dark:border-amber-600 shadow-sm"
                : "bg-white/75 dark:bg-zinc-900/60 border-amber-200/70 dark:border-amber-900/60 hover:bg-white dark:hover:bg-zinc-900 hover:border-rose-300 dark:hover:border-rose-700"
            }`}
          >
            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 shrink-0">
              {claim.label}
            </span>
            {reasonLabel && (
              <span
                className={`text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0 ${
                  isDirect || simulatedStatus === "retracted"
                    ? "bg-amber-200/80 text-amber-900 dark:bg-amber-900/70 dark:text-amber-200"
                    : "bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/80"
                }`}
              >
                {reasonLabel}
              </span>
            )}
            <span className="text-[11px] text-zinc-800 dark:text-zinc-200 truncate flex-1 min-w-0">
              {claim.meta.statement}
            </span>
            <ChevronRight
              size={12}
              className="text-zinc-400 group-hover:text-rose-600 dark:group-hover:text-rose-400 shrink-0 transition-colors"
            />
          </button>
        );
      })}
    </div>
  );
}
