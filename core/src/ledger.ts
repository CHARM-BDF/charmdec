//@ backend dafny

// Verified Epistemic Ledger Core for CharmDec.
//
// Pure, total state machine verified with LemmaScript (Dafny backend) and
// exported to Quint via `lemmascript-quint` for multi-turn protocol checking,
// contract mutation testing, exhaustive TLC verification, and MBT.

export type OptId =
  | { tag: "absent" }
  | { tag: "present"; id: number };

export type ToolClass =
  | "observation"
  | "literature"
  | "compute"
  | "unclassified";

export type EvidenceStatus =
  | "valid"
  | "empty"
  | "error"
  | "retracted";

export interface EvidenceRecord {
  id: number;
  toolClass: ToolClass;
  status: EvidenceStatus;
  derivedFrom: number[];
  supersededBy: OptId;
}

export type ClaimKind =
  | "observed"
  | "declared"
  | "derived"
  | "marked";

export type ClaimStatus =
  | "certified"
  | "inferred"
  | "unverified"
  | "premise_failed"
  | "rejected"
  | "superseded"
  | "retracted";

export interface ClaimRecord {
  id: number;
  claimedKind: ClaimKind;
  effectiveKind: ClaimKind;
  evidenceId: OptId;
  anchorVerified: boolean;
  hasLocator: boolean;
  premiseGroups: number[][];
  supersedes: OptId;
  supersededBy: OptId;
  retracted: boolean;
  status: ClaimStatus;
}

export interface Ledger {
  evidence: EvidenceRecord[];
  claims: ClaimRecord[];
}

export interface LedgerSummary {
  observed: number;
  declared: number;
  derived: number;
  marked: number;
  certified: number;
  inferred: number;
  unverified: number;
  premiseFailed: number;
  rejected: number;
  superseded: number;
  retracted: number;
  totalActive: number;
  hasFailures: boolean;
}

// ---------------------------------------------------------------------------
// Basic Predicates (definitional contracts -> Quint pure defs)
// ---------------------------------------------------------------------------

//@ pure
export function isFailingStatus(s: ClaimStatus): boolean {
  //@ ensures \result === (s === "rejected" || s === "unverified" || s === "premise_failed" || s === "retracted")
  return (
    s === "rejected" ||
    s === "unverified" ||
    s === "premise_failed" ||
    s === "retracted"
  );
}

//@ pure
export function isBrokenPremiseStatus(s: ClaimStatus): boolean {
  //@ ensures \result === (s === "rejected" || s === "unverified" || s === "premise_failed" || s === "retracted" || s === "superseded")
  return (
    s === "rejected" ||
    s === "unverified" ||
    s === "premise_failed" ||
    s === "retracted" ||
    s === "superseded"
  );
}

//@ pure
export function isActiveStatus(s: ClaimStatus): boolean {
  //@ ensures \result === (s !== "superseded")
  return s !== "superseded";
}

//@ pure
export function isEvidenceHealthy(ev: EvidenceRecord): boolean {
  //@ ensures \result === (ev.status === "valid" && ev.supersededBy.tag === "absent")
  return ev.status === "valid" && ev.supersededBy.tag === "absent";
}

//@ pure
export function hasEvidenceId(evidence: EvidenceRecord[], opt: OptId): boolean {
  //@ ensures \result === (opt.tag === "present" && 0 <= opt.id && opt.id < evidence.length)
  return opt.tag === "present" && 0 <= opt.id && opt.id < evidence.length;
}

//@ pure
export function evidenceUsable(evidence: EvidenceRecord[], opt: OptId): boolean {
  //@ ensures \result === (opt.tag === "present" && 0 <= opt.id && opt.id < evidence.length && isEvidenceHealthy(evidence[opt.id]))
  return (
    opt.tag === "present" &&
    0 <= opt.id &&
    opt.id < evidence.length &&
    isEvidenceHealthy(evidence[opt.id])
  );
}

//@ pure
export function evidenceIdsFrom(evidence: EvidenceRecord[], idx: number): boolean {
  //@ requires 0 <= idx && idx <= evidence.length
  //@ ensures \result === forall(i, idx <= i && i < evidence.length ==> evidence[i].id === i)
  //@ decreases evidence.length - idx
  if (idx === evidence.length) return true;
  return evidence[idx].id === idx && evidenceIdsFrom(evidence, idx + 1);
}

//@ pure
export function evidenceIdsWellFormed(evidence: EvidenceRecord[]): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < evidence.length ==> evidence[i].id === i)
  return evidenceIdsFrom(evidence, 0);
}

//@ pure
export function claimIdsFrom(claims: ClaimRecord[], idx: number): boolean {
  //@ requires 0 <= idx && idx <= claims.length
  //@ ensures \result === forall(i, idx <= i && i < claims.length ==> claims[i].id === i)
  //@ decreases claims.length - idx
  if (idx === claims.length) return true;
  return claims[idx].id === idx && claimIdsFrom(claims, idx + 1);
}

//@ pure
export function claimIdsWellFormed(claims: ClaimRecord[]): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < claims.length ==> claims[i].id === i)
  return claimIdsFrom(claims, 0);
}

