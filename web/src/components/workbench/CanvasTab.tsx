import { useMemo, useState } from "react";
import {
  Table2,
  Grid3X3,
  FileText,
  BookOpen,
  BarChart3,
  Trash2,
  AlertTriangle,
  Copy,
  Check,
  ArrowUpDown,
  Code2,
  MessageSquare,
  Radio,
  Sparkles,
  MessageSquarePlus,
  FlaskConical,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import { STATUS_BADGE } from "../../lib/epistemic-ui.ts";
import { formatCompactValue } from "../../lib/script-params.ts";
import {
  simulateRetractions,
  type WhatIfSimulation,
} from "../../lib/whatif.ts";
import AnnotationBar from "./AnnotationBar.tsx";
import PaperViewRenderer from "./PaperViewRenderer.tsx";
import type {
  BriefViewSpec,
  CanvasViewKind,
  CanvasViewRecord,
  ChartViewSpec,
  HydratedClaim,
  HydratedEvidence,
  MatrixCellSpec,
  MatrixViewSpec,
  PaperViewSpec,
  TableViewSpec,
  UserAnnotationRecord,
} from "../../types.ts";

const VIEW_KIND_META: Record<
  CanvasViewKind,
  { label: string; icon: React.ReactNode; badge: string }
> = {
  table: {
    label: "Table",
    icon: <Table2 size={12} />,
    badge: "bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300",
  },
  matrix: {
    label: "Matrix",
    icon: <Grid3X3 size={12} />,
    badge: "bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300",
  },
  brief: {
    label: "Brief",
    icon: <FileText size={12} />,
    badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300",
  },
  chart: {
    label: "Chart",
    icon: <BarChart3 size={12} />,
    badge: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
  },
  paper: {
    label: "Paper",
    icon: <BookOpen size={12} />,
    badge: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300",
  },
};

const MATRIX_CELL_STYLE: Record<MatrixCellSpec["polarity"], string> = {
  supports:
    "bg-emerald-50/70 border-emerald-200/80 text-emerald-950 dark:bg-emerald-950/30 dark:border-emerald-900/70 dark:text-emerald-200",
  refutes:
    "bg-rose-50/70 border-rose-200/80 text-rose-950 dark:bg-rose-950/30 dark:border-rose-900/70 dark:text-rose-200",
  mixed:
    "bg-amber-50/70 border-amber-200/80 text-amber-950 dark:bg-amber-950/30 dark:border-amber-900/70 dark:text-amber-200",
  gap:
    "bg-zinc-50/80 border-dashed border-zinc-200 text-zinc-500 dark:bg-zinc-900/40 dark:border-zinc-800 dark:text-zinc-400",
};

interface BackingState {
  broken: boolean;
  whatIfBroken: boolean;
  degraded: boolean;
  reinstated: boolean;
}

function getBackingState(
  evidenceIds: number[] | undefined,
  claimIds: number[] | undefined,
  evById: Map<number, HydratedEvidence>,
  claimById: Map<number, HydratedClaim>,
  whatIfSim: WhatIfSimulation | null
): BackingState {
  let broken = false;
  let whatIfBroken = false;
  let degraded = false;
  let reinstated = false;

  for (const id of evidenceIds || []) {
    const ev = evById.get(id);
    const baseBroken = !ev || ev.status === "error" || ev.status === "retracted";
    const simBroken = Boolean(whatIfSim?.isActive && whatIfSim.brokenEvidenceIds.has(id));
    if (baseBroken || simBroken) {
      broken = true;
      if (!baseBroken && simBroken) whatIfBroken = true;
    }
  }
  for (const id of claimIds || []) {
    const c = claimById.get(id);
    const effectiveStatus =
      whatIfSim?.isActive
        ? whatIfSim.simulatedClaimStatus.get(id) ?? c?.status
        : c?.status;
    const isEffectiveBroken =
      !c ||
      effectiveStatus === "rejected" ||
      effectiveStatus === "premise_failed" ||
      effectiveStatus === "retracted" ||
      effectiveStatus === "defeated";
    const isBaseBroken =
      !c ||
      c.status === "rejected" ||
      c.status === "premise_failed" ||
      c.status === "retracted" ||
      c.status === "defeated";

    if (isEffectiveBroken) {
      broken = true;
      if (!isBaseBroken) whatIfBroken = true;
    }
    if (whatIfSim?.isActive && whatIfSim.degradedClaimIds.has(id)) {
      degraded = true;
    }
    if (whatIfSim?.isActive && whatIfSim.reinstatedClaimIds.has(id)) {
      reinstated = true;
    }
  }
  return { broken, whatIfBroken, degraded, reinstated };
}

function BackingChips({
  evidenceIds,
  claimIds,
  evById,
  claimById,
  whatIfSim,
  onFocusEvidence,
  onFocusClaim,
  mutedGap = false,
}: {
  evidenceIds?: number[];
  claimIds?: number[];
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  whatIfSim: WhatIfSimulation | null;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
  mutedGap?: boolean;
}) {
  const hasEv = evidenceIds && evidenceIds.length > 0;
  const hasCl = claimIds && claimIds.length > 0;
  if (!hasEv && !hasCl) return null;

  return (
    <div className="flex items-center gap-1 flex-wrap">
      {(claimIds || []).map(cid => {
        const c = claimById.get(cid);
        const effectiveStatus =
          whatIfSim?.isActive
            ? whatIfSim.simulatedClaimStatus.get(cid) ?? c?.status
            : c?.status;
        const simBroken = Boolean(
          whatIfSim?.isActive && whatIfSim.brokenClaimIds.has(cid)
        );
        const simReinstated = Boolean(
          whatIfSim?.isActive && whatIfSim.reinstatedClaimIds.has(cid)
        );
        const cls = effectiveStatus
          ? STATUS_BADGE[effectiveStatus]
          : "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300";
        return (
          <button
            key={`c-${cid}`}
            type="button"
            onClick={() => onFocusClaim(cid)}
            title={
              c
                ? `Click to inspect ${c.label}: ${c.meta.statement}${
                    simReinstated
                      ? ` (What-If: reinstated → ${effectiveStatus})`
                      : simBroken
                        ? ` (What-If: breaks → ${effectiveStatus})`
                        : ""
                  }`
                : `Missing claim C${cid + 1}`
            }
            className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold hover:brightness-95 transition ${cls} ${
              simBroken
                ? "line-through ring-1 ring-rose-400"
                : simReinstated
                  ? "ring-1 ring-emerald-500"
                  : ""
            }`}
          >
            {simReinstated ? "↑ " : ""}C{cid + 1}
          </button>
        );
      })}
      {(evidenceIds || []).map(eid => {
        const ev = evById.get(eid);
        const simBroken = Boolean(
          whatIfSim?.isActive && whatIfSim.brokenEvidenceIds.has(eid)
        );
        const broken =
          !ev || ev.status === "error" || ev.status === "retracted" || simBroken;
        return (
          <button
            key={`e-${eid}`}
            type="button"
            onClick={() => onFocusEvidence(eid)}
            title={
              ev
                ? `Click to inspect ${ev.label} · ${ev.meta.toolName} (${
                    simBroken ? "retracted in What-If" : ev.status
                  })`
                : `Missing evidence E${eid + 1}`
            }
            className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold transition ${
              mutedGap
                ? "bg-zinc-200/70 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400 hover:bg-zinc-300/70"
                : broken
                  ? "bg-rose-100 text-rose-700 line-through dark:bg-rose-950/70 dark:text-rose-300"
                  : "bg-teal-500/12 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20"
            }`}
          >
            E{eid + 1}
          </button>
        );
      })}
    </div>
  );
}

