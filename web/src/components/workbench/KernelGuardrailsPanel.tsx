import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Loader2,
  Pin,
  Settings,
  ShieldBan,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { apiGet, apiPost } from "../../lib/api.ts";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import type {
  EigeniusNegativeControl,
  EigeniusRuleProbeResult,
  EigeniusRuleProbeSchema,
} from "../../types.ts";

interface Props {
  controls: EigeniusNegativeControl[];
  approvedProposition?: string;
  workspaceId?: string;
  promotionId?: string;
  compact?: boolean;
}

/**
 * Extracts a clean `(supplied, expected)` pair from Eigenius's standard
 * `unification mismatch: <supplied> ≠ <expected>` diagnostic when explicit
 * human-readable fields aren't provided.
 */
function parseMismatchPair(
  nc: EigeniusNegativeControl
): { expected: string; supplied: string } | null {
  if (nc.expected && nc.supplied) {
    return { expected: nc.expected, supplied: nc.supplied };
  }
  const idx = nc.kernelError.indexOf("≠");
  if (idx === -1) return null;
  const leftRaw = nc.kernelError.slice(0, idx).trim();
  const rightRaw = nc.kernelError.slice(idx + 1).trim();
  // Strip leading `...: unification mismatch:` prefix from left side
  const colonIdx = leftRaw.lastIndexOf(":");
  const supplied = (colonIdx !== -1 ? leftRaw.slice(colonIdx + 1) : leftRaw).trim();
  const expected = rightRaw;
  if (!supplied || !expected) return null;
  return { expected, supplied };
}

/**
 * Turns a formal `Predicate(Arg1, Arg2)` into a friendlier headline while
 * preserving exact identifiers underneath.
 */
function formatApprovedHeadline(prop: string): {
  title: string;
  args: string[];
} {
  const m = prop.match(/^([A-Za-z0-9_]+)\((.*)\)$/);
  if (!m) return { title: prop, args: [] };
  const pred = m[1].replace(/([a-z])([A-Z])/g, "$1 $2");
  const args = m[2]
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  return { title: pred, args };
}

