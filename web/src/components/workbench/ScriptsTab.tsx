import { useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Save,
  Sparkles,
  CheckCircle2,
  XCircle,
  Loader2,
  Code2,
  ChevronDown,
  ChevronRight,
  Terminal,
  Table2,
  ListChecks,
  ArrowUpRight,
  Square,
  Plus,
  BookTemplate,
  Check,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import type {
  HydratedEvidence,
  ScriptRecord,
  ScriptRunRecord,
  TableViewSpec,
} from "../../types.ts";
import {
  canonicalParamValue,
  formatCompactValue,
  formatInlineItem,
  formatParamForInput,
  isCorruptedObjectDefault,
  parseParamInputValue,
  resolveParamDefaultValue,
  serializeParamDefault,
  summarizeObject,
} from "../../lib/script-params.ts";
import {
  DEFAULT_PROTOCOL_TEMPLATE,
  PROTOCOL_TEMPLATES,
  findProtocolTemplateById,
  templateToSavePayload,
  type ProtocolTemplate,
} from "../../lib/protocol-templates.ts";

const STARTER_SCRIPT = DEFAULT_PROTOCOL_TEMPLATE.sourceTs;

function generateScriptFromEvidence(evidence: HydratedEvidence[]): string {
  const validMcp = evidence.filter(
    e =>
      e.status === "valid" &&
      e.meta.runtime === "mcp" &&
      (e.toolClass === "observation" || e.toolClass === "literature")
  );
  if (validMcp.length === 0) return STARTER_SCRIPT;

  const lines: string[] = [
    `export async function run(ctx: any) {`,
    `  // Generated deterministically from ${validMcp.length} valid MCP calls in this workspace`,
  ];
  const varNames: string[] = [];
  validMcp.forEach((ev, idx) => {
    const varName = `e${idx + 1}`;
    varNames.push(varName);
    const fn = ev.toolClass === "literature" ? "ctx.declare" : "ctx.observe";
    lines.push(
      `  const ${varName} = await ${fn}(${JSON.stringify(ev.meta.toolName)}, ${JSON.stringify(ev.meta.args)});`
    );
  });
  lines.push("");
  lines.push(
    `  const replay = await ctx.derive("replay-summary", { ${varNames.join(", ")} }, (inputs) => ({`
  );
  lines.push(`    captured: Object.keys(inputs).length,`);
  lines.push(
    `    sizes: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, typeof v === "string" ? v.length : JSON.stringify(v ?? "").length])),`
  );
  lines.push(`  }));`);
  lines.push(`  return replay.value;`);
  lines.push(`}`);
  return lines.join("\n") + "\n";
}

function safeParseOutput(outputJson?: string): Record<string, unknown> | null {
  if (!outputJson) return null;
  try {
    const parsed = JSON.parse(outputJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function formatSummaryPairs(
  obj: Record<string, unknown>,
  skipKeys: Set<string>
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(obj)) {
    if (skipKeys.has(k) || k === "claim") continue;
    if (v === null || v === undefined) continue;
    if (Array.isArray(v)) {
      if (v.length === 0) continue;
      pairs.push([k, formatCompactValue(v, 3)]);
    } else if (typeof v === "object") {
      continue;
    } else {
      pairs.push([k, String(v)]);
    }
    if (pairs.length >= 6) break;
  }
  return pairs;
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "protocol"
  );
}

const KNOWN_LABELS: Record<string, string> = {
  chemblId: "ChEMBL ID",
  chemblTargetId: "ChEMBL Target",
  chemblDrugCount: "ChEMBL Drugs",
  chemblDrugs: "Target Drugs",
  pmidCount: "PubMed Hits",
  topPmids: "Top PMIDs",
  nctIds: "NCT IDs",
  trialsTotal: "Trials",
  trialsStopped: "Stopped",
  maxPhase: "Max Phase",
  actionType: "Action Type",
  molecularWeight: "MW",
  domainImpact: "Domain Impact",
  variantClass: "Variant Class",
  uniprotPosition: "UniProt Pos",
  aaChange: "AA Change",
  impactedDomains: "Impacted Domains",
  tissueExpression: "HPA Tissue",
  diseaseInvolvement: "Disease Link",
  curie: "CURIE",
  medikLinks: "MediK Links",
  medikDrugCount: "MediK Drugs",
  topMedikDrugs: "Top MediK Drugs",
  topMedikGenes: "MediK Gene Neighbors",
  stringPartnerCount: "STRING PPIs",
  topStringPartners: "Top STRING Partners",
};

function toolServerBadge(toolName: string): string {
  const idx = toolName.indexOf("__");
  return idx === -1 ? toolName : toolName.slice(0, idx);
}

function humanizeKey(key: string): string {
  if (KNOWN_LABELS[key]) return KNOWN_LABELS[key];
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

function parseSweepItems(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const norm = trimmed.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(trimmed);
  }
  return out;
}

function formatCellValue(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    if (v.length === 0) return "—";
    if (v.length <= 3) return v.map(formatInlineItem).join(", ");
    return `${v.slice(0, 2).map(formatInlineItem).join(", ")} (+${v.length - 2})`;
  }
  if (typeof v === "object") {
    return summarizeObject(v as Record<string, unknown>);
  }
  return String(v);
}

/**
 * Deterministically builds a sortable, provenance-backed Notebook `TableViewSpec`
 * from all successful runs of a saved protocol (deduplicated to latest run per param combo).
 */
function buildSweepTableView(
  script: ScriptRecord,
  runs: ScriptRunRecord[]
): { slug: string; title: string; description: string; spec: TableViewSpec } | null {
  const successful = runs.filter(r => r.status === "success");
  if (successful.length === 0) return null;

  // Deduplicate by canonical parameter tuple, preserving newest run (runs are newest-first)
  const deduped: ScriptRunRecord[] = [];
  const seenParamKeys = new Set<string>();
  for (const r of successful) {
    const entries = Object.entries(r.params || {})
      .map(([k, v]) => [k, canonicalParamValue(v)] as const)
      .sort(([a], [b]) => a.localeCompare(b));
    const key = JSON.stringify(entries);
    if (seenParamKeys.has(key)) continue;
    seenParamKeys.add(key);
    deduped.push(r);
  }

  // Put oldest-to-newest or preserve execution order cleanly
  const orderedRuns = [...deduped].reverse();

  const paramNames = script.params.map(p => p.name);
  const parsedByRun = orderedRuns.map(r => safeParseOutput(r.outputJson) || {});

  // Discover output keys (excluding claim & noisy redundant arrays like trialStatuses if trialsTotal exists)
  const outputKeyOrder: string[] = [];
  const outputKeySet = new Set<string>();
  for (const parsed of parsedByRun) {
    const hasTrialsTotal = "trialsTotal" in parsed;
    for (const [k, v] of Object.entries(parsed)) {
      if (k === "claim" || paramNames.includes(k)) continue;
      if (hasTrialsTotal && k === "trialStatuses") continue;
      if (v !== null && typeof v === "object" && !Array.isArray(v)) continue;
      if (!outputKeySet.has(k)) {
        outputKeySet.add(k);
        outputKeyOrder.push(k);
      }
    }
  }

  // Only include fixed params that actually vary across rows (or include the first param always)
  const activeParamCols = paramNames.filter((name, idx) => {
    if (idx === 0) return true;
    const vals = new Set(
      orderedRuns.map(r => canonicalParamValue(r.params?.[name] ?? ""))
    );
    return vals.size > 1;
  });

  const fixedContext = paramNames
    .filter(name => !activeParamCols.includes(name))
    .map(name => {
      const val = orderedRuns[0]?.params?.[name];
      return val !== undefined && val !== ""
        ? `${name}=${formatCompactValue(val)}`
        : null;
    })
    .filter(Boolean)
    .join(" · ");

  const allKeys = [...activeParamCols, ...outputKeyOrder];

  const rows: TableViewSpec["rows"] = orderedRuns.map((r, idx) => {
    const parsed = parsedByRun[idx];
    const cells: Record<string, string | number | boolean | null> = {};
    for (const k of activeParamCols) {
      cells[k] = formatCellValue(r.params?.[k] ?? parsed[k] ?? null);
    }
    for (const k of outputKeyOrder) {
      cells[k] = formatCellValue(parsed[k]);
    }
    return {
      id: r.id,
      cells,
      evidenceIds: r.evidenceIds,
      claimIds: r.claimIds,
    };
  });

  const columns: TableViewSpec["columns"] = allKeys.map(key => {
    const nonNull = rows
      .map(r => r.cells[key])
      .filter(v => v !== null && v !== undefined);
    const isNumeric =
      nonNull.length > 0 && nonNull.every(v => typeof v === "number");
    return {
      key,
      label: humanizeKey(key),
      numeric: isNumeric,
    };
  });

  return {
    slug: `sweep-${slugify(script.name)}`,
    title: `${script.name} — Sweep`,
    description: `Deterministic QuickJS protocol across ${rows.length} candidate${rows.length !== 1 ? "s" : ""}${fixedContext ? ` (${fixedContext})` : ""}. Zero LLM tokens; every row links directly to its hashed evidence and certified claim.`,
    spec: { columns, rows },
  };
}

function ProtocolCard({
  script,
  runs,
  isRunningGlobal,
  onRun,
  onPublishSweepTable,
  onOpenNotebook,
  onForkToScratchpad,
  focusEvidence,
  focusClaim,
}: {
  script: ScriptRecord;
  runs: ScriptRunRecord[];
  isRunningGlobal: boolean;
  onRun: (
    scriptId: string,
    sourceTs: string,
    params: Record<string, unknown>
  ) => Promise<{ ok: boolean; error?: string; run?: ScriptRunRecord }>;
  onPublishSweepTable: (
    script: ScriptRecord,
    runs: ScriptRunRecord[]
  ) => Promise<number>;
  onOpenNotebook: () => void;
  onForkToScratchpad: (script: ScriptRecord, runs: ScriptRunRecord[]) => void;
  focusEvidence: (id: number, span?: null) => void;
  focusClaim: (id: number, jumpToEvidence?: boolean) => void;
}) {
  const paramMeta = useMemo(() => {
    const map = new Map<string, { text: string; isStructured: boolean }>();
    for (const p of script.params) {
      const resolved = resolveParamDefaultValue(p, runs);
      map.set(p.name, formatParamForInput(resolved));
    }
    return map;
  }, [script.params, runs]);

  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const p of script.params) {
      init[p.name] = paramMeta.get(p.name)?.text ?? "";
    }
    return init;
  });
  const [showCode, setShowCode] = useState(false);
  const [sweepMode, setSweepMode] = useState(false);
  const [sweepParam, setSweepParam] = useState<string>(
    () =>
      script.params.find(p => !paramMeta.get(p.name)?.isStructured)?.name ??
      script.params[0]?.name ??
      ""
  );
  const [sweepText, setSweepText] = useState("");
  const [autoPublish, setAutoPublish] = useState(true);
  const [runningSelf, setRunningSelf] = useState(false);
  const [sweepProgress, setSweepProgress] = useState<{
    index: number;
    total: number;
    current: string;
  } | null>(null);
  const cancelSweepRef = useRef(false);
  const [publishingTable, setPublishingTable] = useState(false);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
    publishedToNotebook?: boolean;
  } | null>(null);

  useEffect(() => {
    setValues(prev => {
      const next: Record<string, string> = {};
      for (const p of script.params) {
        const existing = prev[p.name];
        const fallback = paramMeta.get(p.name)?.text ?? "";
        next[p.name] =
          existing === undefined ||
          (existing === "" && fallback !== "") ||
          isCorruptedObjectDefault(existing)
            ? fallback
            : existing;
      }
      return next;
    });
    if (script.params.length > 0 && !script.params.some(p => p.name === sweepParam)) {
      setSweepParam(
        script.params.find(p => !paramMeta.get(p.name)?.isStructured)?.name ??
          script.params[0].name
      );
    }
  }, [script.id, script.params, paramMeta, sweepParam]);

  const isSweepParamStructured = Boolean(paramMeta.get(sweepParam)?.isStructured);

  const sweepItems = useMemo(() => {
    if (!isSweepParamStructured) return parseSweepItems(sweepText);
    const trimmed = sweepText.trim();
    if (!trimmed) return [];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map(el => JSON.stringify(el));
      }
      if (parsed !== null && typeof parsed === "object") {
        return [JSON.stringify(parsed)];
      }
    } catch {
      // Fall back to one JSON value per non-empty line
    }
    return trimmed
      .split(/\n+/)
      .map(line => line.trim())
      .filter(Boolean);
  }, [sweepText, isSweepParamStructured]);
  const successfulRuns = useMemo(
    () => runs.filter(r => r.status === "success"),
    [runs]
  );

  const buildTypedParams = (
    override?: { name: string; value: unknown }
  ): { ok: true; params: Record<string, unknown> } | { ok: false; error: string } => {
    const parsedParams: Record<string, unknown> = {};
    for (const p of script.params) {
      if (override && p.name === override.name) {
        parsedParams[p.name] = override.value;
        continue;
      }
      const res = parseParamInputValue(
        p.name,
        values[p.name] ?? "",
        Boolean(paramMeta.get(p.name)?.isStructured)
      );
      if (!res.ok) return res;
      parsedParams[p.name] = res.value;
    }
    return { ok: true, params: parsedParams };
  };

  const handleSingleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = buildTypedParams();
    if (!parsed.ok) {
      setFeedback({ ok: false, message: parsed.error });
      return;
    }
    setRunningSelf(true);
    setFeedback(null);
    const res = await onRun(script.id, script.sourceTs, parsed.params);
    setRunningSelf(false);
    if (!res.ok) {
      setFeedback({ ok: false, message: res.error || "Run failed" });
    } else {
      setFeedback({ ok: true, message: "Completed — added to ledger." });
    }
  };

  const handleSweepRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sweepParam || sweepItems.length === 0) {
      setFeedback({
        ok: false,
        message: isSweepParamStructured
          ? `Enter a JSON array or one JSON value per line for "${sweepParam}".`
          : `Enter one or more comma-separated values for "${sweepParam}".`,
      });
      return;
    }

    const parsedSweepValues: Array<{ label: string; value: unknown }> = [];
    for (const rawItem of sweepItems) {
      if (isSweepParamStructured) {
        const res = parseParamInputValue(sweepParam, rawItem, true);
        if (!res.ok) {
          setFeedback({ ok: false, message: res.error });
          return;
        }
        parsedSweepValues.push({
          label: formatCompactValue(res.value),
          value: res.value,
        });
      } else {
        parsedSweepValues.push({ label: rawItem, value: rawItem });
      }
    }

    const baseCheck = buildTypedParams({
      name: sweepParam,
      value: parsedSweepValues[0].value,
    });
    if (!baseCheck.ok) {
      setFeedback({ ok: false, message: baseCheck.error });
      return;
    }

    cancelSweepRef.current = false;
    setRunningSelf(true);
    setFeedback(null);

    let okCount = 0;
    let failCount = 0;
    const collectedNewRuns: ScriptRunRecord[] = [];

    for (let i = 0; i < parsedSweepValues.length; i++) {
      if (cancelSweepRef.current) break;
      const item = parsedSweepValues[i];
      setSweepProgress({
        index: i + 1,
        total: parsedSweepValues.length,
        current: item.label,
      });
      const built = buildTypedParams({ name: sweepParam, value: item.value });
      if (!built.ok) {
        failCount++;
        continue;
      }
      const res = await onRun(script.id, script.sourceTs, built.params);
      if (res.ok && res.run) {
        okCount++;
        collectedNewRuns.push(res.run);
      } else {
        failCount++;
      }
    }

    setSweepProgress(null);

    let publishedRows = 0;
    if (autoPublish && okCount > 0) {
      // Combine newest runs with existing runs for this script
      const latestSnapRuns =
        useWorkspaceStore
          .getState()
          .snapshot?.scriptRuns.filter(r => r.scriptId === script.id) ?? [];
      const merged =
        latestSnapRuns.length > 0
          ? latestSnapRuns
          : [...collectedNewRuns.reverse(), ...runs];
      publishedRows = await onPublishSweepTable(script, merged);
    }

    setRunningSelf(false);
    const cancelledNote = cancelSweepRef.current ? " (stopped early)" : "";
    if (okCount === 0) {
      setFeedback({
        ok: false,
        message: `Sweep finished with ${failCount} error${failCount !== 1 ? "s" : ""}${cancelledNote}.`,
      });
    } else {
      setFeedback({
        ok: true,
        message:
          `Sweep complete: ${okCount}/${sweepItems.length} succeeded${failCount > 0 ? ` (${failCount} failed)` : ""}${cancelledNote}` +
          (publishedRows > 0
            ? ` · Published ${publishedRows} rows to Notebook.`
            : "."),
        publishedToNotebook: publishedRows > 0,
      });
    }
  };

  const handlePublishExisting = async () => {
    setPublishingTable(true);
    setFeedback(null);
    const count = await onPublishSweepTable(script, runs);
    setPublishingTable(false);
    if (count > 0) {
      setFeedback({
        ok: true,
        message: `Published ${count} row${count !== 1 ? "s" : ""} to Notebook table.`,
        publishedToNotebook: true,
      });
    }
  };

  const paramKeys = useMemo(
    () => new Set(script.params.map(p => p.name)),
    [script.params]
  );

  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 overflow-hidden">
      <form
        onSubmit={sweepMode ? handleSweepRun : handleSingleRun}
        className="p-4 space-y-3.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {script.name}
              </h3>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                QuickJS
              </span>
            </div>
            {script.description && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {script.description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {script.params.length > 0 && (
              <button
                type="button"
                disabled={runningSelf}
                onClick={() => setSweepMode(v => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-medium border transition-colors ${
                  sweepMode
                    ? "border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300"
                    : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                }`}
                title="Run this protocol across a list of values and auto-publish a Notebook comparison table"
              >
                <ListChecks size={12} />
                Sweep
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCode(v => !v)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              {showCode ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              Code
            </button>
            {sweepProgress ? (
              <button
                type="button"
                onClick={() => {
                  cancelSweepRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 transition-colors"
              >
                <Square size={10} />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={isRunningGlobal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 disabled:opacity-50 transition-colors"
              >
                {runningSelf ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Play size={12} />
                )}
                {sweepMode
                  ? `Run Sweep${sweepItems.length > 0 ? ` (${sweepItems.length})` : ""}`
                  : "Run"}
              </button>
            )}
          </div>
        </div>

        {/* Single-run parameter form */}
        {!sweepMode && script.params.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {script.params.map(p => {
              const isStructured = Boolean(paramMeta.get(p.name)?.isStructured);
              const safePlaceholder = isCorruptedObjectDefault(p.defaultValue)
                ? p.description || p.name
                : p.defaultValue || p.description || p.name;
              return (
                <label
                  key={p.name}
                  className={`block space-y-1 ${isStructured ? "sm:col-span-3" : ""}`}
                >
                  <span className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                    <span>{p.name}</span>
                    {isStructured && (
                      <span className="px-1 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800 text-[9px] font-mono normal-case text-zinc-500 dark:text-zinc-400">
                        JSON
                      </span>
                    )}
                  </span>
                  {isStructured ? (
                    <textarea
                      value={values[p.name] ?? ""}
                      onChange={e =>
                        setValues(prev => ({
                          ...prev,
                          [p.name]: e.target.value,
                        }))
                      }
                      rows={4}
                      spellCheck={false}
                      placeholder={p.description || p.name}
                      className="w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-950 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
                    />
                  ) : (
                    <input
                      type="text"
                      value={values[p.name] ?? ""}
                      onChange={e =>
                        setValues(prev => ({
                          ...prev,
                          [p.name]: e.target.value,
                        }))
                      }
                      placeholder={safePlaceholder}
                      className="w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
                    />
                  )}
                </label>
              );
            })}
          </div>
        )}

        {/* Batch Sweep form */}
        {sweepMode && script.params.length > 0 && (
          <div className="rounded-lg border border-teal-200/80 dark:border-teal-900/70 bg-teal-50/35 dark:bg-teal-950/20 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[11px]">
                <span className="font-medium text-zinc-600 dark:text-zinc-300">
                  Sweep parameter:
                </span>
                <select
                  value={sweepParam}
                  onChange={e => setSweepParam(e.target.value)}
                  disabled={runningSelf}
                  className="rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-0.5 text-xs font-mono text-zinc-800 dark:text-zinc-200"
                >
                  {script.params.map(p => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoPublish}
                  onChange={e => setAutoPublish(e.target.checked)}
                  disabled={runningSelf}
                  className="rounded border-zinc-300 text-teal-600 focus:ring-teal-500"
                />
                Auto-publish Notebook table
              </label>
            </div>

            <div className="space-y-1.5">
              <textarea
                value={sweepText}
                onChange={e => setSweepText(e.target.value)}
                disabled={runningSelf}
                rows={isSweepParamStructured ? 3 : 2}
                spellCheck={!isSweepParamStructured}
                placeholder={
                  isSweepParamStructured
                    ? `Paste a JSON array or one JSON value per line for ${sweepParam}…`
                    : `Type or paste comma- or newline-separated ${sweepParam} values…`
                }
                className={`w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 ${
                  isSweepParamStructured ? "font-mono text-[11px]" : ""
                }`}
              />
              {sweepItems.length > 0 ? (
                <div className="flex items-center gap-1 flex-wrap pt-0.5">
                  {sweepItems.map((item, idx) => {
                    let chipLabel = item;
                    if (isSweepParamStructured) {
                      try {
                        chipLabel = formatCompactValue(JSON.parse(item));
                      } catch {
                        chipLabel = item.slice(0, 40);
                      }
                    }
                    return (
                      <span
                        key={`${idx}-${chipLabel}`}
                        title={item}
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white dark:bg-zinc-900 border border-teal-200 dark:border-teal-900 text-teal-800 dark:text-teal-300 max-w-[220px] truncate"
                      >
                        {chipLabel}
                      </span>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                  <span>Enter values above, or</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSweepText(
                        sweepParam === "drug"
                          ? "enzalutamide, bicalutamide, darolutamide, proxalutamide, camostat"
                          : values[sweepParam] || ""
                      )
                    }
                    className="text-teal-700 dark:text-teal-300 font-medium hover:underline"
                  >
                    {sweepParam === "drug"
                      ? "fill example list (5 drugs)"
                      : isSweepParamStructured
                        ? `use current ${sweepParam} JSON`
                        : `use "${values[sweepParam] || sweepParam}"`}
                  </button>
                </div>
              )}
            </div>

            {script.params.length > 1 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-teal-200/60 dark:border-teal-900/50">
                {script.params
                  .filter(p => p.name !== sweepParam)
                  .map(p => {
                    const isFixedStructured = Boolean(
                      paramMeta.get(p.name)?.isStructured
                    );
                    return (
                      <label
                        key={p.name}
                        className={`block space-y-1 ${isFixedStructured ? "sm:col-span-2" : ""}`}
                      >
                        <span className="block text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                          Fixed · {p.name}
                        </span>
                        {isFixedStructured ? (
                          <textarea
                            value={values[p.name] ?? ""}
                            disabled={runningSelf}
                            rows={2}
                            spellCheck={false}
                            onChange={e =>
                              setValues(prev => ({
                                ...prev,
                                [p.name]: e.target.value,
                              }))
                            }
                            className="w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1 font-mono text-[11px] text-zinc-900 dark:text-zinc-100"
                          />
                        ) : (
                          <input
                            type="text"
                            value={values[p.name] ?? ""}
                            disabled={runningSelf}
                            onChange={e =>
                              setValues(prev => ({
                                ...prev,
                                [p.name]: e.target.value,
                              }))
                            }
                            className="w-full rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1 text-xs text-zinc-900 dark:text-zinc-100"
                          />
                        )}
                      </label>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        {/* Live Sweep Progress */}
        {sweepProgress && (
          <div className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/70 text-[11px] text-teal-800 dark:text-teal-200">
            <Loader2 size={12} className="animate-spin shrink-0" />
            <span>
              Running{" "}
              <strong className="font-mono">
                {sweepProgress.index}/{sweepProgress.total}
              </strong>
              : <span className="font-medium">{sweepProgress.current}</span>…
            </span>
          </div>
        )}

        {feedback && (
          <div
            className={`flex items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded-md border ${
              feedback.ok
                ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                : "bg-red-500/10 border-red-500/20 text-red-700 dark:text-red-300"
            }`}
          >
            <span>{feedback.message}</span>
            {feedback.publishedToNotebook && (
              <button
                type="button"
                onClick={onOpenNotebook}
                className="inline-flex items-center gap-1 font-semibold hover:underline shrink-0"
              >
                Open Notebook
                <ArrowUpRight size={12} />
              </button>
            )}
          </div>
        )}
      </form>

      {showCode && (
        <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-950 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
              TypeScript · QuickJS-WASM
            </span>
            <button
              type="button"
              onClick={() => onForkToScratchpad(script, runs)}
              className="text-[11px] text-teal-400 hover:text-teal-300 font-medium"
            >
              Open in Scratchpad
            </button>
          </div>
          <pre className="text-[11px] font-mono text-zinc-200 leading-relaxed overflow-x-auto max-h-72">
            {script.sourceTs}
          </pre>
        </div>
      )}

      {runs.length > 0 && (
        <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950/40">
          <div className="px-4 py-1.5 border-b border-zinc-200/70 dark:border-zinc-800/70 flex items-center justify-between text-[10px]">
            <span className="font-semibold uppercase tracking-wider text-zinc-400">
              Runs ({runs.length})
            </span>
            {successfulRuns.length > 0 && (
              <button
                type="button"
                disabled={publishingTable || runningSelf}
                onClick={handlePublishExisting}
                className="inline-flex items-center gap-1 text-zinc-500 hover:text-teal-700 dark:hover:text-teal-300 font-medium disabled:opacity-50"
                title="Publish or refresh a sortable comparison table in the Notebook tab from these runs"
              >
                <Table2 size={11} />
                {publishingTable ? "Publishing…" : "Publish Table to Notebook"}
              </button>
            )}
          </div>
          <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
            {runs.map(r => {
              const parsed = safeParseOutput(r.outputJson);
              const summaryPairs = parsed
                ? formatSummaryPairs(parsed, paramKeys)
                : [];
              const paramEntries = Object.entries(r.params || {});

              return (
                <div key={r.id} className="px-4 py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      {r.status === "success" ? (
                        <CheckCircle2
                          size={13}
                          className="text-emerald-500 shrink-0"
                        />
                      ) : (
                        <XCircle size={13} className="text-red-500 shrink-0" />
                      )}
                      {paramEntries.length > 0 ? (
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          {paramEntries.map(([k, v]) => {
                            const formatted = formatCompactValue(v);
                            const fullTitle =
                              typeof v === "object" && v !== null
                                ? JSON.stringify(v, null, 2)
                                : String(v ?? "");
                            return (
                              <span
                                key={k}
                                title={fullTitle}
                                className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 max-w-full"
                              >
                                <span className="text-zinc-400 shrink-0">
                                  {k}:
                                </span>
                                <span className="font-medium truncate max-w-[280px]">
                                  {formatted}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-[11px] text-zinc-500">Run</span>
                      )}
                      <span className="text-[10px] font-mono text-zinc-400">
                        {r.durationMs}ms
                      </span>
                    </div>

                    <div className="flex items-center gap-1 flex-wrap">
                      {r.claimIds.map(id => (
                        <button
                          key={`c-${id}`}
                          type="button"
                          onClick={() => focusClaim(id, false)}
                          className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-semibold hover:bg-sky-500/25"
                        >
                          C{id + 1}
                        </button>
                      ))}
                      {r.evidenceIds.map(id => (
                        <button
                          key={`e-${id}`}
                          type="button"
                          onClick={() => focusEvidence(id, null)}
                          className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-semibold hover:bg-emerald-500/25"
                        >
                          E{id + 1}
                        </button>
                      ))}
                    </div>
                  </div>

                  {r.error && (
                    <div className="text-[11px] font-mono text-red-600 dark:text-red-400">
                      {r.error}
                    </div>
                  )}

                  {summaryPairs.length > 0 ? (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-600 dark:text-zinc-400 pl-5">
                      {summaryPairs.map(([k, v]) => (
                        <span key={k}>
                          <span className="text-zinc-400">{k}: </span>
                          <span className="font-mono text-zinc-800 dark:text-zinc-200">
                            {v}
                          </span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    r.outputJson && (
                      <pre className="text-[10px] font-mono text-zinc-600 dark:text-zinc-400 bg-white dark:bg-zinc-950 rounded p-2 overflow-x-auto max-h-24 ml-5">
                        {r.outputJson}
                      </pre>
                    )
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ScriptsTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const isRunning = useWorkspaceStore(s => s.isRunningScript);
  const runScript = useWorkspaceStore(s => s.runScript);
  const saveScript = useWorkspaceStore(s => s.saveScript);
  const publishView = useWorkspaceStore(s => s.publishView);
  const setWorkbenchTab = useWorkspaceStore(s => s.setWorkbenchTab);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);

  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    DEFAULT_PROTOCOL_TEMPLATE.id
  );
  const [addingTemplateId, setAddingTemplateId] = useState<string | null>(null);
  const [sourceTs, setSourceTs] = useState(STARTER_SCRIPT);
  const [paramsText, setParamsText] = useState(() =>
    JSON.stringify(DEFAULT_PROTOCOL_TEMPLATE.defaultParams, null, 2)
  );
  const [scriptName, setScriptName] = useState("");
  const [scriptDescription, setScriptDescription] = useState("");
  const [runFeedback, setRunFeedback] = useState<string | null>(null);

  if (!snapshot) return null;

  const existingScriptNames = new Set(
    snapshot.scripts.map(s => s.name.trim().toLowerCase())
  );

  const handleLoadTemplateToScratchpad = (tpl: ProtocolTemplate) => {
    setSelectedTemplateId(tpl.id);
    setSourceTs(tpl.sourceTs);
    setParamsText(JSON.stringify(tpl.defaultParams, null, 2));
    setScriptName(tpl.name);
    setScriptDescription(tpl.description);
    setRunFeedback(`Loaded "${tpl.name}" template into scratchpad.`);
    setScratchpadOpen(true);
  };

  const handleAddTemplate = async (tpl: ProtocolTemplate) => {
    setAddingTemplateId(tpl.id);
    try {
      await saveScript(templateToSavePayload(tpl));
      setTemplatesOpen(false);
    } finally {
      setAddingTemplateId(null);
    }
  };

  const savedScriptIds = new Set(snapshot.scripts.map(s => s.id));
  const runsByScriptId = new Map<string, ScriptRunRecord[]>();
  const adhocRuns: ScriptRunRecord[] = [];
  for (const r of snapshot.scriptRuns) {
    if (r.scriptId && savedScriptIds.has(r.scriptId)) {
      const list = runsByScriptId.get(r.scriptId) ?? [];
      list.push(r);
      runsByScriptId.set(r.scriptId, list);
    } else {
      adhocRuns.push(r);
    }
  }

  const hasValidMcpEvidence = snapshot.evidence.some(
    e =>
      e.status === "valid" &&
      e.meta.runtime === "mcp" &&
      (e.toolClass === "observation" || e.toolClass === "literature")
  );

  const handlePublishSweepTable = async (
    script: ScriptRecord,
    runs: ScriptRunRecord[]
  ): Promise<number> => {
    const view = buildSweepTableView(script, runs);
    if (!view) return 0;
    await publishView({
      slug: view.slug,
      kind: "table",
      title: view.title,
      description: view.description,
      spec: view.spec,
    });
    return view.spec.rows.length;
  };

  const parseParams = (): Record<string, unknown> | null => {
    try {
      return JSON.parse(paramsText || "{}");
    } catch (err) {
      setRunFeedback(`Invalid params JSON: ${(err as Error).message}`);
      return null;
    }
  };

  const handleRunScratchpad = async () => {
    const params = parseParams();
    if (!params) return;
    setRunFeedback(null);
    const res = await runScript({ sourceTs, params });
    if (!res.ok) {
      setRunFeedback(`Error: ${res.error}`);
    } else {
      setRunFeedback("Script completed — evidence & claims added to ledger.");
    }
  };

  const handleSaveScratchpad = async () => {
    if (!scriptName.trim()) {
      setRunFeedback("Enter a protocol name to save.");
      return;
    }
    const params = parseParams();
    if (!params) return;
    await saveScript({
      name: scriptName.trim(),
      description:
        scriptDescription.trim() ||
        "Parameterized Epistemic Code-Mode protocol",
      params: Object.keys(params).map(k => ({
        name: k,
        description: k,
        defaultValue: serializeParamDefault(params[k]),
      })),
      sourceTs,
    });
    setRunFeedback(`Saved "${scriptName.trim()}".`);
    setScriptName("");
    setScriptDescription("");
  };

  const handleForkToScratchpad = (
    sc: ScriptRecord,
    scriptRuns: ScriptRunRecord[]
  ) => {
    setSourceTs(sc.sourceTs);
    const defaults: Record<string, unknown> = {};
    for (const p of sc.params) {
      defaults[p.name] = resolveParamDefaultValue(p, scriptRuns);
    }
    setParamsText(JSON.stringify(defaults, null, 2));
    setScriptName(`${sc.name} (copy)`);
    setScriptDescription(sc.description || "");
    setScratchpadOpen(true);
  };

  return (
    <div className="h-full overflow-y-auto px-5 py-5">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Saved Protocols (Primary) */}
        {snapshot.scripts.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Protocols ({snapshot.scripts.length})
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-zinc-400 hidden sm:inline">
                  Deterministic replay & batch sweeps · zero LLM drift
                </span>
                <button
                  type="button"
                  onClick={() => setTemplatesOpen(v => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                    templatesOpen
                      ? "border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300"
                      : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  }`}
                >
                  <BookTemplate size={12} />
                  Starter Templates
                  {templatesOpen ? (
                    <ChevronDown size={11} />
                  ) : (
                    <ChevronRight size={11} />
                  )}
                </button>
              </div>
            </div>

            {templatesOpen && (
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                    Add a Starter Protocol Template
                  </span>
                  <span className="text-[10px] text-zinc-400">
                    Uses connected biomedical MCP servers · customizable in scratchpad
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {PROTOCOL_TEMPLATES.map(tpl => {
                    const alreadyAdded = existingScriptNames.has(
                      tpl.name.trim().toLowerCase()
                    );
                    const isAdding = addingTemplateId === tpl.id;
                    const serverBadges = Array.from(
                      new Set(tpl.tools.map(toolServerBadge))
                    );
                    return (
                      <div
                        key={tpl.id}
                        className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 flex flex-col justify-between gap-2.5"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                              {tpl.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 shrink-0">
                              {tpl.category}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                            {tpl.description}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
                          <div className="flex items-center gap-1 flex-wrap">
                            {serverBadges.map(srv => (
                              <span
                                key={srv}
                                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-100/80 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400"
                              >
                                {srv}
                              </span>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleLoadTemplateToScratchpad(tpl)}
                              className="px-2 py-1 rounded text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                            >
                              Customize
                            </button>
                            <button
                              type="button"
                              disabled={isAdding || alreadyAdded}
                              onClick={() => handleAddTemplate(tpl)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-600 text-white text-[11px] font-medium hover:bg-teal-700 disabled:opacity-50 transition-colors"
                            >
                              {isAdding ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : alreadyAdded ? (
                                <Check size={11} />
                              ) : (
                                <Plus size={11} />
                              )}
                              {alreadyAdded ? "Added" : "Add"}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {snapshot.scripts.map(sc => (
              <ProtocolCard
                key={sc.id}
                script={sc}
                runs={runsByScriptId.get(sc.id) ?? []}
                isRunningGlobal={isRunning}
                onRun={(scriptId, src, params) =>
                  runScript({ scriptId, sourceTs: src, params })
                }
                onPublishSweepTable={handlePublishSweepTable}
                onOpenNotebook={() => setWorkbenchTab("canvas")}
                onForkToScratchpad={handleForkToScratchpad}
                focusEvidence={focusEvidence}
                focusClaim={focusClaim}
              />
            ))}
          </section>
        ) : (
          <section className="space-y-4">
            <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/30 p-6 text-center space-y-3">
              <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                <Code2 size={16} />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                  No saved protocols yet
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Add a starter protocol below, or ask your AI agent to save a
                  custom protocol via{" "}
                  <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800">
                    charmdec_run_script
                  </code>{" "}
                  so you can sweep new drugs or genes with one click.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                {hasValidMcpEvidence && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceTs(generateScriptFromEvidence(snapshot.evidence));
                      setParamsText("{}");
                      setRunFeedback(
                        "Generated replay script from valid MCP calls in this workspace."
                      );
                      setScratchpadOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  >
                    <Sparkles size={12} className="text-teal-500" />
                    Generate Replay from Workspace
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setScratchpadOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <Terminal size={12} />
                  Open Scratchpad
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Starter Protocol Templates
                </span>
                <span className="text-[11px] text-zinc-400">
                  1-click add or customize in QuickJS-WASM
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {PROTOCOL_TEMPLATES.map(tpl => {
                  const isAdding = addingTemplateId === tpl.id;
                  const serverBadges = Array.from(
                    new Set(tpl.tools.map(toolServerBadge))
                  );
                  return (
                    <div
                      key={tpl.id}
                      className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-4 flex flex-col justify-between gap-3 shadow-sm"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                            {tpl.name}
                          </h4>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 shrink-0">
                            {tpl.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                          {tpl.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                        <div className="flex items-center gap-1 flex-wrap">
                          {serverBadges.map(srv => (
                            <span
                              key={srv}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-100/80 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400"
                            >
                              {srv}
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleLoadTemplateToScratchpad(tpl)}
                            className="px-2 py-1 rounded-md text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                          >
                            Customize
                          </button>
                          <button
                            type="button"
                            disabled={isAdding}
                            onClick={() => handleAddTemplate(tpl)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-teal-600 text-white text-[11px] font-medium hover:bg-teal-700 disabled:opacity-50 transition-colors"
                          >
                            {isAdding ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              <Plus size={11} />
                            )}
                            Add Protocol
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* Ad-hoc runs (not linked to a saved protocol) */}
        {adhocRuns.length > 0 && (
          <section className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Ad-hoc Runs ({adhocRuns.length})
            </div>
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
              {adhocRuns.map(r => (
                <div key={r.id} className="px-4 py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      {r.status === "success" ? (
                        <CheckCircle2 size={13} className="text-emerald-500" />
                      ) : (
                        <XCircle size={13} className="text-red-500" />
                      )}
                      <span className="font-mono text-[11px] text-zinc-500">
                        {r.durationMs}ms
                      </span>
                      {Object.keys(r.params || {}).length > 0 && (
                        <span className="font-mono text-[10px] text-zinc-400">
                          {JSON.stringify(r.params)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 flex-wrap">
                      {r.claimIds.map(id => (
                        <button
                          key={`c-${id}`}
                          type="button"
                          onClick={() => focusClaim(id, false)}
                          className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono text-[10px] font-semibold"
                        >
                          C{id + 1}
                        </button>
                      ))}
                      {r.evidenceIds.map(id => (
                        <button
                          key={`e-${id}`}
                          type="button"
                          onClick={() => focusEvidence(id, null)}
                          className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-semibold"
                        >
                          E{id + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                  {r.error && (
                    <div className="text-[11px] font-mono text-red-500">
                      {r.error}
                    </div>
                  )}
                  {r.outputJson && (
                    <pre className="text-[10px] font-mono text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-950 rounded p-2 overflow-x-auto max-h-24">
                      {r.outputJson}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Collapsible Custom Script Scratchpad */}
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 overflow-hidden">
          <button
            type="button"
            onClick={() => setScratchpadOpen(v => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              {scratchpadOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
              <Terminal size={13} className="text-zinc-400" />
              Custom Script Scratchpad
            </span>
            <span className="text-[10px] font-mono text-zinc-400">
              QuickJS-WASM
            </span>
          </button>

          {scratchpadOpen && (
            <div className="border-t border-zinc-200 dark:border-zinc-800 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <label
                    htmlFor="scratchpad-template-select"
                    className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                  >
                    Template
                  </label>
                  <select
                    id="scratchpad-template-select"
                    value={selectedTemplateId}
                    onChange={e => {
                      const tpl = findProtocolTemplateById(e.target.value);
                      if (tpl) handleLoadTemplateToScratchpad(tpl);
                    }}
                    className="rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-xs text-zinc-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
                  >
                    {PROTOCOL_TEMPLATES.map(tpl => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.category}: {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {hasValidMcpEvidence && (
                    <button
                      type="button"
                      onClick={() => {
                        setSourceTs(generateScriptFromEvidence(snapshot.evidence));
                        setParamsText("{}");
                        setRunFeedback(
                          "Generated replay script from valid MCP calls in this workspace."
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800"
                    >
                      <Sparkles size={12} className="text-teal-500" />
                      Generate from Workspace
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={handleRunScratchpad}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-teal-600 text-white font-medium hover:bg-teal-700 disabled:opacity-50"
                  >
                    {isRunning ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Play size={12} />
                    )}
                    Run Script
                  </button>
                </div>
              </div>

              <textarea
                value={sourceTs}
                onChange={e => setSourceTs(e.target.value)}
                rows={13}
                spellCheck={false}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-950 text-zinc-100 p-2.5 font-mono text-[11px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                    Parameters (JSON)
                  </label>
                  <textarea
                    value={paramsText}
                    onChange={e => setParamsText(e.target.value)}
                    rows={3}
                    spellCheck={false}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-2 font-mono text-[11px]"
                  />
                </div>

                <div className="flex flex-col justify-end gap-1.5">
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Save as Protocol
                  </label>
                  <input
                    value={scriptDescription}
                    onChange={e => setScriptDescription(e.target.value)}
                    placeholder="Short description (optional)"
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1.5 text-xs"
                  />
                  <div className="flex gap-1.5">
                    <input
                      value={scriptName}
                      onChange={e => setScriptName(e.target.value)}
                      placeholder="e.g. Drug-Target Audit"
                      className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleSaveScratchpad}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-medium"
                    >
                      <Save size={12} />
                      Save
                    </button>
                  </div>
                </div>
              </div>

              {runFeedback && (
                <div className="rounded-md px-2.5 py-1.5 bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[11px]">
                  {runFeedback}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
