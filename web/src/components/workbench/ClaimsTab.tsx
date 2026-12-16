import {
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  XCircle,
  ShieldAlert,
  ShieldOff,
  Swords,
  History,
  ExternalLink,
  Zap,
  Ban,
} from "lucide-react";
import { previewRetractClaimImpact } from "../../../../core/src/ops.ts";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import {
  KIND_BADGE,
  STATUS_BADGE,
  STATUS_BORDER,
  statusLabel,
} from "../../lib/epistemic-ui.ts";
import { formatVerdictLabel, verdictBadgeStyle } from "../../lib/eigenius-ui.ts";
import AnnotationBar from "./AnnotationBar.tsx";
import type { ClaimKind, ClaimStatus, HydratedClaim } from "../../types.ts";

function ClaimStatusIcon({ status }: { status: ClaimStatus }) {
  switch (status) {
    case "certified":
      return <CheckCircle2 size={13} className="text-emerald-500 flex-shrink-0" />;
    case "inferred":
      return <Sparkles size={13} className="text-sky-500 flex-shrink-0" />;
    case "contested":
      return <Swords size={13} className="text-amber-600 dark:text-amber-400 flex-shrink-0" />;
    case "defeated":
      return <ShieldOff size={13} className="text-rose-600 flex-shrink-0" />;
    case "unverified":
      return <AlertTriangle size={13} className="text-amber-500 flex-shrink-0" />;
    case "premise_failed":
      return <XCircle size={13} className="text-rose-500 flex-shrink-0" />;
    case "rejected":
      return <ShieldAlert size={13} className="text-red-500 flex-shrink-0" />;
    case "superseded":
      return <History size={13} className="text-zinc-400 flex-shrink-0" />;
    case "retracted":
      return <Ban size={13} className="text-zinc-500 flex-shrink-0" />;
  }
}