//@ pure
export function isOptId(opt: OptId, target: number): boolean {
  //@ ensures \result === (opt.tag === "present" && opt.id === target)
  return opt.tag === "present" && opt.id === target;
}

//@ pure
export function claimSupersedeLinkOk(claims: ClaimRecord[], i: number): boolean {
  //@ requires 0 <= i && i < claims.length
  //@ ensures \result === ((claims[i].supersededBy.tag === "present" ==> (i < claims[i].supersededBy.id && claims[i].supersededBy.id < claims.length && claims[claims[i].supersededBy.id].supersedes.tag === "present" && claims[claims[i].supersededBy.id].supersedes.id === i)) && (claims[i].supersedes.tag === "present" ==> (0 <= claims[i].supersedes.id && claims[i].supersedes.id < i && claims[claims[i].supersedes.id].supersededBy.tag === "present" && claims[claims[i].supersedes.id].supersededBy.id === i)))
  const c = claims[i];
  const fwdOk =
    c.supersededBy.tag === "absent" ||
    (i < c.supersededBy.id &&
      c.supersededBy.id < claims.length &&
      isOptId(claims[c.supersededBy.id].supersedes, i));
  const bwdOk =
    c.supersedes.tag === "absent" ||
    (0 <= c.supersedes.id &&
      c.supersedes.id < i &&
      isOptId(claims[c.supersedes.id].supersededBy, i));
  return fwdOk && bwdOk;
}

//@ pure
export function supersedeLinksSymmetricFrom(claims: ClaimRecord[], idx: number): boolean {
  //@ requires 0 <= idx && idx <= claims.length
  //@ ensures \result === forall(i, idx <= i && i < claims.length ==> claimSupersedeLinkOk(claims, i))
  //@ decreases claims.length - idx
  if (idx === claims.length) return true;
  return claimSupersedeLinkOk(claims, idx) && supersedeLinksSymmetricFrom(claims, idx + 1);
}

//@ pure
export function supersedeLinksSymmetric(claims: ClaimRecord[]): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < claims.length ==> claimSupersedeLinkOk(claims, i))
  return supersedeLinksSymmetricFrom(claims, 0);
}

//@ pure
export function allDerivedInputsHealthy(
  evidence: EvidenceRecord[],
  derivedFrom: number[],
  selfId: number
): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < derivedFrom.length ==> (0 <= derivedFrom[i] && derivedFrom[i] < selfId && derivedFrom[i] < evidence.length && isEvidenceHealthy(evidence[derivedFrom[i]])))
  //@ decreases derivedFrom.length
  if (derivedFrom.length === 0) return true;
  const dep = derivedFrom[0];
  return (
    0 <= dep &&
    dep < selfId &&
    dep < evidence.length &&
    isEvidenceHealthy(evidence[dep]) &&
    allDerivedInputsHealthy(evidence, derivedFrom.slice(1), selfId)
  );
}

//@ pure
export function allPremiseRefsInOrder(
  premises: number[],
  selfId: number,
  claimCount: number
): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < premises.length ==> (0 <= premises[i] && premises[i] < selfId && premises[i] < claimCount))
  //@ decreases premises.length
  if (premises.length === 0) return true;
  const p = premises[0];
  return (
    0 <= p &&
    p < selfId &&
    p < claimCount &&
    allPremiseRefsInOrder(premises.slice(1), selfId, claimCount)
  );
}

//@ pure
export function hasBrokenPremise(
  claims: ClaimRecord[],
  premises: number[]
): boolean {
  //@ requires forall(i, 0 <= i && i < premises.length ==> (0 <= premises[i] && premises[i] < claims.length))
  //@ ensures \result === exists(i, 0 <= i && i < premises.length && isBrokenPremiseStatus(claims[premises[i]].status))
  //@ decreases premises.length
  if (premises.length === 0) return false;
  return (
    isBrokenPremiseStatus(claims[premises[0]].status) ||
    hasBrokenPremise(claims, premises.slice(1))
  );
}

//@ pure
export function hasInferredPremise(
  claims: ClaimRecord[],
  premises: number[]
): boolean {
  //@ requires forall(i, 0 <= i && i < premises.length ==> (0 <= premises[i] && premises[i] < claims.length))
  //@ ensures \result === exists(i, 0 <= i && i < premises.length && claims[premises[i]].status === "inferred")
  //@ decreases premises.length
  if (premises.length === 0) return false;
  return (
    claims[premises[0]].status === "inferred" ||
    hasInferredPremise(claims, premises.slice(1))
  );
}

//@ pure
export function isGroupHealthy(
  claims: ClaimRecord[],
  grp: number[],
  selfId: number
): boolean {
  //@ ensures \result === forall(j, 0 <= j && j < grp.length ==> (0 <= grp[j] && grp[j] < selfId && grp[j] < claims.length && !isBrokenPremiseStatus(claims[grp[j]].status)))
  //@ decreases grp.length
  if (grp.length === 0) return true;
  const p = grp[0];
  return (
    0 <= p &&
    p < selfId &&
    p < claims.length &&
    !isBrokenPremiseStatus(claims[p].status) &&
    isGroupHealthy(claims, grp.slice(1), selfId)
  );
}

