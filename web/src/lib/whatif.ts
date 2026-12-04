import {
  retractClaim,
  retractEvidence,
  type Ledger,
} from "../../../core/src/ops.ts";
import type { ClaimStatus, EigeniusPromotionRecord } from "../types.ts";

export interface WhatIfSimulation {
  isActive: boolean;
  simulatedEvidenceIds: Set<number>;
  simulatedClaimIds: Set<number>;
  /** Evidence nodes that flipped from valid -> retracted (including derived E#). */
  brokenEvidenceIds: Set<number>;
  /** Claims that were certified/inferred and broke (retracted or premise_failed). */
  brokenClaimIds: Set<number>;
  /** Downstream claims broken solely via cascade (excluding directly toggled claims). */
  cascadedClaimIds: Set<number>;
  /** Counterfactual status for each claim index. */
  simulatedClaimStatus: Map<number, ClaimStatus>;
  /** Eigenius layers containing any broken claim or broken evidence. */
  invalidatedLayerIds: Set<string>;
}

/**
 * Pure, non-destructive counterfactual retraction powered directly by the
 * Dafny-verified ledger transition functions (`retractEvidence` / `retractClaim`).
 */
export function simulateRetractions(
  ledger: Ledger,
  promotions: EigeniusPromotionRecord[] | undefined,
  evidenceIds: number[],
  claimIds: number[]
): WhatIfSimulation {
  const simulatedEvidenceIds = new Set(evidenceIds);
  const simulatedClaimIds = new Set(claimIds);
  const brokenEvidenceIds = new Set<number>();
  const brokenClaimIds = new Set<number>();
  const cascadedClaimIds = new Set<number>();
  const simulatedClaimStatus = new Map<number, ClaimStatus>();
  const invalidatedLayerIds = new Set<string>();

  const isActive = simulatedEvidenceIds.size > 0 || simulatedClaimIds.size > 0;
  if (!isActive) {
    for (let i = 0; i < ledger.claims.length; i++) {
      simulatedClaimStatus.set(i, ledger.claims[i].status);
    }
    return {
      isActive: false,
      simulatedEvidenceIds,
      simulatedClaimIds,
      brokenEvidenceIds,
      brokenClaimIds,
      cascadedClaimIds,
      simulatedClaimStatus,
      invalidatedLayerIds,
    };
  }

  let sim = ledger;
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

  for (let i = 0; i < ledger.evidence.length; i++) {
    if (ledger.evidence[i].status === "valid" && sim.evidence[i].status !== "valid") {
      brokenEvidenceIds.add(i);
    }
  }

  for (let i = 0; i < ledger.claims.length; i++) {
    const before = ledger.claims[i].status;
    const after = sim.claims[i].status;
    simulatedClaimStatus.set(i, after);
    if ((before === "certified" || before === "inferred") && after !== before) {
      brokenClaimIds.add(i);
      if (!simulatedClaimIds.has(i)) {
        cascadedClaimIds.add(i);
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
    brokenEvidenceIds,
    brokenClaimIds,
    cascadedClaimIds,
    simulatedClaimStatus,
    invalidatedLayerIds,
  };
}
