import { useState } from "react";
import { Play, Save, Sparkles, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import type { HydratedEvidence } from "../../types.ts";

const STARTER_SCRIPT = `export async function run(ctx: any, params: { drug: string; gene: string }) {
  // 1. OBSERVE + DECLARE in parallel across connected MCP servers
  const [drugInfo, papers] = await Promise.all([
    ctx.observe("chembl__get-drug-details", {
      drug_identifier: params.drug,
      include_activities: true,
    }),
    ctx.declare("pubmed__search", {
      terms: [
        { term: params.drug },
        { term: params.gene, operator: "AND" },
      ],
    }),
  ]);

  // 2. DERIVE: pure capability-free QuickJS isolate (only explicit inputs allowed)
  const summary = await ctx.derive(
    "summarize-drug-gene",
    { drugInfo, papers },
    ({ drugInfo, papers }) => {
      const dText = String(drugInfo || "");
      const pText = String(papers || "");
      const chemblMatch = dText.match(/\\*\\*ChEMBL ID\\*\\*:\\s*(\\S+)/);
      const mechMatch = dText.match(/\\*\\*Mechanism\\*\\*:\\s*([^\\n]+)/);
      const pmids = Array.from(
        new Set(
          (pText.match(/\\*\\*PMID:\\*\\*\\s*(\\d+)/g) || []).map((m: string) =>
            m.replace(/\\*\\*PMID:\\*\\*\\s*/, "PMID:")
          )
        )
      );
      return {
        chemblId: chemblMatch ? chemblMatch[1] : "unknown",
        mechanism: mechMatch ? mechMatch[1].trim() : "unknown",
        pmidCount: pmids.length,
        topPmids: pmids.slice(0, 5),
      };
    }
  );

  // 3. CLAIM: register a mechanically verified derived claim via JSONPath anchor
  const c1 = await ctx.claim({
    kind: "derived",
    statement: \`\${params.drug} (\${summary.value.chemblId}, \${summary.value.mechanism}) has \${summary.value.pmidCount} PubMed articles co-mentioning \${params.gene}.\`,
    evidence: summary,
    anchor: {
      type: "jsonpath",
      path: "$.chemblId",
      expected: summary.value.chemblId,
    },
    sourceIds: summary.value.topPmids,
  });

  return { ...summary.value, claim: c1.label };
}
`;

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

export default function ScriptsTab() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const isRunning = useWorkspaceStore(s => s.isRunningScript);
  const runScript = useWorkspaceStore(s => s.runScript);
  const saveScript = useWorkspaceStore(s => s.saveScript);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);

  const [sourceTs, setSourceTs] = useState(STARTER_SCRIPT);
  const [paramsText, setParamsText] = useState(
    '{\n  "drug": "enzalutamide",\n  "gene": "TMPRSS2"\n}'
  );
  const [scriptName, setScriptName] = useState("");
  const [runFeedback, setRunFeedback] = useState<string | null>(null);

  if (!snapshot) return null;

  const parseParams = (): Record<string, unknown> | null => {
    try {
      return JSON.parse(paramsText || "{}");
    } catch (err) {
      setRunFeedback(`Invalid params JSON: ${(err as Error).message}`);
      return null;
    }
  };

  const handleRun = async () => {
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

  const handleSave = async () => {
    if (!scriptName.trim()) {
      setRunFeedback("Enter a script name to save.");
      return;
    }
    const params = parseParams();
    if (!params) return;
    await saveScript({
      name: scriptName.trim(),
      description: "Saved Epistemic Code-Mode script",
      params: Object.keys(params).map(k => ({
        name: k,
        description: k,
        defaultValue: String(params[k]),
      })),
      sourceTs,
    });
    setRunFeedback(`Saved "${scriptName.trim()}".`);
    setScriptName("");
  };

  return (
    <div className="h-full overflow-y-auto p-3.5 space-y-4 text-xs">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="font-semibold text-zinc-700 dark:text-zinc-200">
            Epistemic Code-Mode Editor (QuickJS-WASM)
          </div>
          <div className="flex items-center gap-1.5">
            {snapshot.evidence.some(
              e => e.status === "valid" && e.meta.runtime === "mcp"
            ) && (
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
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-teal-600 text-white font-medium hover:bg-teal-700 disabled:opacity-50"
            >
              {isRunning ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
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

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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
              Save to Workspace Deck
            </label>
            <div className="flex gap-1.5">
              <input
                value={scriptName}
                onChange={e => setScriptName(e.target.value)}
                placeholder="e.g. normalize-and-rank"
                className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleSave}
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

      {/* Saved scripts */}
      {snapshot.scripts.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Saved Scripts ({snapshot.scripts.length})
          </div>
          {snapshot.scripts.map(sc => (
            <div
              key={sc.id}
              className="flex items-center justify-between rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 bg-white dark:bg-zinc-900/60"
            >
              <div>
                <div className="font-medium">{sc.name}</div>
                <div className="text-[10px] text-zinc-400 font-mono">
                  params: {sc.params.map(p => p.name).join(", ") || "none"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSourceTs(sc.sourceTs);
                  const defaults: Record<string, string> = {};
                  for (const p of sc.params) defaults[p.name] = p.defaultValue || "";
                  setParamsText(JSON.stringify(defaults, null, 2));
                }}
                className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 text-[10px] hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                Load
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Script run history */}
      {snapshot.scriptRuns.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Recent Runs ({snapshot.scriptRuns.length})
          </div>
          {snapshot.scriptRuns.map(r => (
            <div
              key={r.id}
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-2 bg-white dark:bg-zinc-900/60 space-y-1"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {r.status === "success" ? (
                    <CheckCircle2 size={12} className="text-emerald-500" />
                  ) : (
                    <XCircle size={12} className="text-red-500" />
                  )}
                  <span className="font-mono text-[10px] text-zinc-500">
                    {r.durationMs}ms
                  </span>
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {r.evidenceIds.map(id => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => focusEvidence(id, null)}
                      className="px-1 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[9px] font-semibold"
                    >
                      E{id + 1}
                    </button>
                  ))}
                  {r.claimIds.map(id => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => focusClaim(id, false)}
                      className="px-1 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono text-[9px] font-semibold"
                    >
                      C{id + 1}
                    </button>
                  ))}
                </div>
              </div>
              {r.error && (
                <div className="text-[10px] text-red-500 font-mono">{r.error}</div>
              )}
              {r.outputJson && (
                <pre className="text-[10px] font-mono text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-950 rounded p-1.5 overflow-x-auto max-h-24">
                  {r.outputJson}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