//@ pure
export function isGroupCertified(
  claims: ClaimRecord[],
  grp: number[],
  selfId: number
): boolean {
  //@ ensures \result === forall(j, 0 <= j && j < grp.length ==> (0 <= grp[j] && grp[j] < selfId && grp[j] < claims.length && !isBrokenPremiseStatus(claims[grp[j]].status) && claims[grp[j]].status !== "inferred"))
  //@ decreases grp.length
  if (grp.length === 0) return true;
  const p = grp[0];
  return (
    0 <= p &&
    p < selfId &&
    p < claims.length &&
    !isBrokenPremiseStatus(claims[p].status) &&
    claims[p].status !== "inferred" &&
    isGroupCertified(claims, grp.slice(1), selfId)
  );
}

//@ pure
export function allPremiseGroupsWellFormed(
  premiseGroups: number[][],
  selfId: number,
  claimCount: number
): boolean {
  //@ ensures \result === forall(g, 0 <= g && g < premiseGroups.length ==> (premiseGroups[g].length > 0 && forall(j, 0 <= j && j < premiseGroups[g].length ==> (0 <= premiseGroups[g][j] && premiseGroups[g][j] < selfId && premiseGroups[g][j] < claimCount))))
  //@ decreases premiseGroups.length
  if (premiseGroups.length === 0) return true;
  const grp = premiseGroups[0];
  return (
    grp.length > 0 &&
    allPremiseRefsInOrder(grp, selfId, claimCount) &&
    allPremiseGroupsWellFormed(premiseGroups.slice(1), selfId, claimCount)
  );
}

//@ pure
export function hasHealthyPremiseGroup(
  claims: ClaimRecord[],
  premiseGroups: number[][],
  selfId: number
): boolean {
  //@ ensures \result === exists(g, 0 <= g && g < premiseGroups.length && premiseGroups[g].length > 0 && isGroupHealthy(claims, premiseGroups[g], selfId))
  //@ decreases premiseGroups.length
  if (premiseGroups.length === 0) return false;
  const g0 = premiseGroups[0];
  return (
    (g0.length > 0 && isGroupHealthy(claims, g0, selfId)) ||
    hasHealthyPremiseGroup(claims, premiseGroups.slice(1), selfId)
  );
}

//@ pure
export function hasCertifiedPremiseGroup(
  claims: ClaimRecord[],
  premiseGroups: number[][],
  selfId: number
): boolean {
  //@ ensures \result === exists(g, 0 <= g && g < premiseGroups.length && premiseGroups[g].length > 0 && isGroupCertified(claims, premiseGroups[g], selfId))
  //@ decreases premiseGroups.length
  if (premiseGroups.length === 0) return false;
  const g0 = premiseGroups[0];
  return (
    (g0.length > 0 && isGroupCertified(claims, g0, selfId)) ||
    hasCertifiedPremiseGroup(claims, premiseGroups.slice(1), selfId)
  );
}

// ---------------------------------------------------------------------------
// Core Epistemic Rules (Anti-laundering, Local Grounding, Propagation)
// ---------------------------------------------------------------------------

/**
 * Enforce tool-class anti-laundering:
 * - Compute outputs claimed as `observed` are reclassified as `derived`.
 * - Literature outputs claimed as `observed` are reclassified as `declared`.
 */
//@ pure
export function resolveEffectiveKind(
  claimedKind: ClaimKind,
  hasEv: boolean,
  toolClass: ToolClass
): ClaimKind {
  //@ ensures (claimedKind === "observed" && hasEv && toolClass === "compute") ==> \result === "derived"
  //@ ensures (claimedKind === "observed" && hasEv && toolClass === "literature") ==> \result === "declared"
  //@ ensures !(claimedKind === "observed" && hasEv && (toolClass === "compute" || toolClass === "literature")) ==> \result === claimedKind
  if (claimedKind === "observed" && hasEv) {
    if (toolClass === "compute") return "derived";
    if (toolClass === "literature") return "declared";
  }
  return claimedKind;
}

/**
 * Compute single-claim local status before DAG premise propagation.
 * Mechanically enforces:
 * - `marked` can never reach `certified`.
 * - `observed` requires usable `observation` evidence + verified anchor (fail-closed on `unclassified`).
 * - `declared` requires usable non-`compute` evidence + verified anchor.
 * - `derived` without compute evidence is capped at `inferred` (requires >=1 premise).
 */
