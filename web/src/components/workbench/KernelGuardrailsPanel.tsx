import { useState } from "react";
import { ChevronDown, ChevronRight, ShieldBan, ShieldCheck } from "lucide-react";
import type { EigeniusNegativeControl } from "../../types.ts";

interface Props {
  controls: EigeniusNegativeControl[];
  compact?: boolean;
  defaultOpen?: boolean;
}

/**
 * Quiet, collapsible display of Eigenius kernel-rejected negative controls
 * ("guardrails"): illegal clinical or scientific leaps that the formal typechecker
 * actually refused under policy='reject', proving the rule is non-trivial.
 */
export default function KernelGuardrailsPanel({
  controls,
  compact = false,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);

  if (!controls || controls.length === 0) return null;

  const previewLabels = controls.map(c => c.label).join(" · ");

  return (
    <div
      className={
        compact
          ? "mt-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white/80 dark:bg-zinc-950/60"
          : "mt-4 max-w-3xl mx-auto rounded-lg border border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50/60 dark:bg-zinc-900/40"
      }
    >
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40 rounded-lg transition-colors"
        title="Click to inspect illegal leaps rejected by the Eigenius typechecker"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown size={12} className="shrink-0 text-zinc-400" />
          ) : (
            <ChevronRight size={12} className="shrink-0 text-zinc-400" />
          )}
          <ShieldCheck
            size={13}
            className="shrink-0 text-emerald-600 dark:text-emerald-400"
          />
          <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-200 shrink-0">
            Kernel-rejected guardrails ({controls.length})
          </span>
          {!open && !compact && (
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500 truncate">
              — {previewLabels}
            </span>
          )}
        </div>
        <span className="text-[10px] font-mono text-zinc-400 shrink-0">
          {open ? "Hide" : "Inspect"}
        </span>
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2 border-t border-zinc-200/70 dark:border-zinc-800/70">
          {controls.map(nc => (
            <div
              key={nc.id}
              className="rounded-md border border-rose-200/70 dark:border-rose-900/60 bg-white dark:bg-zinc-950/80 p-2.5 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-[9px] font-mono font-semibold text-rose-700 dark:text-rose-300 shrink-0">
                    <ShieldBan size={9} />
                    <span>
                      REJECTED{nc.kernelRule ? ` · ${nc.kernelRule}` : ""}
                    </span>
                  </span>
                  <span className="text-xs font-medium text-zinc-800 dark:text-zinc-100">
                    {nc.label}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                  {nc.id}
                </span>
              </div>

              <div className="text-[11px] text-zinc-600 dark:text-zinc-300">
                <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400 mr-1.5">
                  Attempted
                </span>
                <span className="font-mono line-through decoration-rose-400/80 text-rose-700 dark:text-rose-300 break-all">
                  {nc.attemptedClaim}
                </span>
              </div>

              {nc.violation && (
                <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {nc.violation}
                </p>
              )}

              <pre className="p-2 rounded bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 text-[10px] font-mono text-rose-800 dark:text-rose-200 whitespace-pre-wrap break-words leading-relaxed">
                {nc.kernelError}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
