import type { ClaimKind, ClaimStatus, EvidenceStatus, ToolClass } from "../types.ts";

export const KIND_BADGE: Record<ClaimKind, string> = {
  observed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300",
  declared: "bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300",
  derived: "bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-300",
  marked: "bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300",
};

export const TOOL_CLASS_BADGE: Record<ToolClass, string> = {
  observation: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300",
  literature: "bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300",
  compute: "bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-300",
  unclassified: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
};

export const STATUS_BADGE: Record<ClaimStatus, string> = {
  certified: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30",
  inferred: "bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/30",
  contested: "bg-amber-500/15 text-amber-800 dark:text-amber-300 ring-1 ring-rose-500/40",
  defeated: "bg-rose-600/15 text-rose-700 dark:text-rose-300 ring-1 ring-rose-600/40 line-through",
  unverified: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/30",
  premise_failed: "bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/30",
  rejected: "bg-red-500/15 text-red-700 dark:text-red-300 ring-1 ring-red-500/30",
  superseded: "bg-zinc-500/15 text-zinc-500 dark:text-zinc-400 ring-1 ring-zinc-500/30",
  retracted: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 ring-1 ring-zinc-500/40 line-through",
};

export const STATUS_BORDER: Record<ClaimStatus, string> = {
  certified: "border-emerald-400 dark:border-emerald-700",
  inferred: "border-sky-400 dark:border-sky-700",
  contested: "border-amber-500 dark:border-amber-600",
  defeated: "border-rose-600 dark:border-rose-700",
  unverified: "border-amber-400 dark:border-amber-600",
  premise_failed: "border-rose-400 dark:border-rose-600",
  rejected: "border-red-500 dark:border-red-600",
  superseded: "border-zinc-300 dark:border-zinc-700",
  retracted: "border-zinc-400 dark:border-zinc-600",
};

export const EVIDENCE_STATUS_BADGE: Record<EvidenceStatus, string> = {
  valid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  empty: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400",
  error: "bg-red-500/15 text-red-700 dark:text-red-300",
  retracted: "bg-rose-500/15 text-rose-700 dark:text-rose-300 line-through",
};

export function statusLabel(s: ClaimStatus): string {
  return s === "premise_failed" ? "premise-failed" : s;
}