//@ pure
export function computeLocalStatus(
  effectiveKind: ClaimKind,
  evidence: EvidenceRecord[],
  evidenceId: OptId,
  anchorVerified: boolean,
  premisesLen: number,
  retracted: boolean,
  isSuperseded: boolean
): ClaimStatus {
  //@ ensures isSuperseded ==> \result === "superseded"
  //@ ensures (!isSuperseded && retracted) ==> \result === "retracted"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "marked") ==> (\result === "inferred" || \result === "rejected")
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "marked" && premisesLen === 0) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "marked" && premisesLen > 0 && evidenceId.tag === "present" && !evidenceUsable(evidence, evidenceId)) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "marked" && premisesLen > 0 && (evidenceId.tag === "absent" || evidenceUsable(evidence, evidenceId))) ==> \result === "inferred"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "observed" && (!evidenceUsable(evidence, evidenceId) || evidence[evidenceId.id].toolClass !== "observation")) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "observed" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass === "observation" && !anchorVerified) ==> \result === "unverified"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "observed" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass === "observation" && anchorVerified) ==> \result === "certified"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "declared" && (!evidenceUsable(evidence, evidenceId) || evidence[evidenceId.id].toolClass === "compute")) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "declared" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass !== "compute" && !anchorVerified) ==> \result === "unverified"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "declared" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass !== "compute" && anchorVerified) ==> \result === "certified"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "absent" && premisesLen === 0) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "absent" && premisesLen > 0) ==> \result === "inferred"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "present" && !evidenceUsable(evidence, evidenceId)) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "present" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass !== "compute" && premisesLen === 0) ==> \result === "rejected"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "present" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass !== "compute" && premisesLen > 0 && !anchorVerified) ==> \result === "unverified"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "present" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass !== "compute" && premisesLen > 0 && anchorVerified) ==> \result === "inferred"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "present" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass === "compute" && !anchorVerified) ==> \result === "unverified"
  //@ ensures (!isSuperseded && !retracted && effectiveKind === "derived" && evidenceId.tag === "present" && evidenceUsable(evidence, evidenceId) && evidence[evidenceId.id].toolClass === "compute" && anchorVerified) ==> \result === "certified"
  if (isSuperseded) return "superseded";
  if (retracted) return "retracted";

  if (effectiveKind === "observed") {
    if (evidenceId.tag !== "present" || !evidenceUsable(evidence, evidenceId)) return "rejected";
    if (evidence[evidenceId.id].toolClass !== "observation") return "rejected";
    if (!anchorVerified) return "unverified";
    return "certified";
  }

  if (effectiveKind === "declared") {
    if (evidenceId.tag !== "present" || !evidenceUsable(evidence, evidenceId)) return "rejected";
    if (evidence[evidenceId.id].toolClass === "compute") return "rejected";
    if (!anchorVerified) return "unverified";
    return "certified";
  }

  if (effectiveKind === "derived") {
    if (evidenceId.tag === "absent") {
      if (premisesLen === 0) return "rejected";
      return "inferred";
    }
    if (!evidenceUsable(evidence, evidenceId)) return "rejected";
    if (evidence[evidenceId.id].toolClass !== "compute") {
      if (premisesLen === 0) return "rejected";
      if (!anchorVerified) return "unverified";
      return "inferred";
    }
    if (!anchorVerified) return "unverified";
    return "certified";
  }

  // effectiveKind === "marked"
  if (premisesLen === 0) return "rejected";
  if (evidenceId.tag === "present" && !evidenceUsable(evidence, evidenceId)) {
    return "rejected";
  }
  return "inferred";
}

/**
 * Combine local status with DAG checks, Rule 5 failure propagation, and
 * the epistemic ceiling (`derived` resting on an `inferred` premise caps at `inferred`).
 */
//@ pure
export function propagateClaimStatus(
  localStatus: ClaimStatus,
  premisesOrdered: boolean,
  anyBrokenPremise: boolean,
  anyInferredPremise: boolean
): ClaimStatus {
  //@ ensures (localStatus === "superseded" || localStatus === "retracted") ==> \result === localStatus
  //@ ensures (localStatus !== "superseded" && localStatus !== "retracted" && !premisesOrdered) ==> \result === "rejected"
  //@ ensures (localStatus !== "superseded" && localStatus !== "retracted" && premisesOrdered && (localStatus === "rejected" || localStatus === "unverified")) ==> \result === localStatus
  //@ ensures (localStatus !== "superseded" && localStatus !== "retracted" && premisesOrdered && (localStatus === "certified" || localStatus === "inferred") && anyBrokenPremise) ==> \result === "premise_failed"
  //@ ensures (localStatus === "certified" && premisesOrdered && !anyBrokenPremise && anyInferredPremise) ==> \result === "inferred"
  //@ ensures (localStatus === "certified" && premisesOrdered && !anyBrokenPremise && !anyInferredPremise) ==> \result === "certified"
  //@ ensures (localStatus === "inferred" && premisesOrdered && !anyBrokenPremise) ==> \result === "inferred"
  //@ ensures (localStatus === "premise_failed" && premisesOrdered) ==> \result === "premise_failed"
  if (localStatus === "superseded" || localStatus === "retracted") {
    return localStatus;
  }
  if (!premisesOrdered) {
    return "rejected";
  }
  if (
    localStatus === "rejected" ||
    localStatus === "unverified" ||
    localStatus === "premise_failed"
  ) {
    return localStatus;
  }
  if (anyBrokenPremise) {
    return "premise_failed";
  }
  if (localStatus === "certified" && anyInferredPremise) {
    return "inferred";
  }
  return localStatus;
}

