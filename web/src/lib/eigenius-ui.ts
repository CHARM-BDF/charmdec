import type { EigeniusPromotionRecord, Settings } from "../types.ts";

/**
 * Derive the Eigenius Notebooks UI URL from the configured Eigenius MCP endpoint
 * (e.g. `https://host/mcp` -> `https://host/notebooks/`), falling back to local dev.
 */
export function eigeniusNotebooksUrl(settings?: Settings | null): string {
  const raw =
    settings?.eigeniusMcpUrl?.trim() ||
    settings?.envStatus?.eigeniusMcpUrl?.trim() ||
    "http://localhost:8080/mcp";
  const base = raw.replace(/\/mcp\/?$/i, "").replace(/\/+$/, "");
  return `${base}/notebooks/`;
}

export interface EigeniusLayerSummary {
  layerId: string;
  branch: string;
  entries: EigeniusPromotionRecord[];
  claimIds: number[];
  evidenceIds: number[];
  workspaceEntries: EigeniusPromotionRecord[];
  verdicts: string[];
  topVerdict?: string;
  latestCreatedAt: string;
  notes?: string;
}

export function isVerifiedVerdict(verdict?: string): boolean {
  if (!verdict) return false;
  const v = verdict.trim().toLowerCase();
  return (
    v === "verified" ||
    v === "holds" ||
    v === "proved" ||
    v === "valid" ||
    v.includes("holds") ||
    v.includes("verified")
  );
}

export function isFailedVerdict(verdict?: string): boolean {
  if (!verdict) return false;
  const v = verdict.trim().toLowerCase();
  return (
    v.includes("fail") ||
    v.includes("refut") ||
    v.includes("reject") ||
    v.includes("violat") ||
    v.includes("inconsistent")
  );
}

export function verdictBadgeStyle(verdict?: string): string {
  if (isVerifiedVerdict(verdict)) {
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800";
  }
  if (isFailedVerdict(verdict)) {
    return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800";
  }
  return "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800";
}

export function formatVerdictLabel(verdict?: string): string {
  if (!verdict) return "Loaded";
  const v = verdict.trim();
  if (!v) return "Loaded";
  const low = v.toLowerCase();
  if (low === "holds") return "Verified · Holds";
  if (low === "verified") return "Verified";
  if (low === "loaded") return "Loaded";
  return v.charAt(0).toUpperCase() + v.slice(1);
}

function verdictRank(verdict?: string): number {
  if (!verdict) return 0;
  if (isFailedVerdict(verdict)) return 3;
  if (isVerifiedVerdict(verdict)) return 2;
  return 1;
}

export function groupPromotionsByLayer(
  promotions: EigeniusPromotionRecord[] | undefined
): EigeniusLayerSummary[] {
  const byLayer = new Map<string, EigeniusPromotionRecord[]>();
  for (const p of promotions || []) {
    const list = byLayer.get(p.layerId) || [];
    list.push(p);
    byLayer.set(p.layerId, list);
  }

  const summaries: EigeniusLayerSummary[] = [];
  for (const [layerId, entries] of byLayer.entries()) {
    const claimSet = new Set<number>();
    const evSet = new Set<number>();
    const workspaceEntries: EigeniusPromotionRecord[] = [];
    const verdictSet = new Set<string>();
    let topVerdict: string | undefined;
    let latestCreatedAt = entries[0]?.createdAt || "";
    let notes: string | undefined;

    for (const e of entries) {
      if (e.targetType === "claim") {
        const n = Number(e.targetId);
        if (Number.isFinite(n)) claimSet.add(n);
      } else if (e.targetType === "evidence") {
        const n = Number(e.targetId);
        if (Number.isFinite(n)) evSet.add(n);
      } else {
        workspaceEntries.push(e);
      }
      if (e.verdict) {
        verdictSet.add(e.verdict);
        if (!topVerdict || verdictRank(e.verdict) > verdictRank(topVerdict)) {
          topVerdict = e.verdict;
        }
      }
      if (e.createdAt > latestCreatedAt) latestCreatedAt = e.createdAt;
      if (!notes && e.notes) notes = e.notes;
    }

    summaries.push({
      layerId,
      branch: entries[0]?.branch || "main",
      entries,
      claimIds: [...claimSet].sort((a, b) => a - b),
      evidenceIds: [...evSet].sort((a, b) => a - b),
      workspaceEntries,
      verdicts: [...verdictSet],
      topVerdict,
      latestCreatedAt,
      notes,
    });
  }

  // Newest layer first
  summaries.sort((a, b) => b.latestCreatedAt.localeCompare(a.latestCreatedAt));
  return summaries;
}

export function buildEigenqlQuery(layer?: EigeniusLayerSummary): string {
  const sampleIri = layer?.entries[0]?.resourceIri || "";
  const isReasoning =
    sampleIri.includes("reasoning") ||
    layer?.entries.some(e => isVerifiedVerdict(e.verdict));

  if (isReasoning) {
    return [
      `MATCH "urn:eigenius:reasoning:ReasoningSentence"(?s) {`,
      `  "urn:eigenius:core:short_name": ?name,`,
      `  "urn:eigenius:core:description": ?desc`,
      `}`,
      `RETURN [] { sentence: ?s, name: ?name, description: ?desc }`,
    ].join("\n");
  }

  return [
    `MATCH "urn:eigenius:reflection:DeclaredResource"(?r) {`,
    `  "urn:eigenius:core:short_name": ?name,`,
    `  "urn:eigenius:core:description": ?desc`,
    `}`,
    `RETURN [] { resource: ?r, name: ?name, description: ?desc }`,
  ].join("\n");
}