export default function ClaimsTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const selectedClaimId = useWorkspaceStore(s => s.selectedClaimId);
  const impactHighlightClaimIds = useWorkspaceStore(s => s.impactHighlightClaimIds);
  const showSuperseded = useWorkspaceStore(s => s.showSuperseded);
  const setShowSuperseded = useWorkspaceStore(s => s.setShowSuperseded);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const inspectEigeniusLayer = useWorkspaceStore(s => s.inspectEigeniusLayer);
  const setImpactHighlight = useWorkspaceStore(s => s.setImpactHighlight);
  const retractClaim = useWorkspaceStore(s => s.retractClaim);
  const setRepairMode = useWorkspaceStore(s => s.setRepairMode);

  const kindFilter = useWorkspaceStore(s => s.claimsKindFilter);
  const setKindFilter = useWorkspaceStore(s => s.setClaimsKindFilter);
  const statusFilter = useWorkspaceStore(s => s.claimsStatusFilter);
  const setStatusFilter = useWorkspaceStore(s => s.setClaimsStatusFilter);

  if (!snapshot) return null;

  const claimsById = new Map<number, HydratedClaim>();
  for (const c of snapshot.claims) claimsById.set(c.id, c);

  const filtered = snapshot.claims.filter(c => {
    if (!showSuperseded && c.status === "superseded") return false;
    if (kindFilter !== "all" && c.effectiveKind !== kindFilter) return false;
    if (statusFilter !== "all" && c.status !== statusFilter) return false;
    return true;
  });

  const impactSet = new Set(impactHighlightClaimIds);

  return (
    <div className="flex flex-col h-full">
      {/* Filter bar */}
      <div className="px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 flex-wrap bg-zinc-50/70 dark:bg-zinc-900/40 text-[11px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <select
            value={kindFilter}
            onChange={e => setKindFilter(e.target.value as ClaimKind | "all")}
            className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-0.5 text-[11px]"
          >
            <option value="all">All kinds</option>
            <option value="observed">observed</option>
            <option value="declared">declared</option>
            <option value="derived">derived</option>
            <option value="marked">marked</option>
          </select>
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as ClaimStatus | "all")}
            className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-1.5 py-0.5 text-[11px]"
          >
            <option value="all">All statuses</option>
            <option value="certified">certified</option>
            <option value="inferred">inferred</option>
            <option value="contested">contested</option>
            <option value="defeated">defeated</option>
            <option value="unverified">unverified</option>
            <option value="premise_failed">premise-failed</option>
            <option value="rejected">rejected</option>
            <option value="retracted">retracted</option>
            <option value="superseded">superseded</option>
          </select>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-700 p-0.5 bg-white dark:bg-zinc-950 text-[10px]">
            <button
              type="button"
              onClick={() => setRepairMode("assisted")}
              className={`px-1.5 py-0.5 rounded ${
                snapshot.workspace.repairMode === "assisted"
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold"
                  : "text-zinc-500"
              }`}
            >
              Assisted
            </button>
            <button
              type="button"
              onClick={() => setRepairMode("strict")}
              className={`px-1.5 py-0.5 rounded ${
                snapshot.workspace.repairMode === "strict"
                  ? "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 font-semibold"
                  : "text-zinc-500"
              }`}
            >
              Strict Audit
            </button>
          </div>
          <label className="flex items-center gap-1.5 text-zinc-500 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showSuperseded}
              onChange={e => setShowSuperseded(e.target.checked)}
              className="rounded border-zinc-300"
            />
            Audit trail ({snapshot.summary.superseded} superseded)
          </label>
        </div>
      </div>

      {/* Claims list */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {filtered.length === 0 ? (
          <div className="text-center py-10 text-xs text-zinc-400">
            No claims recorded yet. Claims submitted via{" "}
            <span className="font-mono">submit_claims</span> or{" "}
            <span className="font-mono">ctx.claim</span> appear here with verified
            statuses.
          </div>
        ) : (
          filtered.map(claim => {
            const isSelected = selectedClaimId === claim.id;
            const isImpacted = impactSet.has(claim.id);
            const evId =
              claim.evidenceId.tag === "present" ? claim.evidenceId.id : null;
            const ev =
              evId !== null
                ? snapshot.evidence.find(e => e.id === evId)
                : undefined;
            const claimAnnotations = (snapshot.annotations || []).filter(
              a => a.targetType === "claim" && a.targetId === String(claim.id)
            );
            const claimPromo = (snapshot.promotions || []).find(
              p => p.targetType === "claim" && p.targetId === String(claim.id)
            );

            return (
              <div
                key={claim.id}
                onClick={() => focusClaim(claim.id, false)}
                className={`rounded-lg border-l-4 border border-zinc-200 dark:border-zinc-800 p-2.5 cursor-pointer transition-all ${
                  STATUS_BORDER[claim.status]
                } ${
                  isSelected
                    ? "ring-2 ring-emerald-500/40 bg-emerald-50/30 dark:bg-emerald-950/20"
                    : isImpacted
                      ? "ring-2 ring-rose-500/50 bg-rose-50/40 dark:bg-rose-950/25"
                      : "bg-white dark:bg-zinc-900/60 hover:bg-zinc-50 dark:hover:bg-zinc-900"
                }`}
              >
                {/* Top row: label + kind + status + actions */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <ClaimStatusIcon status={claim.status} />
                    <span className="font-mono text-xs font-bold">
                      {claim.label}
                    </span>
                    <span
                      className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded ${KIND_BADGE[claim.effectiveKind]}`}
                    >
                      {claim.effectiveKind}
                    </span>
                    <span
                      className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded ${STATUS_BADGE[claim.status]}`}
                    >
                      {statusLabel(claim.status)}
                    </span>
                    {claimPromo && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          inspectEigeniusLayer(claimPromo.layerId);
                        }}
                        title={`Inspect Eigenius layer (${claimPromo.branch} @ ${claimPromo.layerId.slice(0, 12)})`}
                        className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border hover:brightness-95 ${verdictBadgeStyle(claimPromo.verdict)}`}
                      >
                        Eigenius · {formatVerdictLabel(claimPromo.verdict)}
                      </button>
                    )}
                    {claim.claimedKind !== claim.effectiveKind && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        reclassified from {claim.claimedKind}
                      </span>
                    )}
                    {claim.supersedes.tag === "present" && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setShowSuperseded(true);
                          focusClaim(claim.supersedes.tag === "present" ? claim.supersedes.id : 0);
                        }}
                        className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:underline"
                      >
                        revises C{claim.supersedes.id + 1}
                      </button>
                    )}
                    {isImpacted && (
                      <span className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                        would fail
                      </span>
                    )}
                  </div>

                  {claim.status !== "retracted" && claim.status !== "superseded" && (
                    <div
                      className="flex items-center gap-1 flex-shrink-0"
                      onClick={e => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onMouseEnter={() =>
                          setImpactHighlight(
                            previewRetractClaimImpact(snapshot.ledger, claim.id)
                          )
                        }
                        onMouseLeave={() => setImpactHighlight([])}
                        onClick={() =>
                          setImpactHighlight(
                            previewRetractClaimImpact(snapshot.ledger, claim.id)
                          )
                        }
                        title="Preview which downstream claims break if this claim is retracted (computed by verified core)"
                        className="p-1 rounded text-zinc-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/50"
                      >
                        <Zap size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => retractClaim(claim.id)}
                        title="Retract claim (cascades Rule 5 across ledger)"
                        className="p-1 rounded text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                      >
                        <Ban size={12} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Statement */}
                <div className="mt-1.5 text-xs text-zinc-800 dark:text-zinc-200 leading-snug">
                  {claim.meta.statement}
                </div>

                {/* Metadata footer */}
                <div className="mt-2 space-y-1 text-[11px]">
                  {ev && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          focusClaim(claim.id, true);
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-semibold hover:bg-emerald-500/20"
                      >
                        {ev.label} · {ev.meta.toolName.split("__").pop()}
                        <ExternalLink size={9} />
                      </button>
                      {claim.meta.anchor?.type === "jsonpath" && (
                        <span className="font-mono text-[10px] text-zinc-500">
                          {claim.meta.anchor.path}
                        </span>
                      )}
                    </div>
                  )}

                  {claim.meta.witness?.matchedText && (
                    <div className="text-[10px] italic text-zinc-500 dark:text-zinc-400 bg-zinc-100/80 dark:bg-zinc-800/60 px-2 py-1 rounded line-clamp-2 font-mono">
                      "{claim.meta.witness.matchedText}"
                    </div>
                  )}

                  {claim.meta.witness && !claim.meta.witness.verified && (
                    <div className="text-[10px] text-amber-600 dark:text-amber-400">
                      Anchor failed: {claim.meta.witness.reason}
                    </div>
                  )}

                  {claim.premises.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap text-[10px] text-zinc-500">
                      <span>{claim.premiseGroups.length > 1 ? "paths:" : "premises:"}</span>
                      {claim.premiseGroups.length > 1
                        ? claim.premiseGroups.map((grp, gIdx) => (
                            <span
                              key={`cg-${gIdx}`}
                              className="inline-flex items-center gap-1"
                            >
                              {gIdx > 0 && (
                                <span className="font-mono font-bold text-violet-600 dark:text-violet-400 px-0.5">
                                  ∨
                                </span>
                              )}
                              <span className="inline-flex items-center gap-0.5">
                                {grp.length > 1 && (
                                  <span className="text-zinc-400">(</span>
                                )}
                                {grp.map((pId, pIdx) => {
                                  const p = claimsById.get(pId);
                                  return (
                                    <span
                                      key={`cg-${gIdx}-${pId}`}
                                      className="inline-flex items-center gap-0.5"
                                    >
                                      {pIdx > 0 && (
                                        <span className="text-zinc-400">∧</span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={e => {
                                          e.stopPropagation();
                                          focusClaim(pId, false);
                                        }}
                                        className={`font-mono px-1.5 py-0.2 rounded font-semibold ${
                                          p
                                            ? STATUS_BADGE[p.status]
                                            : "bg-red-100 text-red-700"
                                        }`}
                                      >
                                        {p ? p.label : `C${pId + 1}?`}
                                      </button>
                                    </span>
                                  );
                                })}
                                {grp.length > 1 && (
                                  <span className="text-zinc-400">)</span>
                                )}
                              </span>
                            </span>
                          ))
                        : claim.premises.map(pId => {
                            const p = claimsById.get(pId);
                            return (
                              <button
                                key={pId}
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  focusClaim(pId, false);
                                }}
                                className={`font-mono px-1.5 py-0.2 rounded font-semibold ${
                                  p ? STATUS_BADGE[p.status] : "bg-red-100 text-red-700"
                                }`}
                              >
                                {p ? p.label : `C${pId + 1}?`}
                              </button>
                            );
                          })}
                    </div>
                  )}

                  {claim.meta.reasoning && (
                    <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                      {claim.meta.reasoning}
                    </div>
                  )}

                  {claim.meta.sourceIds && claim.meta.sourceIds.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {claim.meta.sourceIds.map(sid => (
                        <span
                          key={sid}
                          className="font-mono text-[10px] text-violet-600 dark:text-violet-400"
                        >
                          {sid}
                        </span>
                      ))}
                    </div>
                  )}

                  {(isSelected || claimAnnotations.length > 0) && (
                    <AnnotationBar
                      targetType="claim"
                      targetId={String(claim.id)}
                      annotations={claimAnnotations}
                      compact
                      placeholder={`Note or dispute ${claim.label} for the agent...`}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