// ---------------------------------------------------------------------------
// Ledger Recomputation (Bottom-up Exact Fixpoint over DAG-ordered Indices)
// ---------------------------------------------------------------------------

/**
 * Propagate evidence retractions forward along `derivedFrom` chains.
 * Because valid `derivedFrom` references strictly earlier indices (`d < i`),
 * a single bottom-up pass reaches the exact transitive fixpoint.
 */
export function recomputeEvidence(evidence: EvidenceRecord[]): EvidenceRecord[] {
  //@ requires forall(i, 0 <= i && i < evidence.length ==> evidence[i].id === i)
  //@ ensures \result.length === evidence.length
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].toolClass === evidence[i].toolClass)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].derivedFrom === evidence[i].derivedFrom)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> (isEvidenceHealthy(\result[i]) ==> isEvidenceHealthy(evidence[i])))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> (isEvidenceHealthy(\result[i]) ==> forall(j, 0 <= j && j < \result[i].derivedFrom.length ==> (0 <= \result[i].derivedFrom[j] && \result[i].derivedFrom[j] < i && isEvidenceHealthy(\result[\result[i].derivedFrom[j]])))))
  const out: EvidenceRecord[] = [];
  let i = 0;
  while (i < evidence.length) {
    //@ invariant 0 <= i && i <= evidence.length
    //@ invariant out.length === i
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].id === k)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].toolClass === evidence[k].toolClass)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].derivedFrom === evidence[k].derivedFrom)
    //@ invariant forall(k, 0 <= k && k < i ==> (isEvidenceHealthy(out[k]) ==> isEvidenceHealthy(evidence[k])))
    //@ invariant forall(k, 0 <= k && k < i ==> (isEvidenceHealthy(out[k]) ==> forall(j, 0 <= j && j < out[k].derivedFrom.length ==> (0 <= out[k].derivedFrom[j] && out[k].derivedFrom[j] < k && isEvidenceHealthy(out[out[k].derivedFrom[j]])))))
    //@ decreases evidence.length - i
    const ev = evidence[i];
    if (isEvidenceHealthy(ev) && !allDerivedInputsHealthy(out, ev.derivedFrom, i)) {
      out.push({
        id: ev.id,
        toolClass: ev.toolClass,
        status: "retracted",
        derivedFrom: ev.derivedFrom,
        supersededBy: ev.supersededBy,
      });
    } else {
      out.push(ev);
    }
    i = i + 1;
  }
  return out;
}

/**
 * Recompute all claim effectiveKinds and statuses bottom-up.
 * Proven invariants on the resulting claims array:
 * - No `marked` claim is `certified`.
 * - No `observed` claim is backed by `compute` or `unclassified` evidence and `certified`.
 * - Every `certified` `observed`/`declared` claim has usable evidence and verified anchor.
 * - No `certified` claim has an `inferred` premise (epistemic ceiling).
 * - No `certified` or `inferred` claim has a broken/superseded/out-of-order premise (Rule 5).
 */