function NegativeControlCard({
  nc,
  compact,
}: {
  nc: EigeniusNegativeControl;
  compact: boolean;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const mismatch = parseMismatchPair(nc);

  return (
    <div className="min-w-0 rounded-lg border border-rose-200/80 dark:border-rose-900/60 bg-white dark:bg-zinc-950/80 p-3 flex flex-col justify-between gap-2.5">
      <div className="min-w-0 space-y-2">
        {/* Status header */}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
            <ShieldBan size={10} />
            <span>Blocked by Kernel</span>
          </span>
          <span className="text-[10px] font-mono text-zinc-400">
            {nc.kernelRule || "Rejected"}
          </span>
        </div>

        {/* Plain-English title */}
        <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
          {nc.label}
        </div>

        {/* What illegal leap was attempted */}
        {nc.violation && (
          <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
            {nc.violation}
          </p>
        )}

        {/* Expected vs Supplied visual diff */}
        {mismatch ? (
          <div className="min-w-0 rounded-md bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200/80 dark:border-zinc-800 p-2 space-y-1.5">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[9.5px] font-semibold uppercase tracking-wider text-zinc-400">
                Rule needed
              </div>
              <div className="font-mono text-[10.5px] text-emerald-700 dark:text-emerald-300 break-all leading-snug">
                {mismatch.expected}
              </div>
            </div>
            <div className="min-w-0 space-y-0.5 pt-1.5 border-t border-zinc-200/60 dark:border-zinc-800/80">
              <div className="text-[9.5px] font-semibold uppercase tracking-wider text-rose-500">
                Proof gave
              </div>
              <div className="font-mono text-[10.5px] text-rose-700 dark:text-rose-300 break-all leading-snug">
                {mismatch.supplied}
              </div>
            </div>
          </div>
        ) : (
          <div className="min-w-0 text-[10.5px] font-mono text-rose-700 dark:text-rose-300 bg-rose-50/60 dark:bg-rose-950/30 rounded p-2 break-all">
            {nc.attemptedClaim}
          </div>
        )}

        {/* Why it matters */}
        {nc.significance && (
          <p className="text-[11px] text-zinc-700 dark:text-zinc-300 leading-relaxed border-l-2 border-rose-300 dark:border-rose-800 pl-2">
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              Why it matters:{" "}
            </span>
            {nc.significance}
          </p>
        )}
      </div>

      {/* Collapsible raw kernel output for formal auditing */}
      <div className="pt-1 border-t border-zinc-100 dark:border-zinc-800/70">
        <button
          type="button"
          onClick={() => setShowRaw(v => !v)}
          className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
        >
          {showRaw ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
          <Terminal size={9} />
          <span>{showRaw ? "Hide raw kernel error" : "Raw kernel error"}</span>
        </button>
        {showRaw && (
          <pre
            className={`mt-1.5 p-2 rounded bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 font-mono text-rose-800 dark:text-rose-200 whitespace-pre-wrap break-words leading-relaxed ${
              compact ? "text-[9.5px]" : "text-[10px]"
            }`}
          >
            {nc.kernelError}
          </pre>
        )}
      </div>
    </div>
  );
}

function InteractiveRuleProber({
  workspaceId,
  promotionId,
  compact,
}: {
  workspaceId: string;
  promotionId: string;
  compact: boolean;
}) {
  const setSettingsOpen = useWorkspaceStore(s => s.setSettingsOpen);
  const refreshActiveSnapshot = useWorkspaceStore(s => s.refreshActiveSnapshot);

  const [loadingSchema, setLoadingSchema] = useState(true);
  const [schema, setSchema] = useState<EigeniusRuleProbeSchema | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [selectedArgs, setSelectedArgs] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [result, setResult] = useState<EigeniusRuleProbeResult | null>(null);
  const [showRawErr, setShowRawErr] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [pinned, setPinned] = useState(false);

  const fetchSchema = async () => {
    setLoadingSchema(true);
    setSchemaError(null);
    setResult(null);
    setProbeError(null);
    try {
      const data = await apiGet<EigeniusRuleProbeSchema>(
        `/workspaces/${workspaceId}/promotions/${promotionId}/probe-schema`
      );
      setSchema(data);
      const initial: Record<string, string> = {};
      for (const p of data.params || []) {
        initial[p.name] = p.baselineArgIri;
      }
      setSelectedArgs(initial);
    } catch (err) {
      setSchemaError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSchema(false);
    }
  };

  useEffect(() => {
    void fetchSchema();
  }, [workspaceId, promotionId]);

  const handleRunProbe = async () => {
    if (running) return;
    setRunning(true);
    setProbeError(null);
    setPinned(false);
    setShowRawErr(false);
    try {
      const res = await apiPost<EigeniusRuleProbeResult>(
        `/workspaces/${workspaceId}/promotions/${promotionId}/probe`,
        { args: selectedArgs }
      );
      setResult(res);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handlePinGuardrail = async () => {
    if (!result?.suggestedGuardrail || pinning || pinned) return;
    setPinning(true);
    try {
      await apiPost(
        `/workspaces/${workspaceId}/promotions/${promotionId}/guardrails`,
        result.suggestedGuardrail
      );
      setPinned(true);
      await refreshActiveSnapshot();
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : String(err));
    } finally {
      setPinning(false);
    }
  };

  if (loadingSchema) {
    return (
      <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-900/60 bg-white dark:bg-zinc-950/80 p-3 flex items-center gap-2 text-xs text-zinc-500">
        <Loader2 size={13} className="animate-spin text-indigo-500" />
        <span>Loading typed parameters from Eigenius...</span>
      </div>
    );
  }

  if (schemaError) {
    return (
      <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="min-w-0 space-y-0.5">
          <div className="font-medium text-amber-900 dark:text-amber-200">
            Could not reach Eigenius kernel for live probing
          </div>
          <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80 break-all">
            {schemaError}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void fetchSchema()}
            className="px-2 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-[11px] font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100/70"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600 text-white text-[11px] font-medium hover:bg-indigo-700"
          >
            <Settings size={11} />
            Configure Eigenius URL
          </button>
        </div>
      </div>
    );
  }

  if (!schema || !schema.probeable) {
    return (
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950/80 p-3 text-xs text-zinc-500">
        {schema?.reason || "This promotion cannot be interactively probed."}
      </div>
    );
  }

  const isModified = schema.params.some(
    p => selectedArgs[p.name] && selectedArgs[p.name] !== p.baselineArgIri
  );

  return (
    <div className="rounded-lg border border-indigo-200/90 dark:border-indigo-900/70 bg-white dark:bg-zinc-950/80 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-indigo-950 dark:text-indigo-200">
            Try a case against{" "}
            <span className="font-mono">{schema.ruleLabel}</span>
          </div>
          {schema.formula && (
            <div className="text-[10.5px] font-mono text-zinc-500 dark:text-zinc-400 break-all mt-0.5">
              {schema.formula}
            </div>
          )}
        </div>
        {isModified && (
          <button
            type="button"
            onClick={() => {
              const reset: Record<string, string> = {};
              for (const p of schema.params) reset[p.name] = p.baselineArgIri;
              setSelectedArgs(reset);
              setResult(null);
            }}
            className="text-[10.5px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 underline shrink-0"
          >
            Reset to approved case
          </button>
        )}
      </div>

      {/* Parameter selectors */}
      <div
        className={`grid gap-2 ${
          compact || schema.params.length <= 1
            ? "grid-cols-1"
            : schema.params.length === 2
              ? "grid-cols-1 sm:grid-cols-2"
              : "grid-cols-1 sm:grid-cols-3"
        }`}
      >
        {schema.params.map(p => (
          <label key={p.name} className="block space-y-1">
            <span className="flex items-center justify-between text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
              <span className="font-mono text-zinc-700 dark:text-zinc-200">
                {p.name}
              </span>
              <span>{p.domainLabel}</span>
            </span>
            <select
              value={selectedArgs[p.name] || p.baselineArgIri}
              onChange={e => {
                setSelectedArgs(prev => ({ ...prev, [p.name]: e.target.value }));
                setResult(null);
                setPinned(false);
              }}
              className="w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900 px-2 py-1.5 text-[11px] font-mono text-zinc-800 dark:text-zinc-100 focus:outline-none focus:border-indigo-500"
            >
              {p.options.map(opt => (
                <option key={opt.iri} value={opt.iri}>
                  {opt.label}
                  {opt.iri === p.baselineArgIri ? " (baseline)" : ""}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[10.5px] text-zinc-400">
          Dry-run only — checks Eigenius NbE kernel without modifying branch{" "}
          <code className="font-mono">{schema.branch}</code>.
        </span>
        <button
          type="button"
          onClick={() => void handleRunProbe()}
          disabled={running}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          {running ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              Checking in Eigenius...
            </>
          ) : (
            <>
              <FlaskConical size={12} />
              Test in Eigenius
            </>
          )}
        </button>
      </div>

      {probeError && (
        <div className="rounded-md border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 p-2 text-[11px] text-rose-700 dark:text-rose-300">
          {probeError}
        </div>
      )}

      {result && (
        <div
          className={`rounded-lg border p-3 space-y-2.5 ${
            result.verdict === "holds"
              ? "border-emerald-300/90 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/25"
              : "border-rose-300/90 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/25"
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              {result.verdict === "holds" ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-semibold uppercase tracking-wide">
                  <CheckCircle2 size={10} />
                  Verified · Holds
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold uppercase tracking-wide">
                  <ShieldBan size={10} />
                  Blocked by Kernel
                  {result.kernelRule ? ` · ${result.kernelRule}` : ""}
                </span>
              )}
              <span className="font-mono text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 break-all">
                {result.attemptedClaim}
              </span>
            </div>

            {result.verdict === "blocked" && result.suggestedGuardrail && (
              <button
                type="button"
                disabled={pinning || pinned}
                onClick={() => void handlePinGuardrail()}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10.5px] font-medium transition-colors shrink-0 ${
                  pinned
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-rose-300 dark:border-rose-800 bg-white dark:bg-zinc-900 text-rose-700 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                }`}
              >
                <Pin size={10} />
                {pinned ? "Pinned" : pinning ? "Pinning..." : "Pin as Guardrail"}
              </button>
            )}
          </div>

          {/* Per-premise witness check */}
          {result.premiseChecks.length > 0 && (
            <div className="space-y-1">
              {result.premiseChecks.map(pc => (
                <div
                  key={pc.index}
                  className="flex items-center gap-1.5 text-[10.5px] font-mono"
                >
                  {pc.matched ? (
                    <CheckCircle2
                      size={11}
                      className="text-emerald-600 dark:text-emerald-400 shrink-0"
                    />
                  ) : (
                    <XCircle
                      size={11}
                      className="text-rose-600 dark:text-rose-400 shrink-0"
                    />
                  )}
                  <span
                    className={`break-all ${
                      pc.matched
                        ? "text-zinc-700 dark:text-zinc-300"
                        : "text-rose-800 dark:text-rose-200 font-semibold"
                    }`}
                  >
                    {pc.expected}
                  </span>
                  {!pc.matched && pc.supplied && (
                    <span className="text-zinc-400 text-[10px]">
                      (only had {pc.supplied})
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {result.kernelError && (
            <div className="pt-1 border-t border-rose-200/70 dark:border-rose-900/50">
              <button
                type="button"
                onClick={() => setShowRawErr(v => !v)}
                className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              >
                {showRawErr ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                <Terminal size={9} />
                <span>{showRawErr ? "Hide raw kernel error" : "Raw kernel error"}</span>
              </button>
              {showRawErr && (
                <pre className="mt-1.5 p-2 rounded bg-white dark:bg-zinc-900 border border-rose-200/70 dark:border-rose-900/60 font-mono text-[10px] text-rose-800 dark:text-rose-200 whitespace-pre-wrap break-words leading-relaxed">
                  {result.kernelError}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Visible-by-default side-by-side "Rule Stress Tests" strip comparing the
 * approved case against illegal leaps that the Eigenius kernel actually blocked.
 * Supports live non-mutating rule-boundary probing against the Eigenius NbE kernel.
 */
export default function KernelGuardrailsPanel({
  controls,
  approvedProposition,
  workspaceId,
  promotionId,
  compact = false,
}: Props) {
  const [proberOpen, setProberOpen] = useState(false);

  const canProbe = Boolean(workspaceId && promotionId);
  if ((!controls || controls.length === 0) && !canProbe) return null;

  const approved = approvedProposition
    ? formatApprovedHeadline(approvedProposition)
    : null;

  const totalCards = controls.length + (approved && !compact ? 1 : 0);
  const gridCols = compact
    ? "grid-cols-1"
    : totalCards === 2
      ? "grid-cols-1 md:grid-cols-2"
      : "grid-cols-1 md:grid-cols-2 lg:grid-cols-3";

  return (
    <div
      className={
        compact
          ? "mt-2.5 space-y-2"
          : "mt-5 max-w-5xl mx-auto rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-3"
      }
    >
      {/* Clear explanation of WHAT this section is and WHY it matters */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <ShieldCheck
              size={14}
              className="shrink-0 text-emerald-600 dark:text-emerald-400"
            />
            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
              Rule Boundary Tests · Eigenius Kernel
            </span>
          </div>
          {controls.length > 0 && (
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
              {compact
                ? `${controls.length} invalid case${controls.length === 1 ? "" : "s"} rejected by the Eigenius kernel.`
                : "Positive and negative clinical cases checked against this formal rule:"}
            </p>
          )}
        </div>

        {canProbe && (
          <button
            type="button"
            onClick={() => setProberOpen(v => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors shrink-0 ${
              proberOpen
                ? "border-indigo-400 bg-indigo-50 text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200"
                : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:border-indigo-300 hover:text-indigo-700 dark:hover:text-indigo-300"
            }`}
          >
            <FlaskConical size={12} />
            <span>{proberOpen ? "Close tester" : "Try a case"}</span>
          </button>
        )}
      </div>

      {proberOpen && workspaceId && promotionId && (
        <InteractiveRuleProber
          workspaceId={workspaceId}
          promotionId={promotionId}
          compact={compact}
        />
      )}

      {/* Side-by-side Approved vs Blocked cards — all visible at once */}
      {controls.length > 0 && (
        <div className={`grid ${gridCols} gap-2.5`}>
          {approved && !compact && (
            <div className="min-w-0 rounded-lg border border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100/90 dark:bg-emerald-950/80 border border-emerald-300/80 dark:border-emerald-800 text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 size={10} />
                    <span>Approved · Holds</span>
                  </span>
                  <span className="text-[10px] font-mono text-emerald-600/80 dark:text-emerald-400/80">
                    Committed
                  </span>
                </div>

                <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                  {approved.title}
                </div>

                {approved.args.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {approved.args.map((arg, i) => (
                      <span
                        key={i}
                        className="px-1.5 py-0.5 rounded bg-white dark:bg-zinc-900 border border-emerald-200/80 dark:border-emerald-900/70 text-[10px] font-mono text-emerald-800 dark:text-emerald-200 break-all"
                      >
                        {arg}
                      </span>
                    ))}
                  </div>
                )}

                <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Every clinical gate in the universal rule matched a verified
                  witness for this exact patient, cohort, and regimen.
                </p>
              </div>

              <div className="pt-1 border-t border-emerald-200/60 dark:border-emerald-900/50 text-[10px] font-mono text-emerald-700/80 dark:text-emerald-400/80">
                ✓ Type-checked by Eigenius kernel
              </div>
            </div>
          )}

          {controls.map(nc => (
            <NegativeControlCard key={nc.id} nc={nc} compact={compact} />
          ))}
        </div>
      )}
    </div>
  );
}
