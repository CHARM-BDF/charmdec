import { useMemo } from "react";
import { ArrowDown, Database, GitBranch } from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import {
  EVIDENCE_STATUS_BADGE,
  KIND_BADGE,
  STATUS_BADGE,
  STATUS_BORDER,
  TOOL_CLASS_BADGE,
  statusLabel,
} from "../../lib/epistemic-ui.ts";
import type { HydratedClaim } from "../../types.ts";

/**
 * Interactive Cross-Turn Evidence & Premise DAG view.
 * Renders Evidence derivation layers (derivedFrom) feeding into
 * topological Claim layers (Grounds -> Layer 1 -> Layer 2 -> ...).
 */
export default function DagTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const selectedClaimId = useWorkspaceStore(s => s.selectedClaimId);
  const selectedEvidenceId = useWorkspaceStore(s => s.selectedEvidenceId);
  const showSuperseded = useWorkspaceStore(s => s.showSuperseded);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);

  const { claimLayers, relatedClaimIds, relatedEvIds } = useMemo(() => {
    if (!snapshot) {
      return {
        claimLayers: [] as Array<{ depth: number; claims: HydratedClaim[] }>,
        relatedClaimIds: new Set<number>(),
        relatedEvIds: new Set<number>(),
      };
    }

    const visibleClaims = snapshot.claims.filter(
      c => showSuperseded || c.status !== "superseded"
    );
    const byId = new Map<number, HydratedClaim>();
    for (const c of snapshot.claims) byId.set(c.id, c);

    const memo = new Map<number, number>();
    const getDepth = (id: number, stack = new Set<number>()): number => {
      if (memo.has(id)) return memo.get(id)!;
      if (stack.has(id)) return 0;
      stack.add(id);
      const c = byId.get(id);
      let maxP = -1;
      for (const p of c?.premises || []) {
        if (byId.has(p)) {
          maxP = Math.max(maxP, getDepth(p, stack));
        }
      }
      stack.delete(id);
      const d = maxP + 1;
      memo.set(id, d);
      return d;
    };

    const buckets = new Map<number, HydratedClaim[]>();
    for (const c of visibleClaims) {
      const d = getDepth(c.id);
      const list = buckets.get(d) || [];
      list.push(c);
      buckets.set(d, list);
    }
    const sorted = [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([depth, claims]) => ({ depth, claims }));

    // Highlight upstream + downstream neighborhood of currently selected claim or evidence
    const relClaims = new Set<number>();
    const relEvs = new Set<number>();
    if (selectedClaimId !== null) {
      relClaims.add(selectedClaimId);
      const sel = byId.get(selectedClaimId);
      if (sel) {
        for (const p of sel.premises) relClaims.add(p);
        if (sel.evidenceId.tag === "present") {
          const evId = sel.evidenceId.id;
          relEvs.add(evId);
          const ev = snapshot.evidence.find(e => e.id === evId);
          for (const d of ev?.derivedFrom || []) relEvs.add(d);
        }
      }
      for (const c of snapshot.claims) {
        if (c.premises.includes(selectedClaimId)) relClaims.add(c.id);
      }
    } else if (selectedEvidenceId !== null) {
      relEvs.add(selectedEvidenceId);
      for (const e of snapshot.evidence) {
        if (e.derivedFrom.includes(selectedEvidenceId)) relEvs.add(e.id);
      }
      for (const c of snapshot.claims) {
        if (c.evidenceId.tag === "present" && c.evidenceId.id === selectedEvidenceId) {
          relClaims.add(c.id);
        }
      }
    }

    return { claimLayers: sorted, relatedClaimIds: relClaims, relatedEvIds: relEvs };
  }, [snapshot, selectedClaimId, selectedEvidenceId, showSuperseded]);

  if (!snapshot) return null;

  const hasAnything = snapshot.evidence.length > 0 || snapshot.claims.length > 0;
  if (!hasAnything) {
    return (
      <div className="p-8 text-center text-xs text-zinc-400">
        Run a tool call or script to populate the Evidence & Premise DAG.
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-3.5 space-y-4">
      {/* Evidence Layer */}
      <div>
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
          <Database size={11} />
          Evidence Store ({snapshot.evidence.length})
        </div>
        <div className="flex flex-wrap gap-2">
          {snapshot.evidence.map(ev => {
            const highlighted = relatedEvIds.has(ev.id);
            const selected = selectedEvidenceId === ev.id;
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => focusEvidence(ev.id)}
                className={`text-left rounded-lg border px-2.5 py-1.5 text-[11px] max-w-[230px] transition-all ${
                  selected
                    ? "border-emerald-500 ring-2 ring-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/30"
                    : highlighted
                      ? "border-teal-400 bg-teal-50/40 dark:bg-teal-950/20"
                      : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-zinc-400"
                }`}
              >
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono font-bold">{ev.label}</span>
                  <span
                    className={`text-[9px] uppercase px-1 rounded font-medium ${TOOL_CLASS_BADGE[ev.toolClass]}`}
                  >
                    {ev.toolClass}
                  </span>
                  <span
                    className={`text-[9px] uppercase px-1 rounded font-medium ${EVIDENCE_STATUS_BADGE[ev.status]}`}
                  >
                    {ev.status}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] font-mono text-zinc-500 truncate">
                  {ev.meta.toolName.split("__").pop()}
                </div>
                {ev.derivedFrom.length > 0 && (
                  <div className="mt-0.5 text-[9px] font-mono text-teal-600 dark:text-teal-400">
                    ← {ev.derivedFrom.map(d => `E${d + 1}`).join(", ")}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {claimLayers.length > 0 && (
        <div className="flex items-center justify-center text-zinc-300 dark:text-zinc-700">
          <ArrowDown size={14} />
        </div>
      )}

      {/* Claim Topological Layers */}
      <div className="space-y-3">
        {claimLayers.map(({ depth, claims }) => (
          <div key={depth}>
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
              <GitBranch size={11} />
              {depth === 0 ? "Grounded Claims (Layer 0)" : `Inference Layer ${depth}`}
            </div>
            <div className="flex flex-wrap gap-2">
              {claims.map(c => {
                const selected = selectedClaimId === c.id;
                const highlighted = relatedClaimIds.has(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => focusClaim(c.id, false)}
                    className={`text-left rounded-lg border-l-4 border px-2.5 py-1.5 text-[11px] max-w-[260px] transition-all ${
                      STATUS_BORDER[c.status]
                    } ${
                      selected
                        ? "ring-2 ring-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/30"
                        : highlighted
                          ? "ring-1 ring-sky-400 bg-sky-50/30 dark:bg-sky-950/20"
                          : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:bg-zinc-50 dark:hover:bg-zinc-900"
                    }`}
                  >
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="font-mono font-bold">{c.label}</span>
                      <span
                        className={`text-[8px] uppercase px-1 rounded font-semibold ${KIND_BADGE[c.effectiveKind]}`}
                      >
                        {c.effectiveKind}
                      </span>
                      <span
                        className={`text-[8px] uppercase px-1 rounded font-semibold ${STATUS_BADGE[c.status]}`}
                      >
                        {statusLabel(c.status)}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-700 dark:text-zinc-300 line-clamp-2">
                      {c.meta.statement}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[9px] font-mono text-zinc-400 flex-wrap">
                      {c.evidenceId.tag === "present" && (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          ev: E{c.evidenceId.id + 1}
                        </span>
                      )}
                      {c.premises.length > 0 && (
                        <span>
                          ← {c.premises.map(p => `C${p + 1}`).join(", ")}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