export function recomputeClaims(
  evidence: EvidenceRecord[],
  claims: ClaimRecord[]
): ClaimRecord[] {
  //@ requires forall(i, 0 <= i && i < evidence.length ==> evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < claims.length ==> claims[i].id === i)
  //@ ensures \result.length === claims.length
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].claimedKind === claims[i].claimedKind)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].evidenceId === claims[i].evidenceId)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].premiseGroups === claims[i].premiseGroups)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].supersedes === claims[i].supersedes)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].supersededBy === claims[i].supersededBy)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> (\result[i].effectiveKind === "marked" ==> \result[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" && \result[i].effectiveKind === "observed") ==> (evidenceUsable(evidence, \result[i].evidenceId) && evidence[\result[i].evidenceId.id].toolClass === "observation" && \result[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" && \result[i].effectiveKind === "declared") ==> (evidenceUsable(evidence, \result[i].evidenceId) && evidence[\result[i].evidenceId.id].toolClass !== "compute" && \result[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" && \result[i].effectiveKind === "derived") ==> (evidenceUsable(evidence, \result[i].evidenceId) && evidence[\result[i].evidenceId.id].toolClass === "compute" && \result[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" || \result[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result[i].premiseGroups, i, \result.length)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> (((\result[i].status === "certified" || \result[i].status === "inferred") && \result[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result, \result[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" && \result[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result, \result[i].premiseGroups, i)))
  const out: ClaimRecord[] = [];
  let i = 0;
  while (i < claims.length) {
    //@ invariant 0 <= i && i <= claims.length
    //@ invariant out.length === i
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].id === k)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].claimedKind === claims[k].claimedKind)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].evidenceId === claims[k].evidenceId)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].premiseGroups === claims[k].premiseGroups)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].supersedes === claims[k].supersedes)
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].supersededBy === claims[k].supersededBy)
    //@ invariant forall(k, 0 <= k && k < i ==> (out[k].effectiveKind === "marked" ==> out[k].status !== "certified"))
    //@ invariant forall(k, 0 <= k && k < i ==> ((out[k].status === "certified" && out[k].effectiveKind === "observed") ==> (evidenceUsable(evidence, out[k].evidenceId) && evidence[out[k].evidenceId.id].toolClass === "observation" && out[k].anchorVerified)))
    //@ invariant forall(k, 0 <= k && k < i ==> ((out[k].status === "certified" && out[k].effectiveKind === "declared") ==> (evidenceUsable(evidence, out[k].evidenceId) && evidence[out[k].evidenceId.id].toolClass !== "compute" && out[k].anchorVerified)))
    //@ invariant forall(k, 0 <= k && k < i ==> ((out[k].status === "certified" && out[k].effectiveKind === "derived") ==> (evidenceUsable(evidence, out[k].evidenceId) && evidence[out[k].evidenceId.id].toolClass === "compute" && out[k].anchorVerified)))
    //@ invariant forall(k, 0 <= k && k < i ==> ((out[k].status === "certified" || out[k].status === "inferred") ==> allPremiseGroupsWellFormed(out[k].premiseGroups, k, i)))
    //@ invariant forall(k, 0 <= k && k < i ==> (((out[k].status === "certified" || out[k].status === "inferred") && out[k].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(out, out[k].premiseGroups, k)))
    //@ invariant forall(k, 0 <= k && k < i ==> ((out[k].status === "certified" && out[k].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(out, out[k].premiseGroups, k)))
    //@ decreases claims.length - i
    const c = claims[i];
    const hasEv = hasEvidenceId(evidence, c.evidenceId);
    const tc: ToolClass =
      c.evidenceId.tag === "present" && hasEv
        ? evidence[c.evidenceId.id].toolClass
        : "unclassified";
    const effKind = resolveEffectiveKind(c.claimedKind, hasEv, tc);
    const isSup = c.supersededBy.tag === "present";
    const localSt = computeLocalStatus(
      effKind,
      evidence,
      c.evidenceId,
      c.anchorVerified,
      c.premiseGroups.length,
      c.retracted,
      isSup
    );
    const ordered = allPremiseGroupsWellFormed(c.premiseGroups, i, out.length);
    const brokenP =
      ordered && c.premiseGroups.length > 0
        ? !hasHealthyPremiseGroup(out, c.premiseGroups, i)
        : false;
    const inferredP =
      ordered && c.premiseGroups.length > 0 && !brokenP
        ? !hasCertifiedPremiseGroup(out, c.premiseGroups, i)
        : false;
    const finalSt = propagateClaimStatus(localSt, ordered, brokenP, inferredP);

    out.push({
      id: c.id,
      claimedKind: c.claimedKind,
      effectiveKind: effKind,
      evidenceId: c.evidenceId,
      anchorVerified: c.anchorVerified,
      hasLocator: c.hasLocator,
      premiseGroups: c.premiseGroups,
      supersedes: c.supersedes,
      supersededBy: c.supersededBy,
      retracted: c.retracted,
      status: finalSt,
    });
    i = i + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// State Machine Entrypoints: emptyLedger() & apply(ledger, op)
// ---------------------------------------------------------------------------

export function emptyLedger(): Ledger {
  //@ ensures \result.evidence.length === 0
  //@ ensures \result.claims.length === 0
  //@ ensures supersedeLinksSymmetric(\result.claims)
  return { evidence: [], claims: [] };
}

export function recordEvidence(
  ledger: Ledger,
  toolClass: ToolClass,
  status: EvidenceStatus,
  derivedFrom: number[]
): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length + 1
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> (isEvidenceHealthy(\result.evidence[i]) ==> forall(j, 0 <= j && j < \result.evidence[i].derivedFrom.length ==> (0 <= \result.evidence[i].derivedFrom[j] && \result.evidence[i].derivedFrom[j] < i && isEvidenceHealthy(\result.evidence[\result.evidence[i].derivedFrom[j]])))))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const nextEv: EvidenceRecord = {
    id: ledger.evidence.length,
    toolClass,
    status,
    derivedFrom,
    supersededBy: { tag: "absent" },
  };
  const evidence = recomputeEvidence([...ledger.evidence, nextEv]);
  const claims = recomputeClaims(evidence, ledger.claims);
  return { evidence, claims };
}

