import {
  assertClaim,
  emptyLedger,
  recordEvidence,
  retractClaim,
  retractEvidence,
  summarizeLedger,
  supersedeClaim,
  type ClaimKind,
  type EvidenceStatus,
  type Ledger,
  type LedgerSummary,
  type OptId,
  type ToolClass,
} from "./ledger.js";

export type LedgerOp =
  | {
      tag: "record_evidence";
      toolClass: ToolClass;
      status: EvidenceStatus;
      derivedFrom: number[];
    }
  | {
      tag: "retract_evidence";
      evidenceId: number;
    }
  | {
      tag: "assert_claim";
      claimedKind: ClaimKind;
      evidenceId: OptId;
      anchorVerified: boolean;
      hasLocator: boolean;
      premises: number[];
    }
  | {
      tag: "supersede_claim";
      oldClaimId: number;
      claimedKind: ClaimKind;
      evidenceId: OptId;
      anchorVerified: boolean;
      hasLocator: boolean;
      premises: number[];
    }
  | {
      tag: "retract_claim";
      claimId: number;
    };

export function apply(ledger: Ledger, op: LedgerOp): Ledger {
  switch (op.tag) {
    case "record_evidence":
      return recordEvidence(ledger, op.toolClass, op.status, op.derivedFrom);
    case "retract_evidence":
      return retractEvidence(ledger, op.evidenceId);
    case "assert_claim":
      return assertClaim(
        ledger,
        op.claimedKind,
        op.evidenceId,
        op.anchorVerified,
        op.hasLocator,
        op.premises
      );
    case "supersede_claim":
      return supersedeClaim(
        ledger,
        op.oldClaimId,
        op.claimedKind,
        op.evidenceId,
        op.anchorVerified,
        op.hasLocator,
        op.premises
      );
    case "retract_claim":
      return retractClaim(ledger, op.claimId);
  }
}

export function replayOps(ops: LedgerOp[]): Ledger {
  let ledger = emptyLedger();
  for (const op of ops) {
    ledger = apply(ledger, op);
  }
  return ledger;
}

export function previewRetractEvidenceImpact(
  ledger: Ledger,
  evidenceId: number
): number[] {
  const after = retractEvidence(ledger, evidenceId);
  const impacted: number[] = [];
  for (let i = 0; i < ledger.claims.length; i++) {
    const beforeSt = ledger.claims[i].status;
    const afterSt = after.claims[i].status;
    if ((beforeSt === "certified" || beforeSt === "inferred") && afterSt !== beforeSt) {
      impacted.push(i);
    }
  }
  return impacted;
}

export function previewRetractClaimImpact(
  ledger: Ledger,
  claimId: number
): number[] {
  const after = retractClaim(ledger, claimId);
  const impacted: number[] = [];
  for (let i = 0; i < ledger.claims.length; i++) {
    if (i === claimId) continue;
    const beforeSt = ledger.claims[i].status;
    const afterSt = after.claims[i].status;
    if ((beforeSt === "certified" || beforeSt === "inferred") && afterSt !== beforeSt) {
      impacted.push(i);
    }
  }
  return impacted;
}

export {
  emptyLedger,
  summarizeLedger,
  recordEvidence,
  retractEvidence,
  assertClaim,
  supersedeClaim,
  retractClaim,
};
export type { Ledger, LedgerSummary };
