import {
  isEvidenceHealthy,
  isStandingStatus,
  type ClaimStatus,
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

export interface NodeSensitivity {
  kind: "evidence" | "claim" | "attack";
  id: number;
  label: string;
  /** Standing claims broken by this intervention (excluding self when kind === "claim"). */
  brokenClaimIds: number[];
  /** Total standing claims broken (including self when kind === "claim"). */
  totalBrokenClaims: number;
  newlyContestedClaimIds: number[];
  reinstatedClaimIds: number[];
  degradedClaimIds: number[];
  invalidatedLayerIds: string[];
  /** True when dropping this single item breaks >= 1 downstream standing claim. */
  isKeystone: boolean;
  /** True when dropping this single item reinstates >= 1 defeated/contested/premise_failed claim. */
  isReinstatementLever: boolean;
  scenario: WhatIfScenario;
}

export interface WorkspaceSensitivity {
  byEvidenceId: Map<number, NodeSensitivity>;
  byClaimId: Map<number, NodeSensitivity>;
  byAttackId: Map<number, NodeSensitivity>;
  /** Top load-bearing single points of failure, ranked by blast radius. */
  topKeystones: NodeSensitivity[];
  /** Top single-step levers that reinstate defeated/contested claims. */
  topReinstatementLevers: NodeSensitivity[];
}

export interface CounterfactualSet {
  labels: string[];
  resultingStatus: ClaimStatus;
  size: number;
  scenario: WhatIfScenario;
}

export interface ClaimCounterfactualAnalysis {
  claimId: number;
  currentStatus: ClaimStatus;
  mode: "break" | "reinstate" | "none";
  /** Minimum number of independent raw evidence retractions to break a standing claim. */
  evidenceResilience: number | null;
  /** Minimum number of upstream claim retractions (excluding self) to break a standing claim. */
  claimResilience: number | null;
  /** Minimal evidence-retraction cut-sets breaking this standing claim. */
  evidenceCutSets: CounterfactualSet[];
  /** Minimal upstream claim-retraction cut-sets breaking this standing claim. */
  claimCutSets: CounterfactualSet[];
  /**
   * True when a claim has >= 2 disjunctive premiseGroups and claimResilience >= 2,
   * yet all disjunctive paths share a single underlying evidence item (evidenceResilience === 1).
   */
  hiddenSharedEvidenceTrap: boolean;
  /** Minimal interventions that improve/reinstate a defeated, contested, or premise_failed claim. */
  reinstatementSets: CounterfactualSet[];
  /** True if search hit the evaluation budget before exhausting all subsets up to maxK. */
  truncated: boolean;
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

function epistemicRank(s: ClaimStatus): number {
  switch (s) {
    case "certified":
      return 4;
    case "inferred":
      return 3;
    case "contested":
      return 2;
    case "unverified":
      return 1;
    case "defeated":
    case "premise_failed":
    case "rejected":
    case "retracted":
    case "superseded":
      return 0;
  }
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

/**
 * Exact 1-step sensitivity sweep across every healthy evidence item, standing claim,
 * and active attack using the Dafny-verified `simulateRetractions` oracle.
 */
export function analyzeWorkspaceSensitivity(
  ledger: Ledger,
  promotions: EigeniusPromotionRecord[] | undefined
): WorkspaceSensitivity {
  const byEvidenceId = new Map<number, NodeSensitivity>();
  const byClaimId = new Map<number, NodeSensitivity>();
  const byAttackId = new Map<number, NodeSensitivity>();
  const keystones: NodeSensitivity[] = [];
  const levers: NodeSensitivity[] = [];

  for (const ev of ledger.evidence) {
    if (!isEvidenceHealthy(ev)) continue;
    const sim = simulateRetractions(ledger, promotions, [ev.id], [], [], []);
    const brokenClaimIds = Array.from(sim.brokenClaimIds).sort((a, b) => a - b);
    const reinstatedClaimIds = Array.from(sim.reinstatedClaimIds).sort(
      (a, b) => a - b
    );
    const entry: NodeSensitivity = {
      kind: "evidence",
      id: ev.id,
      label: `E${ev.id + 1}`,
      brokenClaimIds,
      totalBrokenClaims: brokenClaimIds.length,
      newlyContestedClaimIds: Array.from(sim.newlyContestedClaimIds).sort(
        (a, b) => a - b
      ),
      reinstatedClaimIds,
      degradedClaimIds: Array.from(sim.degradedClaimIds.keys()).sort(
        (a, b) => a - b
      ),
      invalidatedLayerIds: Array.from(sim.invalidatedLayerIds),
      isKeystone: brokenClaimIds.length > 0,
      isReinstatementLever: reinstatedClaimIds.length > 0,
      scenario: {
        evidenceIds: [ev.id],
        claimIds: [],
        attackIds: [],
        undercuts: [],
      },
    };
    byEvidenceId.set(ev.id, entry);
    if (entry.isKeystone) keystones.push(entry);
    if (entry.isReinstatementLever) levers.push(entry);
  }

  for (const cl of ledger.claims) {
    if (!isStandingStatus(cl.status)) continue;
    const sim = simulateRetractions(ledger, promotions, [], [cl.id], [], []);
    const totalBroken = Array.from(sim.brokenClaimIds).sort((a, b) => a - b);
    const downstreamBroken = totalBroken.filter(id => id !== cl.id);
    const reinstatedClaimIds = Array.from(sim.reinstatedClaimIds).sort(
      (a, b) => a - b
    );
    const entry: NodeSensitivity = {
      kind: "claim",
      id: cl.id,
      label: `C${cl.id + 1}`,
      brokenClaimIds: downstreamBroken,
      totalBrokenClaims: totalBroken.length,
      newlyContestedClaimIds: Array.from(sim.newlyContestedClaimIds).sort(
        (a, b) => a - b
      ),
      reinstatedClaimIds,
      degradedClaimIds: Array.from(sim.degradedClaimIds.keys()).sort(
        (a, b) => a - b
      ),
      invalidatedLayerIds: Array.from(sim.invalidatedLayerIds),
      isKeystone: downstreamBroken.length > 0,
      isReinstatementLever: reinstatedClaimIds.length > 0,
      scenario: {
        evidenceIds: [],
        claimIds: [cl.id],
        attackIds: [],
        undercuts: [],
      },
    };
    byClaimId.set(cl.id, entry);
    if (entry.isKeystone) keystones.push(entry);
    if (entry.isReinstatementLever) levers.push(entry);
  }

  for (const atk of ledger.attacks ?? []) {
    if (atk.retracted) continue;
    const attacker = ledger.claims[atk.attackerId];
    if (!attacker || !isStandingStatus(attacker.status)) continue;
    const sim = simulateRetractions(ledger, promotions, [], [], [atk.id], []);
    const brokenClaimIds = Array.from(sim.brokenClaimIds).sort((a, b) => a - b);
    const reinstatedClaimIds = Array.from(sim.reinstatedClaimIds).sort(
      (a, b) => a - b
    );
    const entry: NodeSensitivity = {
      kind: "attack",
      id: atk.id,
      label: `A${atk.id + 1}`,
      brokenClaimIds,
      totalBrokenClaims: brokenClaimIds.length,
      newlyContestedClaimIds: Array.from(sim.newlyContestedClaimIds).sort(
        (a, b) => a - b
      ),
      reinstatedClaimIds,
      degradedClaimIds: Array.from(sim.degradedClaimIds.keys()).sort(
        (a, b) => a - b
      ),
      invalidatedLayerIds: Array.from(sim.invalidatedLayerIds),
      isKeystone: brokenClaimIds.length > 0,
      isReinstatementLever: reinstatedClaimIds.length > 0,
      scenario: {
        evidenceIds: [],
        claimIds: [],
        attackIds: [atk.id],
        undercuts: [],
      },
    };
    byAttackId.set(atk.id, entry);
    if (entry.isKeystone) keystones.push(entry);
    if (entry.isReinstatementLever) levers.push(entry);
  }

  const kindOrder = { evidence: 0, claim: 1, attack: 2 };
  keystones.sort(
    (a, b) =>
      b.brokenClaimIds.length - a.brokenClaimIds.length ||
      b.invalidatedLayerIds.length - a.invalidatedLayerIds.length ||
      kindOrder[a.kind] - kindOrder[b.kind] ||
      a.id - b.id
  );

  const leverKindOrder = { attack: 0, claim: 1, evidence: 2 };
  levers.sort(
    (a, b) =>
      b.reinstatedClaimIds.length - a.reinstatedClaimIds.length ||
      a.brokenClaimIds.length - b.brokenClaimIds.length ||
      leverKindOrder[a.kind] - leverKindOrder[b.kind] ||
      a.id - b.id
  );

  return {
    byEvidenceId,
    byClaimId,
    byAttackId,
    topKeystones: keystones,
    topReinstatementLevers: levers,
  };
}

/** Collect all transitive upstream evidence IDs (via derivedFrom) starting from `evId`. */
function collectEvidenceAncestors(
  ledger: Ledger,
  evId: number,
  out: Set<number>
): void {
  if (evId < 0 || evId >= ledger.evidence.length || out.has(evId)) return;
  const ev = ledger.evidence[evId];
  if (!isEvidenceHealthy(ev)) return;
  out.add(evId);
  for (const dep of ev.derivedFrom) {
    collectEvidenceAncestors(ledger, dep, out);
  }
}

/** Collect upstream claim cone and evidence cone for a claim. */
function collectUpstreamCone(
  ledger: Ledger,
  rootClaimId: number
): { claimIds: Set<number>; evidenceIds: Set<number> } {
  const claimIds = new Set<number>();
  const evidenceIds = new Set<number>();
  const stack = [rootClaimId];

  while (stack.length > 0) {
    const cid = stack.pop()!;
    if (cid < 0 || cid >= ledger.claims.length || claimIds.has(cid)) continue;
    claimIds.add(cid);
    const cl = ledger.claims[cid];
    if (cl.evidenceId.tag === "present") {
      collectEvidenceAncestors(ledger, cl.evidenceId.id, evidenceIds);
    }
    for (const grp of cl.premiseGroups) {
      for (const pid of grp) {
        if (!claimIds.has(pid)) stack.push(pid);
      }
    }
  }

  return { claimIds, evidenceIds };
}

function isSupersetOfAny(candidate: number[], foundSets: number[][]): boolean {
  for (const found of foundSets) {
    if (found.length > candidate.length) continue;
    let allPresent = true;
    for (const x of found) {
      if (!candidate.includes(x)) {
        allPresent = false;
        break;
      }
    }
    if (allPresent) return true;
  }
  return false;
}

function* combinations(
  items: number[],
  k: number,
  start = 0,
  prefix: number[] = []
): Generator<number[]> {
  if (prefix.length === k) {
    yield prefix.slice();
    return;
  }
  for (let i = start; i <= items.length - (k - prefix.length); i++) {
    prefix.push(items[i]);
    yield* combinations(items, k, i + 1, prefix);
    prefix.pop();
  }
}

interface SolverBudget {
  remaining: number;
  truncated: boolean;
}

function solveMinimalCutSets(
  ledger: Ledger,
  targetClaimId: number,
  candidates: number[],
  mode: "evidence" | "claim",
  maxK: number,
  maxResults: number,
  budget: SolverBudget
): CounterfactualSet[] {
  const results: CounterfactualSet[] = [];
  const foundRaw: number[][] = [];
  if (candidates.length === 0) return results;

  const sortedCandidates = [...candidates].sort((a, b) => a - b);
  const targetClaim = ledger.claims[targetClaimId];
  const upstreamCone = collectUpstreamCone(ledger, targetClaimId).claimIds;

  // Track candidates that have at least some observable effect on the target's cone at k=1
  // so we don't waste k>=2 combinations on inert items.
  const usefulForHigherK: number[] = [];

  for (const id of sortedCandidates) {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      break;
    }
    budget.remaining--;
    const sim =
      mode === "evidence"
        ? simulateRetractions(ledger, undefined, [id], [], [], [])
        : simulateRetractions(ledger, undefined, [], [id], [], []);
    const after = sim.simulatedClaimStatus.get(targetClaimId) ?? targetClaim.status;
    if (!isStandingStatus(after)) {
      foundRaw.push([id]);
      results.push({
        labels: [mode === "evidence" ? `E${id + 1}` : `C${id + 1}`],
        resultingStatus: after,
        size: 1,
        scenario: {
          evidenceIds: mode === "evidence" ? [id] : [],
          claimIds: mode === "claim" ? [id] : [],
          attackIds: [],
          undercuts: [],
        },
      });
      if (results.length >= maxResults) return results;
    } else {
      // Did dropping this item affect any claim in the target's upstream cone or degrade target?
      let touchedCone = sim.degradedClaimIds.has(targetClaimId);
      if (!touchedCone) {
        for (const cid of upstreamCone) {
          if (sim.brokenClaimIds.has(cid) || sim.degradedClaimIds.has(cid)) {
            touchedCone = true;
            break;
          }
        }
      }
      if (touchedCone) {
        usefulForHigherK.push(id);
      }
    }
  }

  for (let k = 2; k <= maxK; k++) {
    if (usefulForHigherK.length < k || results.length >= maxResults) break;
    for (const combo of combinations(usefulForHigherK, k)) {
      if (isSupersetOfAny(combo, foundRaw)) continue;
      if (budget.remaining <= 0) {
        budget.truncated = true;
        return results;
      }
      budget.remaining--;
      const sim =
        mode === "evidence"
          ? simulateRetractions(ledger, undefined, combo, [], [], [])
          : simulateRetractions(ledger, undefined, [], combo, [], []);
      const after = sim.simulatedClaimStatus.get(targetClaimId) ?? targetClaim.status;
      if (!isStandingStatus(after)) {
        foundRaw.push(combo);
        results.push({
          labels: combo.map(id => (mode === "evidence" ? `E${id + 1}` : `C${id + 1}`)),
          resultingStatus: after,
          size: k,
          scenario: {
            evidenceIds: mode === "evidence" ? combo : [],
            claimIds: mode === "claim" ? combo : [],
            attackIds: [],
            undercuts: [],
          },
        });
        if (results.length >= maxResults) return results;
      }
    }
  }

  return results;
}

interface AtomicLever {
  key: string;
  label: string;
  groupKey: string; // e.g. attack id or attacker claim id to avoid redundant duplicate ways of neutralizing same attacker in combos
  applyTo: (acc: WhatIfScenario) => void;
}

function solveMinimalReinstatementSets(
  ledger: Ledger,
  targetClaimId: number,
  maxK: number,
  maxResults: number,
  budget: SolverBudget
): CounterfactualSet[] {
  const target = ledger.claims[targetClaimId];
  const beforeRank = epistemicRank(target.status);
  const targetCone = collectUpstreamCone(ledger, targetClaimId);

  // Find active attacks targeting any claim in the target's upstream cone (recursively).
  const activeAttacks = (ledger.attacks ?? []).filter(atk => {
    if (atk.retracted) return false;
    const attacker = ledger.claims[atk.attackerId];
    return attacker !== undefined && isStandingStatus(attacker.status);
  });

  const relevantAttackIds = new Set<number>();
  const relevantAttackerClaimIds = new Set<number>();
  const relevantAttackerEvidenceIds = new Set<number>();

  for (const atk of activeAttacks) {
    if (targetCone.claimIds.has(atk.targetClaimId)) {
      relevantAttackIds.add(atk.id);
      relevantAttackerClaimIds.add(atk.attackerId);
      const attackerCone = collectUpstreamCone(ledger, atk.attackerId);
      for (const eid of attackerCone.evidenceIds) {
        relevantAttackerEvidenceIds.add(eid);
      }
    }
  }

  if (relevantAttackIds.size === 0) return [];

  // Build candidate atomic levers:
  // 1) Retract attack A#
  // 2) Hypothetically undercut attacking claim C#
  // 3) Retract attacker-backing evidence E#
  const allLevers: AtomicLever[] = [];
  for (const aid of Array.from(relevantAttackIds).sort((a, b) => a - b)) {
    allLevers.push({
      key: `a:${aid}`,
      label: `Retract A${aid + 1}`,
      groupKey: `attack:${aid}`,
      applyTo: acc => acc.attackIds.push(aid),
    });
  }
  for (const cid of Array.from(relevantAttackerClaimIds).sort((a, b) => a - b)) {
    allLevers.push({
      key: `u:${cid}`,
      label: `⚡ Undercut C${cid + 1}`,
      groupKey: `attacker:${cid}`,
      applyTo: acc =>
        acc.undercuts.push({ targetClaimId: cid, targetGroupIdx: null }),
    });
  }
  for (const eid of Array.from(relevantAttackerEvidenceIds).sort((a, b) => a - b)) {
    allLevers.push({
      key: `e:${eid}`,
      label: `Drop E${eid + 1}`,
      groupKey: `ev:${eid}`,
      applyTo: acc => acc.evidenceIds.push(eid),
    });
  }

  const evalLevers = (levers: AtomicLever[]): { scenario: WhatIfScenario; after: ClaimStatus } | null => {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      return null;
    }
    budget.remaining--;
    const scenario: WhatIfScenario = {
      evidenceIds: [],
      claimIds: [],
      attackIds: [],
      undercuts: [],
    };
    for (const l of levers) l.applyTo(scenario);
    const sim = simulateRetractions(
      ledger,
      undefined,
      scenario.evidenceIds,
      scenario.claimIds,
      scenario.attackIds,
      scenario.undercuts
    );
    const after = sim.simulatedClaimStatus.get(targetClaimId) ?? target.status;
    return { scenario, after };
  };

  const results: CounterfactualSet[] = [];
  const foundIdxSets: number[][] = [];
  const comboCandidateIndices: number[] = [];

  // k = 1 across all three lever types (gives user clean choices: retract attack, undercut attacker, or drop attacker's evidence).
  for (let i = 0; i < allLevers.length; i++) {
    const res = evalLevers([allLevers[i]]);
    if (!res) break;
    if (epistemicRank(res.after) > beforeRank) {
      foundIdxSets.push([i]);
      results.push({
        labels: [allLevers[i].label],
        resultingStatus: res.after,
        size: 1,
        scenario: res.scenario,
      });
      if (results.length >= maxResults) return results;
    } else if (allLevers[i].key.startsWith("a:") || allLevers[i].key.startsWith("u:")) {
      // Only combine attack-retractions or attacker-undercuts for k >= 2 to keep combos crisp and non-redundant.
      comboCandidateIndices.push(i);
    }
  }

  // For k >= 2, combine homogeneous attack retractions first, then attacker undercuts, so results stay clean and legible.
  const attackOnlyIndices = comboCandidateIndices.filter(i =>
    allLevers[i].key.startsWith("a:")
  );
  const undercutOnlyIndices = comboCandidateIndices.filter(i =>
    allLevers[i].key.startsWith("u:")
  );

  for (let k = 2; k <= maxK; k++) {
    for (const pool of [attackOnlyIndices, undercutOnlyIndices]) {
      if (pool.length < k || results.length >= maxResults) continue;
      for (const combo of combinations(pool, k)) {
        if (isSupersetOfAny(combo, foundIdxSets)) continue;
        const res = evalLevers(combo.map(i => allLevers[i]));
        if (!res) return results;
        if (epistemicRank(res.after) > beforeRank) {
          foundIdxSets.push(combo);
          results.push({
            labels: combo.map(i => allLevers[i].label),
            resultingStatus: res.after,
            size: k,
            scenario: res.scenario,
          });
          if (results.length >= maxResults) return results;
        }
      }
    }
  }

  return results;
}

/**
 * Inverse What-If solver for a single target claim:
 * - For standing claims: computes minimal evidence & claim retraction cut-sets + resilience score.
 * - For defeated / contested / premise_failed claims: computes minimal reinstatement sets.
 * Every result is verified directly against the Dafny-verified `simulateRetractions` oracle.
 */
export function solveClaimCounterfactuals(
  ledger: Ledger,
  claimId: number,
  opts?: { maxK?: number; maxResults?: number; maxOracleCalls?: number }
): ClaimCounterfactualAnalysis {
  const maxK = opts?.maxK ?? 3;
  const maxResults = opts?.maxResults ?? 6;
  const budget: SolverBudget = {
    remaining: opts?.maxOracleCalls ?? 400,
    truncated: false,
  };

  const claim = ledger.claims[claimId];
  if (!claim || claim.status === "retracted" || claim.status === "superseded" || claim.status === "rejected" || claim.status === "unverified") {
    return {
      claimId,
      currentStatus: claim?.status ?? "rejected",
      mode: "none",
      evidenceResilience: null,
      claimResilience: null,
      evidenceCutSets: [],
      claimCutSets: [],
      hiddenSharedEvidenceTrap: false,
      reinstatementSets: [],
      truncated: false,
    };
  }

  const standing = isStandingStatus(claim.status);
  const canReinstate =
    claim.status === "defeated" ||
    claim.status === "contested" ||
    claim.status === "premise_failed";

  let evidenceCutSets: CounterfactualSet[] = [];
  let claimCutSets: CounterfactualSet[] = [];
  let reinstatementSets: CounterfactualSet[] = [];

  if (standing) {
    const cone = collectUpstreamCone(ledger, claimId);
    const evCandidates = Array.from(cone.evidenceIds);
    const clCandidates = Array.from(cone.claimIds).filter(
      id => id !== claimId && isStandingStatus(ledger.claims[id].status)
    );

    evidenceCutSets = solveMinimalCutSets(
      ledger,
      claimId,
      evCandidates,
      "evidence",
      maxK,
      maxResults,
      budget
    );
    claimCutSets = solveMinimalCutSets(
      ledger,
      claimId,
      clCandidates,
      "claim",
      maxK,
      maxResults,
      budget
    );
  }

  if (canReinstate) {
    reinstatementSets = solveMinimalReinstatementSets(
      ledger,
      claimId,
      maxK,
      maxResults,
      budget
    );
  }

  const evidenceResilience =
    evidenceCutSets.length > 0 ? evidenceCutSets[0].size : null;
  const claimResilience =
    claimCutSets.length > 0 ? claimCutSets[0].size : null;

  const hiddenSharedEvidenceTrap =
    standing &&
    claim.premiseGroups.length > 1 &&
    evidenceResilience === 1 &&
    (claimResilience === null || claimResilience >= 2);

  return {
    claimId,
    currentStatus: claim.status,
    mode: standing ? "break" : "reinstate",
    evidenceResilience,
    claimResilience,
    evidenceCutSets,
    claimCutSets,
    hiddenSharedEvidenceTrap,
    reinstatementSets,
    truncated: budget.truncated,
  };
}

function sourceServerOf(ev: HydratedEvidence): string {
  const name = ev.meta?.toolName || "";
  const sep = name.indexOf("__");
  if (sep > 0) return name.slice(0, sep);
  if (ev.toolClass === "compute" || name.startsWith("derive")) return "compute";
  return name || "unknown";
}

/**
 * Builds dynamic leave-one-source-out and epistemic-class ablation lenses
 * with precomputed impact counts from the Dafny-verified oracle.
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

  // 1) Epistemic class lenses
  const litIds = healthyEv.filter(e => e.toolClass === "literature").map(e => e.id);
  if (litIds.length > 0) {
    lenses.push(
      makeLens(
        "class:drop-literature",
        "class",
        "No literature",
        `Drop all ${litIds.length} literature evidence item${litIds.length !== 1 ? "s" : ""} (test database/compute grounding alone)`,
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
        "No compute",
        `Drop all ${computeIds.length} derived compute output${computeIds.length !== 1 ? "s" : ""}`,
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
        "Strict certified",
        `Drop all ${markedClaimIds.length} marked inference claim${markedClaimIds.length !== 1 ? "s" : ""}`,
        { evidenceIds: [], claimIds: markedClaimIds, attackIds: [], undercuts: [] },
        markedClaimIds.length
      )
    );
  }

  // 2) Dynamic leave-one-source-out lenses grouped by MCP server prefix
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
    // Avoid duplicating "No compute" if compute is already covered identically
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
        `Drop ${server}`,
        `Leave-one-source-out ablation: drop all ${ids.length} evidence record${ids.length !== 1 ? "s" : ""} from ${server}`,
        { evidenceIds: ids, claimIds: [], attackIds: [], undercuts: [] },
        ids.length
      )
    );
  }

  return lenses;
}