export function retractEvidence(ledger: Ledger, evidenceId: number): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures (0 <= evidenceId && evidenceId < \result.evidence.length) ==> !isEvidenceHealthy(\result.evidence[evidenceId])
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> (isEvidenceHealthy(\result.evidence[i]) ==> forall(j, 0 <= j && j < \result.evidence[i].derivedFrom.length ==> (0 <= \result.evidence[i].derivedFrom[j] && \result.evidence[i].derivedFrom[j] < i && isEvidenceHealthy(\result.evidence[\result.evidence[i].derivedFrom[j]])))))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const rawEvidence: EvidenceRecord[] = [];
  let i = 0;
  while (i < ledger.evidence.length) {
    //@ invariant 0 <= i && i <= ledger.evidence.length
    //@ invariant rawEvidence.length === i
    //@ invariant forall(k, 0 <= k && k < i ==> rawEvidence[k].id === k)
    //@ invariant (0 <= evidenceId && evidenceId < i) ==> !isEvidenceHealthy(rawEvidence[evidenceId])
    //@ decreases ledger.evidence.length - i
    const ev = ledger.evidence[i];
    if (i === evidenceId) {
      rawEvidence.push({
        id: ev.id,
        toolClass: ev.toolClass,
        status: "retracted",
        derivedFrom: ev.derivedFrom,
        supersededBy: ev.supersededBy,
      });
    } else {
      rawEvidence.push(ev);
    }
    i = i + 1;
  }
  const evidence = recomputeEvidence(rawEvidence);
  const claims = recomputeClaims(evidence, ledger.claims);
  return { evidence, claims };
}

export function assertClaim(
  ledger: Ledger,
  claimedKind: ClaimKind,
  evidenceId: OptId,
  anchorVerified: boolean,
  hasLocator: boolean,
  premiseGroups: number[][]
): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length + 1
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> (isEvidenceHealthy(\result.evidence[i]) ==> forall(j, 0 <= j && j < \result.evidence[i].derivedFrom.length ==> (0 <= \result.evidence[i].derivedFrom[j] && \result.evidence[i].derivedFrom[j] < i && isEvidenceHealthy(\result.evidence[\result.evidence[i].derivedFrom[j]])))))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const nextClaim: ClaimRecord = {
    id: ledger.claims.length,
    claimedKind,
    effectiveKind: claimedKind,
    evidenceId,
    anchorVerified,
    hasLocator,
    premiseGroups,
    supersedes: { tag: "absent" },
    supersededBy: { tag: "absent" },
    retracted: false,
    status: "rejected",
  };
  const evidence = recomputeEvidence(ledger.evidence);
  const claims = recomputeClaims(evidence, [...ledger.claims, nextClaim]);
  return { evidence, claims };
}

export function supersedeClaim(
  ledger: Ledger,
  oldClaimId: number,
  claimedKind: ClaimKind,
  evidenceId: OptId,
  anchorVerified: boolean,
  hasLocator: boolean,
  premiseGroups: number[][]
): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length + 1
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> (isEvidenceHealthy(\result.evidence[i]) ==> forall(j, 0 <= j && j < \result.evidence[i].derivedFrom.length ==> (0 <= \result.evidence[i].derivedFrom[j] && \result.evidence[i].derivedFrom[j] < i && isEvidenceHealthy(\result.evidence[\result.evidence[i].derivedFrom[j]])))))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const newId = ledger.claims.length;
  const canSupersede =
    0 <= oldClaimId &&
    oldClaimId < ledger.claims.length &&
    ledger.claims[oldClaimId].supersededBy.tag === "absent";
  const updatedClaims: ClaimRecord[] = [];
  let i = 0;
  while (i < ledger.claims.length) {
    //@ invariant 0 <= i && i <= ledger.claims.length
    //@ invariant updatedClaims.length === i
    //@ invariant forall(k, 0 <= k && k < i ==> updatedClaims[k].id === k)
    //@ invariant forall(k, 0 <= k && k < i ==> updatedClaims[k].supersedes === ledger.claims[k].supersedes)
    //@ invariant forall(k, 0 <= k && k < i ==> ((canSupersede && k === oldClaimId) ==> (updatedClaims[k].supersededBy.tag === "present" && updatedClaims[k].supersededBy.id === newId)))
    //@ invariant forall(k, 0 <= k && k < i ==> (!(canSupersede && k === oldClaimId) ==> updatedClaims[k].supersededBy === ledger.claims[k].supersededBy))
    //@ decreases ledger.claims.length - i
    const c = ledger.claims[i];
    if (canSupersede && i === oldClaimId) {
      updatedClaims.push({
        id: c.id,
        claimedKind: c.claimedKind,
        effectiveKind: c.effectiveKind,
        evidenceId: c.evidenceId,
        anchorVerified: c.anchorVerified,
        hasLocator: c.hasLocator,
        premiseGroups: c.premiseGroups,
        supersedes: c.supersedes,
        supersededBy: { tag: "present", id: newId },
        retracted: c.retracted,
        status: "superseded",
      });
    } else {
      updatedClaims.push(c);
    }
    i = i + 1;
  }
  const replacement: ClaimRecord = {
    id: newId,
    claimedKind,
    effectiveKind: claimedKind,
    evidenceId,
    anchorVerified,
    hasLocator,
    premiseGroups,
    supersedes: canSupersede ? { tag: "present", id: oldClaimId } : { tag: "absent" },
    supersededBy: { tag: "absent" },
    retracted: false,
    status: "rejected",
  };
  updatedClaims.push(replacement);
  const evidence = recomputeEvidence(ledger.evidence);
  const claims = recomputeClaims(evidence, updatedClaims);
  return { evidence, claims };
}