function TableViewRenderer({
  spec,
  evById,
  claimById,
  whatIfSim,
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: TableViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  whatIfSim: WhatIfSimulation | null;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
}) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(d => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const rows = [...(spec.rows || [])];
  if (sortKey) {
    rows.sort((a, b) => {
      const av = a.cells?.[sortKey];
      const bv = b.cells?.[sortKey];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : formatCompactValue(av).localeCompare(formatCompactValue(bv), undefined, {
              numeric: true,
            });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
            {(spec.columns || []).map(col => (
              <th
                key={col.key}
                className={`px-3 py-2.5 font-medium select-none ${
                  col.numeric ? "text-right" : "text-left"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleSort(col.key)}
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-white"
                >
                  <span>{col.label}</span>
                  <ArrowUpDown size={11} className="opacity-45" />
                </button>
              </th>
            ))}
            <th className="px-3 py-2.5 text-left font-medium">Sources</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {rows.map((row, idx) => {
            const { broken, whatIfBroken, degraded, reinstated } = getBackingState(
              row.evidenceIds,
              row.claimIds,
              evById,
              claimById,
              whatIfSim
            );
            return (
              <tr
                key={row.id || idx}
                className={
                  broken
                    ? "bg-rose-50/60 dark:bg-rose-950/20 opacity-80"
                    : reinstated
                      ? "bg-emerald-50/60 dark:bg-emerald-950/20"
                      : degraded
                        ? "bg-amber-50/50 dark:bg-amber-950/15"
                        : "hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40"
                }
              >
                {(spec.columns || []).map(col => {
                  const val = row.cells?.[col.key];
                  return (
                    <td
                      key={col.key}
                      className={`px-3 py-2.5 align-top ${
                        col.numeric ? "text-right font-mono" : "text-left"
                      } ${broken ? "line-through decoration-rose-400/70" : ""}`}
                    >
                      {val === null || val === undefined ? (
                        <span className="text-zinc-400">—</span>
                      ) : typeof val === "boolean" ? (
                        val ? "Yes" : "No"
                      ) : (
                        formatCompactValue(val)
                      )}
                    </td>
                  );
                })}
                <td className="px-3 py-2.5 align-top space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <BackingChips
                      evidenceIds={row.evidenceIds}
                      claimIds={row.claimIds}
                      evById={evById}
                      claimById={claimById}
                      whatIfSim={whatIfSim}
                      onFocusEvidence={onFocusEvidence}
                      onFocusClaim={onFocusClaim}
                    />
                    {broken && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded bg-rose-600 text-white">
                        {whatIfBroken ? <FlaskConical size={9} /> : <AlertTriangle size={9} />}
                        {whatIfBroken ? "what-if broken" : "broken"}
                      </span>
                    )}
                    {!broken && reinstated && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded bg-emerald-600 text-white">
                        ↑ reinstated
                      </span>
                    )}
                    {!broken && !reinstated && degraded && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded bg-amber-500 text-white">
                        backup path
                      </span>
                    )}
                  </div>
                  {row.note && (
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {row.note}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MatrixViewRenderer({
  spec,
  evById,
  claimById,
  whatIfSim,
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: MatrixViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  whatIfSim: WhatIfSimulation | null;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
}) {
  const cols = spec.columns || [];
  const rows = spec.rows || [];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-separate border-spacing-2">
        <thead>
          <tr>
            <th className="px-2 py-1 text-left font-medium text-zinc-400">
              Candidate
            </th>
            {cols.map(c => (
              <th
                key={c}
                className="px-2 py-1 text-left font-medium text-zinc-500 dark:text-zinc-400"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={idx}>
              <td className="px-3 py-2.5 align-top rounded-xl bg-zinc-50/80 dark:bg-zinc-900/70 border border-zinc-200/80 dark:border-zinc-800 min-w-[165px]">
                <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {row.label}
                </div>
                {row.subtitle && (
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {row.subtitle}
                  </div>
                )}
              </td>
              {cols.map(col => {
                const cell = row.cells?.[col];
                if (!cell) {
                  return (
                    <td
                      key={col}
                      className="px-3 py-2.5 align-top rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 text-zinc-400 text-[11px]"
                    >
                      —
                    </td>
                  );
                }
                // Gap cells are expected to point at failed/empty queries — don't scream "broken" on them!
                const isGap = cell.polarity === "gap";
                const backing = isGap
                  ? { broken: false, whatIfBroken: false, degraded: false, reinstated: false }
                  : getBackingState(
                      cell.evidenceIds,
                      cell.claimIds,
                      evById,
                      claimById,
                      whatIfSim
                    );
                return (
                  <td
                    key={col}
                    className={`px-3 py-2.5 align-top rounded-xl border min-w-[155px] ${
                      MATRIX_CELL_STYLE[cell.polarity]
                    } ${
                      backing.broken
                        ? "ring-2 ring-rose-500/70 opacity-75 border-dashed"
                        : backing.reinstated
                          ? "ring-2 ring-emerald-500/70"
                          : backing.degraded
                            ? "ring-1 ring-amber-400/80 border-dashed"
                            : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[9px] font-semibold uppercase tracking-wider opacity-70">
                        {cell.polarity}
                      </span>
                      {backing.broken && (
                        <span className="text-[9px] font-bold uppercase px-1 rounded bg-rose-600 text-white">
                          {backing.whatIfBroken ? "what-if broken" : "broken"}
                        </span>
                      )}
                      {!backing.broken && backing.reinstated && (
                        <span className="text-[9px] font-bold uppercase px-1 rounded bg-emerald-600 text-white">
                          ↑ reinstated
                        </span>
                      )}
                      {!backing.broken && !backing.reinstated && backing.degraded && (
                        <span className="text-[9px] font-bold uppercase px-1 rounded bg-amber-500 text-white">
                          backup
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] leading-relaxed mb-2">
                      {cell.summary}
                    </div>
                    <BackingChips
                      evidenceIds={cell.evidenceIds}
                      claimIds={cell.claimIds}
                      evById={evById}
                      claimById={claimById}
                      whatIfSim={whatIfSim}
                      onFocusEvidence={onFocusEvidence}
                      onFocusClaim={onFocusClaim}
                      mutedGap={isGap}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BriefViewRenderer({
  spec,
  evById,
  claimById,
  whatIfSim,
  autoErrorEvidence,
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: BriefViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  whatIfSim: WhatIfSimulation | null;
  autoErrorEvidence: HydratedEvidence[];
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
}) {
  const declaredGaps = spec.gaps || [];
  const declaredGapEvIds = new Set(
    declaredGaps
      .map(g => g.evidenceId)
      .filter((id): id is number => typeof id === "number")
  );
  const extraBrokenEv = autoErrorEvidence.filter(
    ev => !declaredGapEvIds.has(ev.id)
  );

  return (
    <div className="space-y-5 max-w-3xl">
      {(spec.sections || []).map((sec, idx) => {
        const { broken, whatIfBroken, degraded, reinstated } = getBackingState(
          sec.evidenceIds,
          sec.claimIds,
          evById,
          claimById,
          whatIfSim
        );
        return (
          <section
            key={idx}
            className={`space-y-2 rounded-xl transition-colors ${
              whatIfBroken
                ? "p-3 -mx-3 border border-dashed border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"
                : reinstated
                  ? "p-3 -mx-3 border border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20"
                  : ""
            }`}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                {sec.heading}
              </h4>
              {broken && (
                <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                  {whatIfBroken ? <FlaskConical size={9} /> : <AlertTriangle size={9} />}
                  {whatIfBroken ? "what-if broken backing" : "broken backing"}
                </span>
              )}
              {!broken && reinstated && (
                <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                  ↑ reinstated
                </span>
              )}
              {!broken && !reinstated && degraded && (
                <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500 text-white">
                  backup path
                </span>
              )}
            </div>
            <p className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
              {sec.body}
            </p>
            <BackingChips
              evidenceIds={sec.evidenceIds}
              claimIds={sec.claimIds}
              evById={evById}
              claimById={claimById}
              whatIfSim={whatIfSim}
              onFocusEvidence={onFocusEvidence}
              onFocusClaim={onFocusClaim}
            />
          </section>
        );
      })}

      {(declaredGaps.length > 0 || extraBrokenEv.length > 0) && (
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle size={13} />
            Coverage Gaps & Failed Queries
          </div>
          <ul className="space-y-1.5 text-xs">
            {declaredGaps.map((g, idx) => (
              <li
                key={`gap-${idx}`}
                className="flex items-start justify-between gap-2 text-zinc-700 dark:text-zinc-300"
              >
                <div>
                  <span className="font-medium">{g.title}: </span>
                  <span className="text-zinc-600 dark:text-zinc-400">{g.detail}</span>
                </div>
                {typeof g.evidenceId === "number" && (
                  <button
                    type="button"
                    onClick={() => onFocusEvidence(g.evidenceId!)}
                    className="px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 flex-shrink-0"
                  >
                    E{g.evidenceId + 1}
                  </button>
                )}
              </li>
            ))}
            {extraBrokenEv.map(ev => (
              <li
                key={`ev-gap-${ev.id}`}
                className="flex items-start justify-between gap-2 text-zinc-600 dark:text-zinc-400"
              >
                <div>
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    {ev.meta.toolName}
                  </span>{" "}
                  returned <span className="uppercase">{ev.status}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onFocusEvidence(ev.id)}
                  className="px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex-shrink-0"
                >
                  {ev.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ChartViewRenderer({
  spec,
  evById,
  claimById,
  whatIfSim,
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: ChartViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  whatIfSim: WhatIfSimulation | null;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
}) {
  if (spec.chartType === "image" && spec.imageDataUrl) {
    return (
      <div className="space-y-2">
        <img
          src={spec.imageDataUrl}
          alt={spec.yLabel || "Chart"}
          className="max-w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white"
        />
        <BackingChips
          evidenceIds={spec.evidenceIds}
          claimIds={spec.claimIds}
          evById={evById}
          claimById={claimById}
          whatIfSim={whatIfSim}
          onFocusEvidence={onFocusEvidence}
          onFocusClaim={onFocusClaim}
        />
      </div>
    );
  }

  const data = spec.data || [];
  const maxVal = Math.max(1, ...data.map(d => Math.abs(Number(d.value) || 0)));

  return (
    <div className="space-y-3 max-w-2xl">
      {(spec.xLabel || spec.yLabel) && (
        <div className="flex items-center justify-between text-[11px] text-zinc-400">
          <span>{spec.xLabel || ""}</span>
          <span>{spec.yLabel || ""}</span>
        </div>
      )}
      <div className="space-y-2.5">
        {data.map((d, idx) => {
          const pct = Math.min(100, (Math.abs(Number(d.value) || 0) / maxVal) * 100);
          const evIds = typeof d.evidenceId === "number" ? [d.evidenceId] : [];
          const clIds = typeof d.claimId === "number" ? [d.claimId] : [];
          const { broken, reinstated } = getBackingState(
            evIds,
            clIds,
            evById,
            claimById,
            whatIfSim
          );

          return (
            <div key={idx} className={`space-y-1 ${broken ? "opacity-65" : ""}`}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                    {d.label}
                  </span>
                  {d.group && (
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                      {d.group}
                    </span>
                  )}
                  <BackingChips
                    evidenceIds={evIds}
                    claimIds={clIds}
                    evById={evById}
                    claimById={claimById}
                    whatIfSim={whatIfSim}
                    onFocusEvidence={onFocusEvidence}
                    onFocusClaim={onFocusClaim}
                  />
                </div>
                <span className="font-mono font-semibold text-zinc-700 dark:text-zinc-200 flex-shrink-0">
                  {d.value}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    broken
                      ? "bg-rose-500"
                      : reinstated
                        ? "bg-emerald-500"
                        : "bg-gradient-to-r from-emerald-500 to-teal-500"
                  }`}
                  style={{ width: `${Math.max(2, pct)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      <BackingChips
        evidenceIds={spec.evidenceIds}
        claimIds={spec.claimIds}
        evById={evById}
        claimById={claimById}
        whatIfSim={whatIfSim}
        onFocusEvidence={onFocusEvidence}
        onFocusClaim={onFocusClaim}
      />
    </div>
  );
}

function CopySnippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
      title="Copy"
    >
      {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
    </button>
  );
}

function EmptyCanvasGuide({
  onOpenScripts,
  onOpenChat,
}: {
  onOpenScripts: () => void;
  onOpenChat: () => void;
}) {
  const mcpUrl = "http://localhost:3002/mcp";
  const claudeCmd = `claude mcp add --transport http charmdec ${mcpUrl}`;

  return (
    <div className="max-w-xl mx-auto py-12 px-4">
      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-6 space-y-4 shadow-sm">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <Radio size={12} />
            Live Notebook
          </div>
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Nothing published to this notebook yet
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Connect your AI agent to CharmDec via MCP so it can run biomedical tools,
            verify claims, and publish structured briefs, evidence matrices, tables,
            and charts here in real time.
          </p>
        </div>

        <div className="space-y-2 text-xs">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3 py-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-0.5">
              <span>MCP Endpoint</span>
              <CopySnippet text={mcpUrl} />
            </div>
            <code className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
              {mcpUrl}
            </code>
          </div>

          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 px-3 py-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-0.5">
              <span>Claude Code</span>
              <CopySnippet text={claudeCmd} />
            </div>
            <code className="font-mono text-[11px] text-zinc-700 dark:text-zinc-300 break-all">
              {claudeCmd}
            </code>
          </div>
        </div>

        <div className="pt-1 flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onOpenScripts}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Code2 size={13} />
            Script Deck
          </button>
          <button
            type="button"
            onClick={onOpenChat}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <MessageSquare size={13} />
            Built-in Chat
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CanvasTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const deleteView = useWorkspaceStore(s => s.deleteView);
  const deleteAnnotation = useWorkspaceStore(s => s.deleteAnnotation);
  const setWorkbenchTab = useWorkspaceStore(s => s.setWorkbenchTab);
  const setChatDrawerOpen = useWorkspaceStore(s => s.setChatDrawerOpen);
  const activeViewId = useWorkspaceStore(s => s.canvasActiveViewId);
  const setActiveViewId = useWorkspaceStore(s => s.setCanvasActiveViewId);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const whatIfMode = useWorkspaceStore(s => s.whatIfMode);
  const toggleWhatIfClaim = useWorkspaceStore(s => s.toggleWhatIfClaim);
  const toggleWhatIfAttack = useWorkspaceStore(s => s.toggleWhatIfAttack);

  const [openFeedbackViewIds, setOpenFeedbackViewIds] = useState<Record<string, boolean>>({});
  const [workspaceNotesOpen, setWorkspaceNotesOpen] = useState(false);

  const whatIfSim = useMemo(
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
        : null,
    [snapshot, whatIfEvidenceIds, whatIfClaimIds, whatIfAttackIds, whatIfUndercuts]
  );

  if (!snapshot) return null;

  const evById = new Map<number, HydratedEvidence>();
  for (const e of snapshot.evidence) evById.set(e.id, e);

  const claimById = new Map<number, HydratedClaim>();
  for (const c of snapshot.claims) claimById.set(c.id, c);

  const autoErrorEvidence = snapshot.evidence.filter(
    e => e.status === "error" || e.status === "empty"
  );

  const annotationsFor = (
    targetType: UserAnnotationRecord["targetType"],
    targetId: string
  ) =>
    (snapshot.annotations || []).filter(
      a => a.targetType === targetType && a.targetId === targetId
    );

  const openAnnotations = (snapshot.annotations || []).filter(
    a => a.status === "open"
  );
  const workspaceAnnotations = annotationsFor("workspace", "workspace");

  const jumpToAnnotationTarget = (ann: UserAnnotationRecord) => {
    if (ann.targetType === "evidence") {
      const id = Number(ann.targetId);
      if (Number.isInteger(id)) focusEvidence(id, null);
    } else if (ann.targetType === "claim") {
      const id = Number(ann.targetId);
      if (Number.isInteger(id)) focusClaim(id, false);
    } else if (ann.targetType === "view") {
      setActiveViewId(ann.targetId);
    }
  };

  const visibleViews =
    activeViewId === "all" || !snapshot.views.some(v => v.id === activeViewId)
      ? snapshot.views
      : snapshot.views.filter(v => v.id === activeViewId);

  const renderViewBody = (view: CanvasViewRecord) => {
    switch (view.kind) {
      case "table":
        return (
          <TableViewRenderer
            spec={view.spec as TableViewSpec}
            evById={evById}
            claimById={claimById}
            whatIfSim={whatIfSim}
            onFocusEvidence={id => focusEvidence(id, null)}
            onFocusClaim={id => focusClaim(id, false)}
          />
        );
      case "matrix":
        return (
          <MatrixViewRenderer
            spec={view.spec as MatrixViewSpec}
            evById={evById}
            claimById={claimById}
            whatIfSim={whatIfSim}
            onFocusEvidence={id => focusEvidence(id, null)}
            onFocusClaim={id => focusClaim(id, false)}
          />
        );
      case "brief":
        return (
          <BriefViewRenderer
            spec={view.spec as BriefViewSpec}
            evById={evById}
            claimById={claimById}
            whatIfSim={whatIfSim}
            autoErrorEvidence={autoErrorEvidence}
            onFocusEvidence={id => focusEvidence(id, null)}
            onFocusClaim={id => focusClaim(id, false)}
          />
        );
      case "chart":
        return (
          <ChartViewRenderer
            spec={view.spec as ChartViewSpec}
            evById={evById}
            claimById={claimById}
            whatIfSim={whatIfSim}
            onFocusEvidence={id => focusEvidence(id, null)}
            onFocusClaim={id => focusClaim(id, false)}
          />
        );
      case "paper":
        return (
          <PaperViewRenderer
            spec={view.spec as PaperViewSpec}
            evById={evById}
            claimById={claimById}
            attacks={snapshot.attacks || []}
            whatIfSim={whatIfSim}
            whatIfMode={whatIfMode}
            onFocusEvidence={id => focusEvidence(id, null)}
            onFocusClaim={id => focusClaim(id, false)}
            onToggleWhatIfClaim={toggleWhatIfClaim}
            onToggleWhatIfAttack={toggleWhatIfAttack}
          />
        );
    }
  };

  if (snapshot.views.length === 0) {
    return (
      <div className="h-full overflow-y-auto">
        <EmptyCanvasGuide
          onOpenScripts={() => setWorkbenchTab("scripts")}
          onOpenChat={() => setChatDrawerOpen(true)}
        />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Calm View Filter Strip */}
      <div className="px-6 py-2.5 border-b border-zinc-200/80 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/40 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {snapshot.views.length > 1 && (
            <button
              type="button"
              onClick={() => setActiveViewId("all")}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                activeViewId === "all"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              All ({snapshot.views.length})
            </button>
          )}
          {snapshot.views.map(v => {
            const meta = VIEW_KIND_META[v.kind];
            const selected = activeViewId === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setActiveViewId(selected ? "all" : v.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  selected
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                }`}
              >
                {meta.icon}
                <span className="truncate max-w-[200px]">{v.title}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setWorkspaceNotesOpen(v => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-zinc-200 dark:border-zinc-700 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <MessageSquarePlus size={12} />
          <span>
            Note for agent
            {workspaceAnnotations.length > 0 ? ` (${workspaceAnnotations.length})` : ""}
          </span>
        </button>
      </div>

      {/* Document Reader Body */}
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
        {/* Optional Workspace Note Composer */}
        {workspaceNotesOpen && (
          <div className="max-w-4xl mx-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-4 space-y-2">
            <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
              Workspace Notes & Directives for Agent
            </div>
            <AnnotationBar
              targetType="workspace"
              targetId="workspace"
              annotations={workspaceAnnotations}
              placeholder="Give your agent a direction, question, or hypothesis to test..."
            />
          </div>
        )}

        {/* Open reviewer notes banner (only when open notes exist) */}
        {openAnnotations.length > 0 && (
          <div className="max-w-5xl mx-auto rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/25 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <Sparkles size={13} />
              {openAnnotations.length} open note
              {openAnnotations.length !== 1 ? "s" : ""} queued for your agent
            </div>
            <div className="space-y-1">
              {openAnnotations.map(ann => {
                const label =
                  ann.targetType === "evidence"
                    ? `E${Number(ann.targetId) + 1}`
                    : ann.targetType === "claim"
                      ? `C${Number(ann.targetId) + 1}`
                      : ann.targetType === "view"
                        ? snapshot.views.find(v => v.id === ann.targetId)?.title ||
                          "View"
                        : "Workspace";
                return (
                  <div
                    key={ann.id}
                    className="flex items-center justify-between gap-2 text-xs bg-white/80 dark:bg-zinc-900/70 rounded-lg px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => jumpToAnnotationTarget(ann)}
                        className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:underline flex-shrink-0"
                      >
                        {label}
                      </button>
                      <span className="text-zinc-700 dark:text-zinc-200 truncate">
                        {ann.body}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteAnnotation(ann.id)}
                      className="p-0.5 text-zinc-400 hover:text-rose-500 flex-shrink-0"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Views */}
        <div className="max-w-5xl mx-auto space-y-6">
          {visibleViews.map(view => {
            const meta = VIEW_KIND_META[view.kind];
            const viewAnns = annotationsFor("view", view.id);
            const feedbackOpen =
              openFeedbackViewIds[view.id] || viewAnns.length > 0;

            return (
              <article
                key={view.id}
                className="rounded-2xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 shadow-sm overflow-hidden"
              >
                <header className="px-5 py-4 border-b border-zinc-100 dark:border-zinc-800 flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${meta.badge}`}
                      >
                        {meta.icon}
                        {meta.label}
                      </span>
                      <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {view.title}
                      </h2>
                    </div>
                    {view.description && (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {view.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenFeedbackViewIds(prev => ({
                          ...prev,
                          [view.id]: !prev[view.id],
                        }))
                      }
                      title="Leave feedback or dispute on this view"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <MessageSquare size={12} />
                      <span>
                        {viewAnns.length > 0 ? viewAnns.length : "Feedback"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteView(view.id)}
                      title="Remove view"
                      className="p-1.5 rounded-md text-zinc-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </header>

                <div className="p-5">{renderViewBody(view)}</div>

                {feedbackOpen && (
                  <footer className="px-5 py-3 border-t border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/30">
                    <AnnotationBar
                      targetType="view"
                      targetId={view.id}
                      annotations={viewAnns}
                      placeholder={`Feedback on "${view.title}" for your agent...`}
                    />
                  </footer>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
