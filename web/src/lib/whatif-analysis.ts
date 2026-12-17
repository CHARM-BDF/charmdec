import {
  isEvidenceHealthy,
  isStandingStatus,
} from "../../../core/src/ledger.ts";
import type { Ledger } from "../../../core/src/ops.ts";
import {
  simulateRetractions,
  type HypotheticalUndercut,
} from "./whatif.ts";
import type {
  EigeniusPromotionRecord,
  HydratedEvidence,
} from "../types.ts";

export interface WhatIfScenario {
  evidenceIds: number[];
  claimIds: number[];
  attackIds: number[];
  undercuts: HypotheticalUndercut[];
}

export interface EpistemicLens {
  id: string;
  category: "source" | "class";
  label: string;
  description: string;
  count: number;
  scenario: WhatIfScenario;
  brokenClaims: number;
  reinstatedClaims: number;
  invalidatedLayers: number;
}

export function scenariosEqual(a: WhatIfScenario, b: WhatIfScenario): boolean {
  const normNums = (xs: number[]) =>
    Array.from(new Set(xs)).sort((x, y) => x - y);
  const eqNums = (x: number[], y: number[]) => {
    const nx = normNums(x);
    const ny = normNums(y);
    return nx.length === ny.length && nx.every((v, i) => v === ny[i]);
  };
  const normUndercuts = (us: HypotheticalUndercut[]) =>
    us
      .map(u => `${u.targetClaimId}:${u.targetGroupIdx ?? "all"}`)
      .sort();
  const ua = normUndercuts(a.undercuts);
  const ub = normUndercuts(b.undercuts);
  return (
    eqNums(a.evidenceIds, b.evidenceIds) &&
    eqNums(a.claimIds, b.claimIds) &&
    eqNums(a.attackIds, b.attackIds) &&
    ua.length === ub.length &&
    ua.every((v, i) => v === ub[i])
  );
}

function sourceServerOf(ev: HydratedEvidence): string {
  const name = ev.meta?.toolName || "";
  const sep = name.indexOf("__");
  if (sep > 0) return name.slice(0, sep);
  if (ev.toolClass === "compute" || name.startsWith("derive")) return "compute";
  return name || "unknown";
}

/**
 * Builds leave-one-source-out and epistemic-class ablation presets
 * with precomputed impact counts from the Dafny-verified ledger oracle.
 */
export function buildEpistemicLenses(
  ledger: Ledger,
  evidence: HydratedEvidence[],
  promotions: EigeniusPromotionRecord[] | undefined
): EpistemicLens[] {
  const lenses: EpistemicLens[] = [];
  const healthyEv = evidence.filter(e => {
    const rec = ledger.evidence[e.id];
    return rec && isEvidenceHealthy(rec);
  });

  const makeLens = (
    id: string,
    category: "source" | "class",
    label: string,
    description: string,
    scenario: WhatIfScenario,
    count: number
  ): EpistemicLens => {
    const sim = simulateRetractions(
      ledger,
      promotions,
      scenario.evidenceIds,
      scenario.claimIds,
      scenario.attackIds,
      scenario.undercuts
    );
    return {
      id,
      category,
      label,
      description,
      count,
      scenario,
      brokenClaims: sim.brokenClaimIds.size,
      reinstatedClaims: sim.reinstatedClaimIds.size,
      invalidatedLayers: sim.invalidatedLayerIds.size,
    };
  };

  // 1) Epistemic class presets
  const litIds = healthyEv.filter(e => e.toolClass === "literature").map(e => e.id);
  if (litIds.length > 0) {
    lenses.push(
      makeLens(
        "class:drop-literature",
        "class",
        "Without literature",
        `Exclude all ${litIds.length} literature evidence item${litIds.length !== 1 ? "s" : ""}`,
        { evidenceIds: litIds, claimIds: [], attackIds: [], undercuts: [] },
        litIds.length
      )
    );
  }

  const computeIds = healthyEv.filter(e => e.toolClass === "compute").map(e => e.id);
  if (computeIds.length > 0) {
    lenses.push(
      makeLens(
        "class:drop-compute",
        "class",
        "Without compute",
        `Exclude all ${computeIds.length} derived compute output${computeIds.length !== 1 ? "s" : ""}`,
        { evidenceIds: computeIds, claimIds: [], attackIds: [], undercuts: [] },
        computeIds.length
      )
    );
  }

  const markedClaimIds = ledger.claims
    .filter(c => c.effectiveKind === "marked" && isStandingStatus(c.status))
    .map(c => c.id);
  if (markedClaimIds.length > 0) {
    lenses.push(
      makeLens(
        "class:drop-marked",
        "class",
        "Certified only",
        `Exclude all ${markedClaimIds.length} marked inference claim${markedClaimIds.length !== 1 ? "s" : ""}`,
        { evidenceIds: [], claimIds: markedClaimIds, attackIds: [], undercuts: [] },
        markedClaimIds.length
      )
    );
  }

  // 2) Dynamic leave-one-source-out presets grouped by MCP server prefix
  const byServer = new Map<string, number[]>();
  for (const ev of healthyEv) {
    const server = sourceServerOf(ev);
    const list = byServer.get(server) || [];
    list.push(ev.id);
    byServer.set(server, list);
  }

  const serverEntries = Array.from(byServer.entries()).sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
  );
  for (const [server, ids] of serverEntries) {
    if (
      server === "compute" &&
      computeIds.length === ids.length &&
      ids.every(id => computeIds.includes(id))
    ) {
      continue;
    }
    lenses.push(
      makeLens(
        `source:${server}`,
        "source",
        `Without ${server}`,
        `Exclude all ${ids.length} evidence record${ids.length !== 1 ? "s" : ""} from ${server}`,
        { evidenceIds: ids, claimIds: [], attackIds: [], undercuts: [] },
        ids.length
      )
    );
  }

  return lenses;
}
