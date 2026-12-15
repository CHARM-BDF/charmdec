import {
  isGroupHealthy,
  isStandingStatus,
  type ClaimStatus,
} from "../../../core/src/ledger.ts";
import {
  assertAttack,
  assertClaim,
  recordEvidence,
  retractAttack,
  retractClaim,
  retractEvidence,
  type Ledger,
} from "../../../core/src/ops.ts";
import type { EigeniusPromotionRecord } from "../types.ts";

export interface DegradedSupportInfo {
  surviving: number;
  total: number;
}

export interface HypotheticalUndercut {
  targetClaimId: number;
  targetGroupIdx?: number | null;
}

export interface WhatIfSimulation {
  isActive: boolean;
  simulatedEvidenceIds: Set<number>;
  simulatedClaimIds: Set<number>;
  simulatedAttackIds: Set<number>;
  simulatedUndercuts: HypotheticalUndercut[];
  /** Evidence nodes that flipped from valid -> retracted (including derived E#). */
  brokenEvidenceIds: Set<number>;
  /** Claims that were standing (certified/inferred/contested) and broke (retracted, premise_failed, defeated). */
  brokenClaimIds: Set<number>;
  /** Downstream claims broken solely via cascade (excluding directly toggled claims). */
  cascadedClaimIds: Set<number>;
  /** Claims that were uncontested (certified/inferred) and became contested under What-If. */
  newlyContestedClaimIds: Set<number>;
  /** Claims that were defeated/contested/premise_failed and improved (reinstated!) under What-If. */
  reinstatedClaimIds: Set<number>;
  /**
   * Disjunctive claims that lost >= 1 support path under the simulated retraction
   * yet still survive via another intact premise group (`surviving > 0 && surviving < total`).
   */
  degradedClaimIds: Map<number, DegradedSupportInfo>;
  /** Counterfactual status for each claim index. */
  simulatedClaimStatus: Map<number, ClaimStatus>;
  /** Whether each attack index is currently active (not retracted & attacker standing) in the simulated ledger. */
  simulatedAttackActive: Map<number, boolean>;
  /** Eigenius layers containing any broken claim or broken evidence. */
  invalidatedLayerIds: Set<string>;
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

function isBrokenStatus(s: ClaimStatus): boolean {
  return (
    s === "premise_failed" ||
    s === "defeated" ||
    s === "rejected" ||
    s === "retracted"
  );
}

/**
 * Pure, non-destructive bidirectional counterfactual simulation powered directly by the
 * Dafny-verified ledger transition functions (`retractEvidence` / `retractClaim` /
 * `retractAttack` / `assertAttack`).
 */
export function simulateRetractions(
  ledger: Ledger,
  promotions: EigeniusPromotionRecord[] | undefined,
  evidenceIds: number[],
  claimIds: number[],
  attackIds: number[] = [],
  hypotheticalUndercuts: HypotheticalUndercut[] = []
): WhatIfSimulation {
  const simulatedEvidenceIds = new Set(evidenceIds);
  const simulatedClaimIds = new Set(claimIds);
  const simulatedAttackIds = new Set(attackIds);
  const brokenEvidenceIds = new Set<number>();
  const brokenClaimIds = new Set<number>();
  const cascadedClaimIds = new Set<number>();
  const newlyContestedClaimIds = new Set<number>();
  const reinstatedClaimIds = new Set<number>();
  const degradedClaimIds = new Map<number, DegradedSupportInfo>();
  const simulatedClaimStatus = new Map<number, ClaimStatus>();
  const simulatedAttackActive = new Map<number, boolean>();
  const invalidatedLayerIds = new Set<string>();

  const attacks = ledger.attacks ?? [];
  const isActive =
    simulatedEvidenceIds.size > 0 ||
    simulatedClaimIds.size > 0 ||
    simulatedAttackIds.size > 0 ||
    hypotheticalUndercuts.length > 0;

  if (!isActive) {
    for (let i = 0; i < ledger.claims.length; i++) {
      simulatedClaimStatus.set(i, ledger.claims[i].status);
    }
    for (let a = 0; a < attacks.length; a++) {
      const atk = attacks[a];
      const attacker = ledger.claims[atk.attackerId];
      simulatedAttackActive.set(
        a,
        !atk.retracted && attacker !== undefined && isStandingStatus(attacker.status)
      );
    }
    return {
      isActive: false,
      simulatedEvidenceIds,
      simulatedClaimIds,
      simulatedAttackIds,
      simulatedUndercuts: [],
      brokenEvidenceIds,
      brokenClaimIds,
      cascadedClaimIds,
      newlyContestedClaimIds,
      reinstatedClaimIds,
      degradedClaimIds,
      simulatedClaimStatus,
      simulatedAttackActive,
      invalidatedLayerIds,
    };
  }

  let sim: Ledger = {
    evidence: ledger.evidence,
    claims: ledger.claims,
    attacks,
  };

  for (const evId of simulatedEvidenceIds) {
    if (evId >= 0 && evId < sim.evidence.length) {
      sim = retractEvidence(sim, evId);
    }
  }
  for (const cid of simulatedClaimIds) {
    if (cid >= 0 && cid < sim.claims.length) {
      sim = retractClaim(sim, cid);
    }
  }
  for (const aid of simulatedAttackIds) {
    if (aid >= 0 && aid < sim.attacks.length) {
      sim = retractAttack(sim, aid);
    }
  }

  // Inject hypothetical undercuts via a synthetic standing observation claim so
  // the exact Dafny-verified `assertAttack` / grounded extension runs untouched.
  if (hypotheticalUndercuts.length > 0) {
    const synthEvId = sim.evidence.length;
    sim = recordEvidence(sim, "observation", "valid", []);
    const synthClaimId = sim.claims.length;
    sim = assertClaim(
      sim,
      "observed",
      { tag: "present", id: synthEvId },
      true,
      true,
      []
    );
    for (const u of hypotheticalUndercuts) {
      if (u.targetClaimId >= 0 && u.targetClaimId < ledger.claims.length) {
        sim = assertAttack(
          sim,
          synthClaimId,
          u.targetClaimId,
          u.targetGroupIdx != null
            ? { tag: "present", id: u.targetGroupIdx }
            : { tag: "absent" },
          "undercuts"
        );
      }
    }
  }

  for (let i = 0; i < ledger.evidence.length; i++) {
    if (ledger.evidence[i].status === "valid" && sim.evidence[i].status !== "valid") {
      brokenEvidenceIds.add(i);
    }
  }

  for (let a = 0; a < attacks.length; a++) {
    const atk = sim.attacks[a];
    const attacker = atk ? sim.claims[atk.attackerId] : undefined;
    simulatedAttackActive.set(
      a,
      Boolean(atk && !atk.retracted && attacker && isStandingStatus(attacker.status))
    );
  }

  for (let i = 0; i < ledger.claims.length; i++) {
    const before = ledger.claims[i].status;
    const after = sim.claims[i].status;
    simulatedClaimStatus.set(i, after);

    const beforeRank = epistemicRank(before);
    const afterRank = epistemicRank(after);

    if (afterRank > beforeRank && !simulatedClaimIds.has(i)) {
      reinstatedClaimIds.add(i);
    } else if (
      (before === "certified" || before === "inferred") &&
      after === "contested"
    ) {
      newlyContestedClaimIds.add(i);
    } else if (isStandingStatus(before) && isBrokenStatus(after)) {
      brokenClaimIds.add(i);
      if (!simulatedClaimIds.has(i)) {
        cascadedClaimIds.add(i);
      }
    } else if (
      (after === "certified" || after === "inferred") &&
      ledger.claims[i].premiseGroups.length > 1
    ) {
      const groups = ledger.claims[i].premiseGroups;
      let beforeHealthy = 0;
      let afterHealthy = 0;
      for (const grp of groups) {
        if (grp.length > 0 && isGroupHealthy(ledger.claims, grp, i)) beforeHealthy++;
        if (grp.length > 0 && isGroupHealthy(sim.claims, grp, i)) afterHealthy++;
      }
      if (afterHealthy > 0 && afterHealthy < beforeHealthy) {
        degradedClaimIds.set(i, { surviving: afterHealthy, total: groups.length });
      }
    }
  }

  for (const p of promotions || []) {
    const id = Number(p.targetId);
    if (!Number.isFinite(id)) continue;
    if (p.targetType === "claim" && brokenClaimIds.has(id)) {
      invalidatedLayerIds.add(p.layerId);
    } else if (p.targetType === "evidence" && brokenEvidenceIds.has(id)) {
      invalidatedLayerIds.add(p.layerId);
    }
  }

  return {
    isActive: true,
    simulatedEvidenceIds,
    simulatedClaimIds,
    simulatedAttackIds,
    simulatedUndercuts: hypotheticalUndercuts,
    brokenEvidenceIds,
    brokenClaimIds,
    cascadedClaimIds,
    newlyContestedClaimIds,
    reinstatedClaimIds,
    degradedClaimIds,
    simulatedClaimStatus,
    simulatedAttackActive,
    invalidatedLayerIds,
  };
}
