import { useState } from "react";
import {
  Table2,
  Grid3X3,
  FileText,
  BarChart3,
  Trash2,
  AlertTriangle,
  Copy,
  Check,
  ArrowUpDown,
  Code2,
  MessageSquare,
  Radio,
  CheckCheck,
  Sparkles,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import { STATUS_BADGE } from "../../lib/epistemic-ui.ts";
import AnnotationBar from "./AnnotationBar.tsx";
import type {
  BriefViewSpec,
  CanvasViewKind,
  CanvasViewRecord,
  ChartViewSpec,
  HydratedClaim,
  HydratedEvidence,
  MatrixCellSpec,
  MatrixViewSpec,
  TableViewSpec,
  UserAnnotationRecord,
} from "../../types.ts";

const VIEW_KIND_META: Record<
  CanvasViewKind,
  { label: string; icon: React.ReactNode; badge: string }
> = {
  table: {
    label: "Table",
    icon: <Table2 size={13} />,
    badge: "bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300",
  },
  matrix: {
    label: "Evidence Matrix",
    icon: <Grid3X3 size={13} />,
    badge: "bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300",
  },
  brief: {
    label: "Research Brief",
    icon: <FileText size={13} />,
    badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300",
  },
  chart: {
    label: "Chart",
    icon: <BarChart3 size={13} />,
    badge: "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
  },
};

const MATRIX_CELL_STYLE: Record<MatrixCellSpec["polarity"], string> = {
  supports:
    "bg-emerald-50/90 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-200",
  refutes:
    "bg-rose-50/90 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-200",
  mixed:
    "bg-amber-50/90 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200",
  gap:
    "bg-zinc-50 border-dashed border-zinc-300 text-zinc-500 dark:bg-zinc-900/50 dark:border-zinc-700 dark:text-zinc-400",
};

function isBackingBroken(
  evidenceIds: number[] | undefined,
  claimIds: number[] | undefined,
  evById: Map<number, HydratedEvidence>,
  claimById: Map<number, HydratedClaim>
): boolean {
  for (const id of evidenceIds || []) {
    const ev = evById.get(id);
    if (!ev || ev.status === "error" || ev.status === "retracted") return true;
  }
  for (const id of claimIds || []) {
    const c = claimById.get(id);
    if (
      !c ||
      c.status === "rejected" ||
      c.status === "premise_failed" ||
      c.status === "retracted"
    ) {
      return true;
    }
  }
  return false;
}

function BackingChips({
  evidenceIds,
  claimIds,
  evById,
  claimById,
  onFocusEvidence,
  onFocusClaim,
}: {
  evidenceIds?: number[];
  claimIds?: number[];
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
}) {
  const hasEv = evidenceIds && evidenceIds.length > 0;
  const hasCl = claimIds && claimIds.length > 0;
  if (!hasEv && !hasCl) return null;

  return (
    <div className="flex items-center gap-1 flex-wrap">
      {(claimIds || []).map(cid => {
        const c = claimById.get(cid);
        const cls = c
          ? STATUS_BADGE[c.status]
          : "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300";
        return (
          <button
            key={`c-${cid}`}
            type="button"
            onClick={() => onFocusClaim(cid)}
            title={
              c
                ? `[${c.effectiveKind} · ${c.status}] ${c.meta.statement}`
                : `Missing claim C${cid + 1}`
            }
            className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold hover:brightness-95 transition ${cls}`}
          >
            C{cid + 1}
          </button>
        );
      })}
      {(evidenceIds || []).map(eid => {
        const ev = evById.get(eid);
        const broken = !ev || ev.status === "error" || ev.status === "retracted";
        return (
          <button
            key={`e-${eid}`}
            type="button"
            onClick={() => onFocusEvidence(eid)}
            title={
              ev
                ? `${ev.label} · ${ev.meta.toolName} (${ev.status})`
                : `Missing evidence E${eid + 1}`
            }
            className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold transition ${
              broken
                ? "bg-rose-100 text-rose-700 line-through dark:bg-rose-950/70 dark:text-rose-300"
                : "bg-teal-500/15 text-teal-700 dark:text-teal-300 hover:bg-teal-500/25"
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
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: TableViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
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
          : String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60">
            {(spec.columns || []).map(col => (
              <th
                key={col.key}
                className={`px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-300 select-none ${
                  col.numeric ? "text-right" : "text-left"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleSort(col.key)}
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-white"
                >
                  <span>{col.label}</span>
                  <ArrowUpDown size={11} className="opacity-50" />
                </button>
              </th>
            ))}
            <th className="px-3 py-2 text-left font-semibold text-zinc-600 dark:text-zinc-300">
              Backing
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {rows.map((row, idx) => {
            const broken = isBackingBroken(
              row.evidenceIds,
              row.claimIds,
              evById,
              claimById
            );
            return (
              <tr
                key={row.id || idx}
                className={
                  broken
                    ? "bg-rose-50/60 dark:bg-rose-950/20 opacity-80"
                    : "hover:bg-zinc-50/80 dark:hover:bg-zinc-900/40"
                }
              >
                {(spec.columns || []).map(col => {
                  const val = row.cells?.[col.key];
                  return (
                    <td
                      key={col.key}
                      className={`px-3 py-2 align-top ${
                        col.numeric ? "text-right font-mono" : "text-left"
                      } ${broken ? "line-through decoration-rose-400/70" : ""}`}
                    >
                      {val === null || val === undefined ? (
                        <span className="text-zinc-400">—</span>
                      ) : typeof val === "boolean" ? (
                        val ? "Yes" : "No"
                      ) : (
                        String(val)
                      )}
                    </td>
                  );
                })}
                <td className="px-3 py-2 align-top space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <BackingChips
                      evidenceIds={row.evidenceIds}
                      claimIds={row.claimIds}
                      evById={evById}
                      claimById={claimById}
                      onFocusEvidence={onFocusEvidence}
                      onFocusClaim={onFocusClaim}
                    />
                    {broken && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded bg-rose-600 text-white">
                        <AlertTriangle size={9} />
                        broken backing
                      </span>
                    )}
                  </div>
                  {row.note && (
                    <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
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
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: MatrixViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
}) {
  const cols = spec.columns || [];
  const rows = spec.rows || [];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs border-separate border-spacing-1.5">
        <thead>
          <tr>
            <th className="px-2 py-1.5 text-left font-semibold text-zinc-500 dark:text-zinc-400">
              Candidate / Hypothesis
            </th>
            {cols.map(c => (
              <th
                key={c}
                className="px-2 py-1.5 text-left font-semibold text-zinc-600 dark:text-zinc-300"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={idx}>
              <td className="px-2.5 py-2 align-top rounded-lg bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 min-w-[160px]">
                <div className="font-semibold text-zinc-800 dark:text-zinc-100">
                  {row.label}
                </div>
                {row.subtitle && (
                  <div className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-0.5">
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
                      className="px-2.5 py-2 align-top rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 text-zinc-400 text-[11px]"
                    >
                      —
                    </td>
                  );
                }
                const broken = isBackingBroken(
                  cell.evidenceIds,
                  cell.claimIds,
                  evById,
                  claimById
                );
                return (
                  <td
                    key={col}
                    className={`px-2.5 py-2 align-top rounded-lg border min-w-[150px] ${
                      MATRIX_CELL_STYLE[cell.polarity]
                    } ${broken ? "ring-2 ring-rose-500/70 opacity-75" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[9px] font-bold uppercase tracking-wider opacity-80">
                        {cell.polarity}
                      </span>
                      {broken && (
                        <span className="text-[9px] font-bold uppercase px-1 rounded bg-rose-600 text-white">
                          broken
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] leading-snug mb-1.5">
                      {cell.summary}
                    </div>
                    <BackingChips
                      evidenceIds={cell.evidenceIds}
                      claimIds={cell.claimIds}
                      evById={evById}
                      claimById={claimById}
                      onFocusEvidence={onFocusEvidence}
                      onFocusClaim={onFocusClaim}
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
  autoErrorEvidence,
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: BriefViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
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
    <div className="space-y-4">
      {(spec.sections || []).map((sec, idx) => {
        const broken = isBackingBroken(
          sec.evidenceIds,
          sec.claimIds,
          evById,
          claimById
        );
        return (
          <div
            key={idx}
            className={`rounded-lg border p-3.5 space-y-2 ${
              broken
                ? "border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"
                : "border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40"
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                {sec.heading}
              </h4>
              {broken && (
                <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                  <AlertTriangle size={9} />
                  contains broken backing
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
              {sec.body}
            </p>
            <BackingChips
              evidenceIds={sec.evidenceIds}
              claimIds={sec.claimIds}
              evById={evById}
              claimById={claimById}
              onFocusEvidence={onFocusEvidence}
              onFocusClaim={onFocusClaim}
            />
          </div>
        );
      })}

      {(declaredGaps.length > 0 || extraBrokenEv.length > 0) && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/20 p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle size={12} />
            Coverage Gaps & Failed Queries
          </div>
          <ul className="space-y-1.5 text-xs">
            {declaredGaps.map((g, idx) => (
              <li
                key={`gap-${idx}`}
                className="flex items-start justify-between gap-2 text-zinc-700 dark:text-zinc-300"
              >
                <div>
                  <span className="font-semibold">{g.title}: </span>
                  <span>{g.detail}</span>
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
                className="flex items-start justify-between gap-2 text-zinc-700 dark:text-zinc-300"
              >
                <div>
                  <span className="font-mono font-semibold">{ev.meta.toolName}</span>{" "}
                  returned <span className="font-semibold uppercase">{ev.status}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onFocusEvidence(ev.id)}
                  className="px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 flex-shrink-0"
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
  onFocusEvidence,
  onFocusClaim,
}: {
  spec: ChartViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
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
          onFocusEvidence={onFocusEvidence}
          onFocusClaim={onFocusClaim}
        />
      </div>
    );
  }

  const data = spec.data || [];
  const maxVal = Math.max(
    1,
    ...data.map(d => Math.abs(Number(d.value) || 0))
  );

  return (
    <div className="space-y-3">
      {(spec.xLabel || spec.yLabel) && (
        <div className="flex items-center justify-between text-[10px] text-zinc-500 font-medium">
          <span>{spec.xLabel || ""}</span>
          <span>{spec.yLabel || ""}</span>
        </div>
      )}
      <div className="space-y-2">
        {data.map((d, idx) => {
          const pct = Math.min(100, (Math.abs(Number(d.value) || 0) / maxVal) * 100);
          const evIds = typeof d.evidenceId === "number" ? [d.evidenceId] : [];
          const clIds = typeof d.claimId === "number" ? [d.claimId] : [];
          const broken = isBackingBroken(evIds, clIds, evById, claimById);

          return (
            <div
              key={idx}
              className={`space-y-1 ${broken ? "opacity-65" : ""}`}
            >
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
  workspaceName,
  onOpenScripts,
  onOpenChat,
}: {
  workspaceName: string;
  onOpenScripts: () => void;
  onOpenChat: () => void;
}) {
  const mcpUrl = "http://localhost:3002/mcp";
  const claudeCmd = `claude mcp add --transport http charmdec ${mcpUrl}`;

  return (
    <div className="max-w-2xl mx-auto py-8 px-4 space-y-5">
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 space-y-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              <Radio size={12} />
              Live Agent Canvas · {workspaceName}
            </div>
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Connect your AI agent via MCP to publish live visual views here
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
              Your agent can query biomedical MCP tools, execute sandboxed derivations, submit
              verified claims to the Dafny-checked ledger, and call{" "}
              <code className="font-mono text-emerald-700 dark:text-emerald-400">
                charmdec_publish_view
              </code>{" "}
              to render interactive tables, evidence matrices, briefs, and charts in real time.
            </p>
          </div>
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
              <span>Streamable HTTP MCP Endpoint</span>
              <CopySnippet text={mcpUrl} />
            </div>
            <code className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
              {mcpUrl}
            </code>
          </div>

          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
              <span>Claude Code CLI</span>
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 text-xs font-medium hover:bg-teal-100/70 dark:hover:bg-teal-950/70"
          >
            <Code2 size={13} />
            Open Script Deck
          </button>
          <button
            type="button"
            onClick={onOpenChat}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <MessageSquare size={13} />
            Open Chat Drawer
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
    }
  };

  const renderViewBody = (view: CanvasViewRecord) => {
    switch (view.kind) {
      case "table":
        return (
          <TableViewRenderer
            spec={view.spec as TableViewSpec}
            evById={evById}
            claimById={claimById}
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
            onFocusEvidence={id => focusEvidence(id, null)}
            onFocusClaim={id => focusClaim(id, false)}
          />
        );
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-5">
      {/* Open review queue summary if there are open human annotations */}
      {openAnnotations.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/25 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <Sparkles size={13} />
              {openAnnotations.length} Open Reviewer Note
              {openAnnotations.length !== 1 ? "s" : ""} for Agent
            </div>
            <span className="text-[10px] text-amber-700/80 dark:text-amber-400/80 font-mono">
              readable via charmdec_get_workspace
            </span>
          </div>
          <div className="space-y-1.5">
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
                  className="flex items-start justify-between gap-2 rounded-lg bg-white/80 dark:bg-zinc-900/70 border border-amber-200/70 dark:border-amber-900/50 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <button
                      type="button"
                      onClick={() => jumpToAnnotationTarget(ann)}
                      className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:underline"
                    >
                      {label}
                    </button>
                    <span
                      className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded ${
                        ann.stance === "disputed"
                          ? "bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300"
                          : ann.stance === "approved"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                            : "bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300"
                      }`}
                    >
                      {ann.stance}
                    </span>
                    <span className="text-zinc-700 dark:text-zinc-200">
                      {ann.body}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteAnnotation(ann.id)}
                    className="p-0.5 text-zinc-400 hover:text-rose-500 flex-shrink-0"
                    title="Delete note"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Published Views or Empty MCP Connection Guide */}
      {snapshot.views.length === 0 ? (
        <EmptyCanvasGuide
          workspaceName={snapshot.workspace.name}
          onOpenScripts={() => setWorkbenchTab("scripts")}
          onOpenChat={() => setChatDrawerOpen(true)}
        />
      ) : (
        <div className="space-y-4">
          {snapshot.views.map(view => {
            const meta = VIEW_KIND_META[view.kind];
            const viewAnns = annotationsFor("view", view.id);
            return (
              <article
                key={view.id}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 shadow-sm overflow-hidden"
              >
                <header className="px-4 py-3 border-b border-zinc-200/80 dark:border-zinc-800 flex items-start justify-between gap-3 bg-zinc-50/50 dark:bg-zinc-900/90">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md ${meta.badge}`}
                      >
                        {meta.icon}
                        {meta.label}
                      </span>
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {view.title}
                      </h3>
                      {view.slug && (
                        <span className="text-[10px] font-mono text-zinc-400">
                          #{view.slug}
                        </span>
                      )}
                    </div>
                    {view.description && (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {view.description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteView(view.id)}
                    title="Remove view from canvas"
                    className="p-1.5 rounded-md text-zinc-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex-shrink-0"
                  >
                    <Trash2 size={13} />
                  </button>
                </header>

                <div className="p-4">{renderViewBody(view)}</div>

                <footer className="px-4 py-2.5 border-t border-zinc-100 dark:border-zinc-800/80 bg-zinc-50/40 dark:bg-zinc-950/30">
                  <AnnotationBar
                    targetType="view"
                    targetId={view.id}
                    annotations={viewAnns}
                    placeholder={`Feedback on "${view.title}" for the agent...`}
                  />
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {/* Workspace-level notes box for steering the connected agent */}
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-3.5 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
            <CheckCheck size={13} className="text-emerald-500" />
            Workspace Notes & Directives for Agent
          </div>
          <span className="text-[10px] text-zinc-400">
            Synced live via MCP
          </span>
        </div>
        <AnnotationBar
          targetType="workspace"
          targetId="workspace"
          annotations={workspaceAnnotations}
          placeholder="Add a workspace-level direction, hypothesis to test, or question for the agent..."
        />
      </div>
    </div>
  );
}
