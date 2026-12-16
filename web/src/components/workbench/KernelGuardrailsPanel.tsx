import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ShieldBan,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import type { EigeniusNegativeControl } from "../../types.ts";

interface Props {
  controls: EigeniusNegativeControl[];
  approvedProposition?: string;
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

/**
 * Visible-by-default side-by-side "Rule Stress Tests" strip comparing the
 * approved case against illegal leaps that the Eigenius kernel actually blocked.
 * Makes immediately clear WHAT happened and WHY it proves the rule isn't a rubber stamp.
 */
export default function KernelGuardrailsPanel({
  controls,
  approvedProposition,
  compact = false,
}: Props) {
  if (!controls || controls.length === 0) return null;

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
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {compact
              ? `${controls.length} invalid case${controls.length === 1 ? "" : "s"} rejected by the Eigenius kernel.`
              : "Positive and negative clinical cases checked against this formal rule:"}
          </p>
        </div>
      </div>

      {/* Side-by-side Approved vs Blocked cards — all visible at once */}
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
    </div>
  );
}
