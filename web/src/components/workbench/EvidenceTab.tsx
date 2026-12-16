import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Ban,
  Code2,
  Eye,
  EyeOff,
  FlaskConical,
  Hash,
} from "lucide-react";
import { previewRetractEvidenceImpact } from "../../../../core/src/ops.ts";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import {
  EVIDENCE_STATUS_BADGE,
  STATUS_BADGE,
  TOOL_CLASS_BADGE,
} from "../../lib/epistemic-ui.ts";
import AnnotationBar from "./AnnotationBar.tsx";
import WhatIfImpactList from "../WhatIfImpactList.tsx";
import { simulateRetractions } from "../../lib/whatif.ts";

export default function EvidenceTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const selectedEvidenceId = useWorkspaceStore(s => s.selectedEvidenceId);
  const highlightSpan = useWorkspaceStore(s => s.highlightSpan);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const retractEvidence = useWorkspaceStore(s => s.retractEvidence);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const toggleWhatIfEvidence = useWorkspaceStore(s => s.toggleWhatIfEvidence);

  const showNonValid = useWorkspaceStore(s => s.evidenceShowNonValid);
  const setShowNonValid = useWorkspaceStore(s => s.setEvidenceShowNonValid);
  const [confirmRetract, setConfirmRetract] = useState(false);

  const markRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setConfirmRetract(false);
    if (markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [selectedEvidenceId, highlightSpan?.startOffset, highlightSpan?.endOffset]);

  const validCount = useMemo(
    () => (snapshot?.evidence || []).filter(e => e.status === "valid").length,
    [snapshot?.evidence]
  );
  const nonValidCount = (snapshot?.evidence.length ?? 0) - validCount;

  if (!snapshot) return null;

  if (snapshot.evidence.length === 0) {
    return (
      <div className="p-8 text-center text-xs text-zinc-400">
        No evidence recorded yet. MCP tool outputs and{" "}
        <span className="font-mono">ctx.derive</span> results appear here with
        exact span highlighting.
      </div>
    );
  }

  const shouldFilter = !showNonValid && validCount > 0;
  const visibleEvidence = shouldFilter
    ? snapshot.evidence.filter(
        e => e.status === "valid" || e.id === selectedEvidenceId
      )
    : snapshot.evidence;

  const activeEv =
    visibleEvidence.find(e => e.id === selectedEvidenceId) ||
    visibleEvidence[visibleEvidence.length - 1] ||
    snapshot.evidence[snapshot.evidence.length - 1];

  const linkedClaims = snapshot.claims.filter(
    c =>
      c.status !== "superseded" &&
      c.evidenceId.tag === "present" &&
      c.evidenceId.id === activeEv.id
  );

  const text = activeEv.meta.prettyText || activeEv.meta.contentText || "(empty)";
  const hasValidSpan =
    highlightSpan !== null &&
    highlightSpan.startOffset >= 0 &&
    highlightSpan.endOffset <= text.length &&
    highlightSpan.endOffset > highlightSpan.startOffset;

  const impactIds = previewRetractEvidenceImpact(snapshot.ledger, activeEv.id);
  const evSim =
    activeEv.status === "valid" && impactIds.length > 0
      ? simulateRetractions(snapshot.ledger, snapshot.promotions, [activeEv.id], [])
      : null;
  const claimsById = new Map(snapshot.claims.map(c => [c.id, c]));
  const impactClaims = impactIds.flatMap(id => {
    const c = claimsById.get(id);
    return c ? [c] : [];
  });
  const evAnnotations = (snapshot.annotations || []).filter(
    a => a.targetType === "evidence" && a.targetId === String(activeEv.id)
  );

  return (
    <div className="flex flex-col h-full">
      {/* Horizontal evidence selector strip */}
      <div className="px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-1.5 overflow-x-auto bg-zinc-50/70 dark:bg-zinc-900/40">
        {nonValidCount > 0 && validCount > 0 && (
          <button
            type="button"
            onClick={() => setShowNonValid(!showNonValid)}
            title="Show or hide error, empty, and retracted evidence records"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium flex-shrink-0 border transition-colors ${
              showNonValid
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
            }`}
          >
            {showNonValid ? <Eye size={11} /> : <EyeOff size={11} />}
            <span>
              {showNonValid ? "Showing" : "Hidden"} errors/empty ({nonValidCount})
            </span>
          </button>
        )}

        {visibleEvidence.map(ev => {
          const isSelected = ev.id === activeEv.id;
          const isError = ev.status === "error";
          const isEmpty = ev.status === "empty";
          const isRetracted = ev.status === "retracted";
          const cited = snapshot.claims.some(
            c =>
              c.status !== "superseded" &&
              c.evidenceId.tag === "present" &&
              c.evidenceId.id === ev.id
          );

          const pillStyle = isError
            ? isSelected
              ? "border-rose-500 bg-rose-100 text-rose-900 dark:bg-rose-950/80 dark:text-rose-200 font-semibold"
              : "border-rose-300 dark:border-rose-800/80 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:border-rose-400"
            : isRetracted
              ? isSelected
                ? "border-rose-400 border-dashed bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 font-semibold"
                : "border-rose-300/70 border-dashed bg-zinc-50 dark:bg-zinc-900 text-zinc-400 hover:border-rose-400"
              : isEmpty
                ? isSelected
                  ? "border-zinc-400 border-dashed bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 font-semibold"
                  : "border-zinc-300 dark:border-zinc-700 border-dashed bg-zinc-50/60 dark:bg-zinc-900/50 text-zinc-400 hover:border-zinc-400"
                : isSelected
                  ? "border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200 font-semibold"
                  : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400";

          return (
            <button
              key={ev.id}
              type="button"
              onClick={() => focusEvidence(ev.id, null)}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] flex-shrink-0 border transition-colors ${pillStyle}`}
            >
              {isError && (
                <AlertCircle
                  size={11}
                  className="text-rose-500 dark:text-rose-400 shrink-0"
                />
              )}
              <span
                className={`font-mono ${isError || isRetracted ? "line-through" : ""}`}
              >
                {ev.label}
              </span>
              {isError ? (
                <span className="text-[9px] px-1 rounded uppercase font-semibold bg-rose-500/20 text-rose-700 dark:text-rose-300">
                  err
                </span>
              ) : isEmpty ? (
                <span className="text-[9px] px-1 rounded uppercase font-semibold bg-zinc-200/80 dark:bg-zinc-800 text-zinc-500">
                  empty
                </span>
              ) : isRetracted ? (
                <span className="text-[9px] px-1 rounded uppercase font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400">
                  ret
                </span>
              ) : (
                <span
                  className={`text-[9px] px-1 rounded uppercase ${TOOL_CLASS_BADGE[ev.toolClass]}`}
                >
                  {ev.toolClass.slice(0, 3)}
                </span>
              )}
              {!cited && ev.status === "valid" && (
                <span
                  title="Uncited evidence"
                  className="w-1.5 h-1.5 rounded-full bg-amber-400"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Selected Evidence Detail */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-sm font-bold">{activeEv.label}</span>
              <span className="font-mono text-xs text-zinc-600 dark:text-zinc-300">
                {activeEv.meta.toolName}
              </span>
              <span
                className={`text-[9px] px-1.5 py-0.5 rounded uppercase font-semibold ${TOOL_CLASS_BADGE[activeEv.toolClass]}`}
              >
                {activeEv.toolClass}
              </span>
              <span
                className={`text-[9px] px-1.5 py-0.5 rounded uppercase font-semibold ${EVIDENCE_STATUS_BADGE[activeEv.status]}`}
              >
                {activeEv.status}
              </span>
              {activeEv.meta.runtime && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 font-mono">
                  {activeEv.meta.runtime}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[10px] text-zinc-400 font-mono flex-wrap">
              <span className="inline-flex items-center gap-1">
                <Hash size={10} />
                {activeEv.meta.contentHash.slice(0, 12)}
              </span>
              {activeEv.derivedFrom.length > 0 && (
                <span>
                  derivedFrom:{" "}
                  {activeEv.derivedFrom.map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => focusEvidence(d, null)}
                      className="mr-1 text-teal-600 dark:text-teal-400 hover:underline"
                    >
                      E{d + 1}
                    </button>
                  ))}
                </span>
              )}
            </div>
          </div>

          {activeEv.status === "valid" && (
            <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => toggleWhatIfEvidence(activeEv.id)}
                title="Safely simulate retracting this evidence without modifying the ledger"
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${
                  whatIfEvidenceIds.includes(activeEv.id)
                    ? "bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-900/60 dark:text-amber-200 dark:border-amber-700"
                    : "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 hover:bg-amber-100"
                }`}
              >
                <FlaskConical size={11} />
                {whatIfEvidenceIds.includes(activeEv.id)
                  ? "Stop simulating"
                  : impactIds.length > 0
                    ? `What-if (breaks ${impactIds.length})`
                    : "What-if retract"}
              </button>
              {confirmRetract ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRetract(false);
                      void retractEvidence(activeEv.id);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-rose-600 text-white hover:bg-rose-700"
                  >
                    <Ban size={11} />
                    Confirm retract
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRetract(false)}
                    className="px-1.5 py-1 rounded-md text-[10px] text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRetract(true)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800 hover:bg-rose-100"
                >
                  <Ban size={11} />
                  Retract
                </button>
              )}
            </div>
          )}
        </div>

        {/* Clear visual callout for error / empty / retracted evidence */}
        {activeEv.status === "error" && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/80 dark:bg-rose-950/40 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
            <AlertCircle size={14} className="shrink-0" />
            <span>
              <strong>Tool call failed</strong> — recorded in the ledger for
              auditability, excluded from grounding claims or derivations.
            </span>
          </div>
        )}

        {/* Linked claims */}
        {linkedClaims.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
            <span className="text-zinc-400">Grounds claims:</span>
            {linkedClaims.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={() => focusClaim(c.id, true)}
                className={`px-1.5 py-0.5 rounded font-mono font-semibold ${STATUS_BADGE[c.status]}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}

        {/* Retraction blast-radius preview (only when simulating or confirming retract) */}
        {activeEv.status === "valid" &&
          (whatIfEvidenceIds.includes(activeEv.id) || confirmRetract) &&
          impactClaims.length > 0 && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/35 p-2.5 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                {whatIfEvidenceIds.includes(activeEv.id)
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
                maxHeightClass="max-h-32"
              />
            </div>
          )}

        {/* Derivation source code (for ctx.derive / ctx.derivePython) */}
        {activeEv.meta.codeText && (
          <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/20 p-2.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-300 mb-1">
              <Code2 size={11} />
              Derivation Code ({activeEv.meta.runtime})
            </div>
            <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap text-zinc-800 dark:text-zinc-200">
              {activeEv.meta.codeText}
            </pre>
          </div>
        )}

        {/* Attached image artifacts (e.g. from derivePython matplotlib) */}
        {activeEv.meta.artifacts && activeEv.meta.artifacts.length > 0 && (
          <div className="space-y-2">
            {activeEv.meta.artifacts.map(art =>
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

        {/* Two-way reviewer annotations on this evidence */}
        <div className="rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-2.5">
          <AnnotationBar
            targetType="evidence"
            targetId={String(activeEv.id)}
            annotations={evAnnotations}
            placeholder={`Add a note or dispute about ${activeEv.label} for the agent...`}
          />
        </div>

        {/* Raw / Pretty payload with exact anchor highlight */}
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 overflow-hidden">
          <div className="px-2.5 py-1.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-[10px] text-zinc-500">
            <span className="font-semibold uppercase tracking-wider">
              {activeEv.meta.isJson ? "JSON Payload" : "Raw Output"}
            </span>
            {hasValidSpan && (
              <span className="text-emerald-600 dark:text-emerald-400 font-mono">
                highlighted [{highlightSpan!.startOffset}..{highlightSpan!.endOffset}]
              </span>
            )}
          </div>
          <pre className="p-3 text-[11px] font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap break-words max-h-[420px] overflow-y-auto text-zinc-800 dark:text-zinc-200">
            {hasValidSpan ? (
              <>
                {text.slice(0, highlightSpan!.startOffset)}
                <mark
                  ref={markRef}
                  className="bg-emerald-300/80 dark:bg-emerald-600/60 text-zinc-950 dark:text-white rounded px-0.5 py-0.5 ring-2 ring-emerald-500"
                >
                  {text.slice(highlightSpan!.startOffset, highlightSpan!.endOffset)}
                </mark>
                {text.slice(highlightSpan!.endOffset)}
              </>
            ) : (
              text
            )}
          </pre>
        </div>
      </div>
    </div>
  );
}