export function retractClaim(ledger: Ledger, claimId: number): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> (isEvidenceHealthy(\result.evidence[i]) ==> forall(j, 0 <= j && j < \result.evidence[i].derivedFrom.length ==> (0 <= \result.evidence[i].derivedFrom[j] && \result.evidence[i].derivedFrom[j] < i && isEvidenceHealthy(\result.evidence[\result.evidence[i].derivedFrom[j]])))))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const updatedClaims: ClaimRecord[] = [];
  let i = 0;
  while (i < ledger.claims.length) {
    //@ invariant 0 <= i && i <= ledger.claims.length
    //@ invariant updatedClaims.length === i
    //@ invariant forall(k, 0 <= k && k < i ==> updatedClaims[k].id === k)
    //@ invariant forall(k, 0 <= k && k < i ==> updatedClaims[k].supersedes === ledger.claims[k].supersedes)
    //@ invariant forall(k, 0 <= k && k < i ==> updatedClaims[k].supersededBy === ledger.claims[k].supersededBy)
    //@ decreases ledger.claims.length - i
    const c = ledger.claims[i];
    if (i === claimId) {
      updatedClaims.push({
        id: c.id,
        claimedKind: c.claimedKind,
        effectiveKind: c.effectiveKind,
        evidenceId: c.evidenceId,
        anchorVerified: c.anchorVerified,
        hasLocator: c.hasLocator,
        premiseGroups: c.premiseGroups,
        supersedes: c.supersedes,
        supersededBy: c.supersededBy,
        retracted: true,
        status: "retracted",
      });
    } else {
      updatedClaims.push(c);
    }
    i = i + 1;
  }
  const evidence = recomputeEvidence(ledger.evidence);
  const claims = recomputeClaims(evidence, updatedClaims);
  return { evidence, claims };
}

// ---------------------------------------------------------------------------
// Verified Summary Projections (Path B structural list-sum folds -> Quint pure defs)
// ---------------------------------------------------------------------------

//@ pure
export function countByStatus(claims: ClaimRecord[], target: ClaimStatus): number {
  //@ ensures 0 <= \result && \result <= claims.length
  //@ decreases claims.length
  if (claims.length === 0) return 0;
  return (claims[0].status === target ? 1 : 0) + countByStatus(claims.slice(1), target);
}

//@ pure
export function countActiveByKind(claims: ClaimRecord[], target: ClaimKind): number {
  //@ ensures 0 <= \result && \result <= claims.length
  //@ decreases claims.length
  if (claims.length === 0) return 0;
  return (
    (claims[0].status !== "superseded" && claims[0].effectiveKind === target ? 1 : 0) +
    countActiveByKind(claims.slice(1), target)
  );
}

export function summarizeLedger(claims: ClaimRecord[]): LedgerSummary {
  //@ ensures \result.observed + \result.declared + \result.derived + \result.marked === \result.totalActive
  //@ ensures \result.certified + \result.inferred + \result.unverified + \result.premiseFailed + \result.rejected + \result.retracted === \result.totalActive
  //@ ensures \result.totalActive + \result.superseded === claims.length
  //@ ensures \result.hasFailures === (\result.unverified + \result.premiseFailed + \result.rejected > 0)
  let observed = 0;
  let declared = 0;
  let derived = 0;
  let marked = 0;
  let certified = 0;
  let inferred = 0;
  let unverified = 0;
  let premiseFailed = 0;
  let rejected = 0;
  let superseded = 0;
  let retracted = 0;
  let totalActive = 0;

  let i = 0;
  while (i < claims.length) {
    //@ invariant 0 <= i && i <= claims.length
    //@ invariant observed >= 0 && declared >= 0 && derived >= 0 && marked >= 0
    //@ invariant certified >= 0 && inferred >= 0 && unverified >= 0 && premiseFailed >= 0 && rejected >= 0 && superseded >= 0 && retracted >= 0 && totalActive >= 0
    //@ invariant observed + declared + derived + marked === totalActive
    //@ invariant certified + inferred + unverified + premiseFailed + rejected + retracted === totalActive
    //@ invariant totalActive + superseded === i
    //@ decreases claims.length - i
    const c = claims[i];
    if (c.status === "superseded") {
      superseded = superseded + 1;
    } else {
      totalActive = totalActive + 1;
      if (c.effectiveKind === "observed") observed = observed + 1;
      else if (c.effectiveKind === "declared") declared = declared + 1;
      else if (c.effectiveKind === "derived") derived = derived + 1;
      else marked = marked + 1;

      if (c.status === "certified") certified = certified + 1;
      else if (c.status === "inferred") inferred = inferred + 1;
      else if (c.status === "unverified") unverified = unverified + 1;
      else if (c.status === "premise_failed") premiseFailed = premiseFailed + 1;
      else if (c.status === "rejected") rejected = rejected + 1;
      else retracted = retracted + 1;
    }
    i = i + 1;
  }

  return {
    observed,
    declared,
    derived,
    marked,
    certified,
    inferred,
    unverified,
    premiseFailed,
    rejected,
    superseded,
    retracted,
    totalActive,
    hasFailures: unverified + premiseFailed + rejected > 0,
  };
}
