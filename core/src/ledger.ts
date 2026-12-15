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
  | "contested"
  | "defeated"
  | "unverified"
  | "premise_failed"
  | "rejected"
  | "superseded"
  | "retracted";

export type AttackKind = "rebuts" | "undercuts";

export interface AttackRecord {
  id: number;
  attackerId: number;
  targetClaimId: number;
  targetGroupIdx: OptId;
  kind: AttackKind;
  retracted: boolean;
}

export type TriState = "in" | "out" | "undecided";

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
  attacks: AttackRecord[];
}

export interface LedgerSummary {
  observed: number;
  declared: number;
  derived: number;
  marked: number;
  certified: number;
  inferred: number;
  contested: number;
  defeated: number;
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
  //@ ensures \result === (s === "rejected" || s === "unverified" || s === "premise_failed" || s === "retracted" || s === "defeated")
  return (
    s === "rejected" ||
    s === "unverified" ||
    s === "premise_failed" ||
    s === "retracted" ||
    s === "defeated"
  );
}

//@ pure
export function isBrokenPremiseStatus(s: ClaimStatus): boolean {
  //@ ensures \result === (s === "rejected" || s === "unverified" || s === "premise_failed" || s === "retracted" || s === "superseded" || s === "defeated")
  return (
    s === "rejected" ||
    s === "unverified" ||
    s === "premise_failed" ||
    s === "retracted" ||
    s === "superseded" ||
    s === "defeated"
  );
}

//@ pure
export function isStandingStatus(s: ClaimStatus): boolean {
  //@ ensures \result === (s === "certified" || s === "inferred" || s === "contested")
  return s === "certified" || s === "inferred" || s === "contested";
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
  //@ ensures \result === forall(j, 0 <= j && j < grp.length ==> (0 <= grp[j] && grp[j] < selfId && grp[j] < claims.length && !isBrokenPremiseStatus(claims[grp[j]].status) && claims[grp[j]].status !== "inferred" && claims[grp[j]].status !== "contested"))
  //@ decreases grp.length
  if (grp.length === 0) return true;
  const p = grp[0];
  return (
    0 <= p &&
    p < selfId &&
    p < claims.length &&
    !isBrokenPremiseStatus(claims[p].status) &&
    claims[p].status !== "inferred" &&
    claims[p].status !== "contested" &&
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
  //@ ensures (localStatus !== "superseded" && localStatus !== "retracted" && premisesOrdered && (localStatus === "rejected" || localStatus === "unverified" || localStatus === "defeated")) ==> \result === localStatus
  //@ ensures (localStatus !== "superseded" && localStatus !== "retracted" && premisesOrdered && (localStatus === "certified" || localStatus === "inferred" || localStatus === "contested") && anyBrokenPremise) ==> \result === "premise_failed"
  //@ ensures (localStatus === "certified" && premisesOrdered && !anyBrokenPremise && anyInferredPremise) ==> \result === "inferred"
  //@ ensures (localStatus === "certified" && premisesOrdered && !anyBrokenPremise && !anyInferredPremise) ==> \result === "certified"
  //@ ensures (localStatus === "inferred" && premisesOrdered && !anyBrokenPremise) ==> \result === "inferred"
  //@ ensures (localStatus === "contested" && premisesOrdered && !anyBrokenPremise) ==> \result === "contested"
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
    localStatus === "premise_failed" ||
    localStatus === "defeated"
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
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].status !== "contested")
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
    //@ invariant forall(k, 0 <= k && k < i ==> out[k].status !== "contested")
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
// Defeasible Argumentation Core (3-Valued Grounded Extension over Attacks)
// ---------------------------------------------------------------------------

//@ pure
export function attackIdsFrom(attacks: AttackRecord[], idx: number): boolean {
  //@ requires 0 <= idx && idx <= attacks.length
  //@ ensures \result === forall(i, idx <= i && i < attacks.length ==> attacks[i].id === i)
  //@ decreases attacks.length - idx
  if (idx === attacks.length) return true;
  return attacks[idx].id === idx && attackIdsFrom(attacks, idx + 1);
}

//@ pure
export function attackIdsWellFormed(attacks: AttackRecord[]): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < attacks.length ==> attacks[i].id === i)
  return attackIdsFrom(attacks, 0);
}

//@ pure
export function attackTargetsUndercut(
  a: AttackRecord,
  targetClaimId: number,
  groupIdx: OptId,
  claimCount: number
): boolean {
  //@ ensures \result === (!a.retracted && a.kind === "undercuts" && a.targetClaimId === targetClaimId && 0 <= a.attackerId && a.attackerId < claimCount && a.attackerId !== targetClaimId && (a.targetGroupIdx.tag === "absent" || (groupIdx.tag === "present" && a.targetGroupIdx.id === groupIdx.id)))
  return (
    !a.retracted &&
    a.kind === "undercuts" &&
    a.targetClaimId === targetClaimId &&
    0 <= a.attackerId &&
    a.attackerId < claimCount &&
    a.attackerId !== targetClaimId &&
    (a.targetGroupIdx.tag === "absent" ||
      (groupIdx.tag === "present" && a.targetGroupIdx.id === groupIdx.id))
  );
}

//@ pure
export function attackTargetsRebut(
  a: AttackRecord,
  targetClaimId: number,
  claimCount: number
): boolean {
  //@ ensures \result === (!a.retracted && a.kind === "rebuts" && a.targetClaimId === targetClaimId && 0 <= a.attackerId && a.attackerId < claimCount && a.attackerId !== targetClaimId)
  return (
    !a.retracted &&
    a.kind === "rebuts" &&
    a.targetClaimId === targetClaimId &&
    0 <= a.attackerId &&
    a.attackerId < claimCount &&
    a.attackerId !== targetClaimId
  );
}

//@ pure
export function hasInUndercutter(
  attacks: AttackRecord[],
  states: TriState[],
  targetClaimId: number,
  groupIdx: OptId
): boolean {
  //@ ensures \result === exists(i, 0 <= i && i < attacks.length && attackTargetsUndercut(attacks[i], targetClaimId, groupIdx, states.length) && states[attacks[i].attackerId] === "in")
  //@ decreases attacks.length
  if (attacks.length === 0) return false;
  const a = attacks[0];
  return (
    (attackTargetsUndercut(a, targetClaimId, groupIdx, states.length) &&
      states[a.attackerId] === "in") ||
    hasInUndercutter(attacks.slice(1), states, targetClaimId, groupIdx)
  );
}

//@ pure
export function allUndercuttersOut(
  attacks: AttackRecord[],
  states: TriState[],
  targetClaimId: number,
  groupIdx: OptId
): boolean {
  //@ ensures \result === forall(i, 0 <= i && i < attacks.length ==> (attackTargetsUndercut(attacks[i], targetClaimId, groupIdx, states.length) ==> states[attacks[i].attackerId] === "out"))
  //@ decreases attacks.length
  if (attacks.length === 0) return true;
  const a = attacks[0];
  return (
    (!attackTargetsUndercut(a, targetClaimId, groupIdx, states.length) ||
      states[a.attackerId] === "out") &&
    allUndercuttersOut(attacks.slice(1), states, targetClaimId, groupIdx)
  );
}

//@ pure
export function hasInRebutter(
  attacks: AttackRecord[],
  states: TriState[],
  targetClaimId: number
): boolean {
  //@ ensures \result === exists(i, 0 <= i && i < attacks.length && attackTargetsRebut(attacks[i], targetClaimId, states.length) && states[attacks[i].attackerId] === "in")
  //@ decreases attacks.length
  if (attacks.length === 0) return false;
  const a = attacks[0];
  return (
    (attackTargetsRebut(a, targetClaimId, states.length) &&
      states[a.attackerId] === "in") ||
    hasInRebutter(attacks.slice(1), states, targetClaimId)
  );
}

//@ pure
export function allPremisesIn(
  states: TriState[],
  grp: number[],
  selfId: number
): boolean {
  //@ ensures \result === forall(j, 0 <= j && j < grp.length ==> (0 <= grp[j] && grp[j] < selfId && grp[j] < states.length && states[grp[j]] === "in"))
  //@ decreases grp.length
  if (grp.length === 0) return true;
  const p = grp[0];
  return (
    0 <= p &&
    p < selfId &&
    p < states.length &&
    states[p] === "in" &&
    allPremisesIn(states, grp.slice(1), selfId)
  );
}

//@ pure
export function anyPremiseOut(
  states: TriState[],
  grp: number[],
  selfId: number
): boolean {
  //@ ensures \result === exists(j, 0 <= j && j < grp.length && (grp[j] < 0 || grp[j] >= selfId || grp[j] >= states.length || states[grp[j]] === "out"))
  //@ decreases grp.length
  if (grp.length === 0) return false;
  const p = grp[0];
  return (
    p < 0 ||
    p >= selfId ||
    p >= states.length ||
    states[p] === "out" ||
    anyPremiseOut(states, grp.slice(1), selfId)
  );
}

//@ pure
export function hasInGroupFrom(
  states: TriState[],
  attacks: AttackRecord[],
  groups: number[][],
  selfId: number,
  gIdx: number
): boolean {
  //@ requires 0 <= gIdx && gIdx <= groups.length
  //@ decreases groups.length - gIdx
  if (gIdx === groups.length) return false;
  const grp = groups[gIdx];
  const ok =
    grp.length > 0 &&
    allPremisesIn(states, grp, selfId) &&
    allUndercuttersOut(attacks, states, selfId, { tag: "present", id: gIdx });
  return ok || hasInGroupFrom(states, attacks, groups, selfId, gIdx + 1);
}

//@ pure
export function allGroupsOutFrom(
  states: TriState[],
  attacks: AttackRecord[],
  groups: number[][],
  selfId: number,
  gIdx: number
): boolean {
  //@ requires 0 <= gIdx && gIdx <= groups.length
  //@ decreases groups.length - gIdx
  if (gIdx === groups.length) return true;
  const grp = groups[gIdx];
  const knocked =
    grp.length === 0 ||
    anyPremiseOut(states, grp, selfId) ||
    hasInUndercutter(attacks, states, selfId, { tag: "present", id: gIdx });
  return knocked && allGroupsOutFrom(states, attacks, groups, selfId, gIdx + 1);
}

//@ pure
export function hasPremiseInGroupFrom(
  states: TriState[],
  groups: number[][],
  selfId: number,
  gIdx: number
): boolean {
  //@ requires 0 <= gIdx && gIdx <= groups.length
  //@ decreases groups.length - gIdx
  if (gIdx === groups.length) return false;
  const grp = groups[gIdx];
  return (
    (grp.length > 0 && allPremisesIn(states, grp, selfId)) ||
    hasPremiseInGroupFrom(states, groups, selfId, gIdx + 1)
  );
}

//@ pure
export function hasCertifiedNonUndercutGroupFrom(
  claims: ClaimRecord[],
  attacks: AttackRecord[],
  states: TriState[],
  groups: number[][],
  selfId: number,
  gIdx: number
): boolean {
  //@ requires 0 <= gIdx && gIdx <= groups.length
  //@ decreases groups.length - gIdx
  if (gIdx === groups.length) return false;
  const grp = groups[gIdx];
  const ok =
    grp.length > 0 &&
    isGroupCertified(claims, grp, selfId) &&
    allUndercuttersOut(attacks, states, selfId, { tag: "present", id: gIdx });
  return (
    ok ||
    hasCertifiedNonUndercutGroupFrom(claims, attacks, states, groups, selfId, gIdx + 1)
  );
}

//@ pure
export function hasHealthyNonUndercutGroupFrom(
  claims: ClaimRecord[],
  attacks: AttackRecord[],
  states: TriState[],
  groups: number[][],
  selfId: number,
  gIdx: number
): boolean {
  //@ requires 0 <= gIdx && gIdx <= groups.length
  //@ decreases groups.length - gIdx
  if (gIdx === groups.length) return false;
  const grp = groups[gIdx];
  const ok =
    grp.length > 0 &&
    isGroupHealthy(claims, grp, selfId) &&
    allUndercuttersOut(attacks, states, selfId, { tag: "present", id: gIdx });
  return (
    ok ||
    hasHealthyNonUndercutGroupFrom(claims, attacks, states, groups, selfId, gIdx + 1)
  );
}

/**
 * Evaluate defeasible `undercuts` and `rebuts` attacks over base-supported claims
 * via Dung-style 3-valued grounded semantics.
 *
 * Guarantees:
 * - Never upgrades a non-standing claim (rejected/unverified/retracted/superseded/premise_failed).
 * - Never promotes `inferred` or `marked` to `certified`.
 * - Every `certified` claim has no active standing `rebuts` attacker and preserves all grounding invariants.
 * - Multi-level reinstatement (undercutter of an attacker restores the target) resolves deterministically.
 */
export function applyDefeasibleAttacks(
  baseClaims: ClaimRecord[],
  attacks: AttackRecord[]
): ClaimRecord[] {
  //@ requires forall(i, 0 <= i && i < baseClaims.length ==> baseClaims[i].id === i)
  //@ requires forall(i, 0 <= i && i < baseClaims.length ==> baseClaims[i].status !== "contested")
  //@ requires forall(i, 0 <= i && i < baseClaims.length ==> (((baseClaims[i].status === "certified" || baseClaims[i].status === "inferred") && baseClaims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(baseClaims, baseClaims[i].premiseGroups, i)))
  //@ requires forall(i, 0 <= i && i < baseClaims.length ==> ((baseClaims[i].status === "certified" && baseClaims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(baseClaims, baseClaims[i].premiseGroups, i)))
  //@ ensures \result.length === baseClaims.length
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].claimedKind === baseClaims[i].claimedKind)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].effectiveKind === baseClaims[i].effectiveKind)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].evidenceId === baseClaims[i].evidenceId)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].anchorVerified === baseClaims[i].anchorVerified)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].premiseGroups === baseClaims[i].premiseGroups)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].supersedes === baseClaims[i].supersedes)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> \result[i].supersededBy === baseClaims[i].supersededBy)
  //@ ensures forall(i, 0 <= i && i < \result.length ==> (\result[i].status === "certified" ==> baseClaims[i].status === "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" || \result[i].status === "inferred" || \result[i].status === "contested") ==> (baseClaims[i].status === "certified" || baseClaims[i].status === "inferred")))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> (((\result[i].status === "certified" || \result[i].status === "inferred") && \result[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result, \result[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.length ==> ((\result[i].status === "certified" && \result[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result, \result[i].premiseGroups, i)))
  if (attacks.length === 0) {
    return baseClaims;
  }

  // 1. Initialize grounded extension tri-states
  let states: TriState[] = [];
  let idx = 0;
  while (idx < baseClaims.length) {
    //@ invariant 0 <= idx && idx <= baseClaims.length
    //@ invariant states.length === idx
    //@ decreases baseClaims.length - idx
    const st = baseClaims[idx].status;
    if (st === "certified" || st === "inferred") {
      states.push("undecided");
    } else {
      states.push("out");
    }
    idx = idx + 1;
  }

  // 2. Monotone grounded fixpoint (at most baseClaims.length rounds)
  let round = 0;
  let changed = true;
  while (round < baseClaims.length && changed) {
    //@ invariant 0 <= round && round <= baseClaims.length
    //@ invariant states.length === baseClaims.length
    //@ decreases baseClaims.length - round
    const nextStates: TriState[] = [];
    let stepChanged = false;
    let i = 0;
    while (i < baseClaims.length) {
      //@ invariant 0 <= i && i <= baseClaims.length
      //@ invariant nextStates.length === i
      //@ decreases baseClaims.length - i
      const cur = states[i];
      if (cur !== "undecided") {
        nextStates.push(cur);
      } else {
        const c = baseClaims[i];
        let nxt: TriState = "undecided";
        if (c.premiseGroups.length === 0) {
          if (hasInUndercutter(attacks, states, i, { tag: "absent" })) {
            nxt = "out";
          } else if (allUndercuttersOut(attacks, states, i, { tag: "absent" })) {
            nxt = "in";
          }
        } else {
          if (hasInGroupFrom(states, attacks, c.premiseGroups, i, 0)) {
            nxt = "in";
          } else if (allGroupsOutFrom(states, attacks, c.premiseGroups, i, 0)) {
            nxt = "out";
          }
        }
        if (nxt !== cur) {
          stepChanged = true;
        }
        nextStates.push(nxt);
      }
      i = i + 1;
    }
    states = nextStates;
    changed = stepChanged;
    round = round + 1;
  }

  // 3. Project grounded states + rebuttals + epistemic ceiling bottom-up
  const out: ClaimRecord[] = [];
  let k = 0;
  while (k < baseClaims.length) {
    //@ invariant 0 <= k && k <= baseClaims.length
    //@ invariant out.length === k
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].id === m)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].claimedKind === baseClaims[m].claimedKind)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].effectiveKind === baseClaims[m].effectiveKind)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].evidenceId === baseClaims[m].evidenceId)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].anchorVerified === baseClaims[m].anchorVerified)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].premiseGroups === baseClaims[m].premiseGroups)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].supersedes === baseClaims[m].supersedes)
    //@ invariant forall(m, 0 <= m && m < k ==> out[m].supersededBy === baseClaims[m].supersededBy)
    //@ invariant forall(m, 0 <= m && m < k ==> (out[m].status === "certified" ==> baseClaims[m].status === "certified"))
    //@ invariant forall(m, 0 <= m && m < k ==> ((out[m].status === "certified" || out[m].status === "inferred" || out[m].status === "contested") ==> (baseClaims[m].status === "certified" || baseClaims[m].status === "inferred")))
    //@ invariant forall(m, 0 <= m && m < k ==> (((out[m].status === "certified" || out[m].status === "inferred") && out[m].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(out, out[m].premiseGroups, m)))
    //@ invariant forall(m, 0 <= m && m < k ==> ((out[m].status === "certified" && out[m].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(out, out[m].premiseGroups, m)))
    //@ decreases baseClaims.length - k
    const c = baseClaims[k];
    let finalSt: ClaimStatus = c.status;
    if (c.status === "certified" || c.status === "inferred") {
      const tri = states[k];
      if (tri === "out") {
        if (c.premiseGroups.length === 0) {
          finalSt = "defeated";
        } else if (hasPremiseInGroupFrom(states, c.premiseGroups, k, 0)) {
          finalSt = "defeated";
        } else {
          finalSt = "premise_failed";
        }
      } else if (tri === "undecided") {
        finalSt = "contested";
      } else {
        // tri === "in"
        const rebutted = hasInRebutter(attacks, states, k);
        if (rebutted) {
          finalSt = "contested";
        } else if (c.premiseGroups.length === 0) {
          finalSt = c.status;
        } else if (!hasHealthyPremiseGroup(out, c.premiseGroups, k)) {
          finalSt = "premise_failed";
        } else if (
          c.status === "certified" &&
          hasCertifiedPremiseGroup(out, c.premiseGroups, k) &&
          hasCertifiedNonUndercutGroupFrom(out, attacks, states, c.premiseGroups, k, 0)
        ) {
          finalSt = "certified";
        } else {
          finalSt = "inferred";
        }
      }
    }

    out.push({
      id: c.id,
      claimedKind: c.claimedKind,
      effectiveKind: c.effectiveKind,
      evidenceId: c.evidenceId,
      anchorVerified: c.anchorVerified,
      hasLocator: c.hasLocator,
      premiseGroups: c.premiseGroups,
      supersedes: c.supersedes,
      supersededBy: c.supersededBy,
      retracted: c.retracted,
      status: finalSt,
    });
    k = k + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// State Machine Entrypoints: emptyLedger() & apply(ledger, op)
// ---------------------------------------------------------------------------

export function emptyLedger(): Ledger {
  //@ ensures \result.evidence.length === 0
  //@ ensures \result.claims.length === 0
  //@ ensures \result.attacks.length === 0
  //@ ensures supersedeLinksSymmetric(\result.claims)
  return { evidence: [], claims: [], attacks: [] };
}

export function recordEvidence(
  ledger: Ledger,
  toolClass: ToolClass,
  status: EvidenceStatus,
  derivedFrom: number[]
): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length + 1
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures \result.attacks.length === ledger.attacks.length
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
  const baseClaims = recomputeClaims(evidence, ledger.claims);
  const claims = applyDefeasibleAttacks(baseClaims, ledger.attacks);
  return { evidence, claims, attacks: ledger.attacks };
}

export function retractEvidence(ledger: Ledger, evidenceId: number): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures \result.attacks.length === ledger.attacks.length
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
  const baseClaims = recomputeClaims(evidence, ledger.claims);
  const claims = applyDefeasibleAttacks(baseClaims, ledger.attacks);
  return { evidence, claims, attacks: ledger.attacks };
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
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length + 1
  //@ ensures \result.attacks.length === ledger.attacks.length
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
  const baseClaims = recomputeClaims(evidence, [...ledger.claims, nextClaim]);
  const claims = applyDefeasibleAttacks(baseClaims, ledger.attacks);
  return { evidence, claims, attacks: ledger.attacks };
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
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length + 1
  //@ ensures \result.attacks.length === ledger.attacks.length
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
  const baseClaims = recomputeClaims(evidence, updatedClaims);
  const claims = applyDefeasibleAttacks(baseClaims, ledger.attacks);
  return { evidence, claims, attacks: ledger.attacks };
}

export function retractClaim(ledger: Ledger, claimId: number): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures \result.attacks.length === ledger.attacks.length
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
  const baseClaims = recomputeClaims(evidence, updatedClaims);
  const claims = applyDefeasibleAttacks(baseClaims, ledger.attacks);
  return { evidence, claims, attacks: ledger.attacks };
}

export function assertAttack(
  ledger: Ledger,
  attackerId: number,
  targetClaimId: number,
  targetGroupIdx: OptId,
  kind: AttackKind
): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures \result.attacks.length === ledger.attacks.length + 1
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const nextAttack: AttackRecord = {
    id: ledger.attacks.length,
    attackerId,
    targetClaimId,
    targetGroupIdx,
    kind,
    retracted: false,
  };
  const attacks = [...ledger.attacks, nextAttack];
  const evidence = recomputeEvidence(ledger.evidence);
  const baseClaims = recomputeClaims(evidence, ledger.claims);
  const claims = applyDefeasibleAttacks(baseClaims, attacks);
  return { evidence, claims, attacks };
}

export function retractAttack(ledger: Ledger, attackId: number): Ledger {
  //@ requires forall(i, 0 <= i && i < ledger.evidence.length ==> ledger.evidence[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.claims.length ==> ledger.claims[i].id === i)
  //@ requires forall(i, 0 <= i && i < ledger.attacks.length ==> ledger.attacks[i].id === i)
  //@ requires supersedeLinksSymmetric(ledger.claims)
  //@ ensures forall(i, 0 <= i && i < \result.evidence.length ==> \result.evidence[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> \result.claims[i].id === i)
  //@ ensures forall(i, 0 <= i && i < \result.attacks.length ==> \result.attacks[i].id === i)
  //@ ensures supersedeLinksSymmetric(\result.claims)
  //@ ensures \result.evidence.length === ledger.evidence.length
  //@ ensures \result.claims.length === ledger.claims.length
  //@ ensures \result.attacks.length === ledger.attacks.length
  //@ ensures (0 <= attackId && attackId < \result.attacks.length) ==> \result.attacks[attackId].retracted
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (\result.claims[i].effectiveKind === "marked" ==> \result.claims[i].status !== "certified"))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "observed") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "observation" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "declared") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass !== "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].effectiveKind === "derived") ==> (evidenceUsable(\result.evidence, \result.claims[i].evidenceId) && \result.evidence[\result.claims[i].evidenceId.id].toolClass === "compute" && \result.claims[i].anchorVerified)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") ==> allPremiseGroupsWellFormed(\result.claims[i].premiseGroups, i, \result.claims.length)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> (((\result.claims[i].status === "certified" || \result.claims[i].status === "inferred") && \result.claims[i].premiseGroups.length > 0) ==> hasHealthyPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  //@ ensures forall(i, 0 <= i && i < \result.claims.length ==> ((\result.claims[i].status === "certified" && \result.claims[i].premiseGroups.length > 0) ==> hasCertifiedPremiseGroup(\result.claims, \result.claims[i].premiseGroups, i)))
  const updatedAttacks: AttackRecord[] = [];
  let i = 0;
  while (i < ledger.attacks.length) {
    //@ invariant 0 <= i && i <= ledger.attacks.length
    //@ invariant updatedAttacks.length === i
    //@ invariant forall(k, 0 <= k && k < i ==> updatedAttacks[k].id === k)
    //@ invariant (0 <= attackId && attackId < i) ==> updatedAttacks[attackId].retracted
    //@ decreases ledger.attacks.length - i
    const a = ledger.attacks[i];
    if (i === attackId) {
      updatedAttacks.push({
        id: a.id,
        attackerId: a.attackerId,
        targetClaimId: a.targetClaimId,
        targetGroupIdx: a.targetGroupIdx,
        kind: a.kind,
        retracted: true,
      });
    } else {
      updatedAttacks.push(a);
    }
    i = i + 1;
  }
  const evidence = recomputeEvidence(ledger.evidence);
  const baseClaims = recomputeClaims(evidence, ledger.claims);
  const claims = applyDefeasibleAttacks(baseClaims, updatedAttacks);
  return { evidence, claims, attacks: updatedAttacks };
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
  //@ ensures \result.certified + \result.inferred + \result.contested + \result.defeated + \result.unverified + \result.premiseFailed + \result.rejected + \result.retracted === \result.totalActive
  //@ ensures \result.totalActive + \result.superseded === claims.length
  //@ ensures \result.hasFailures === (\result.unverified + \result.premiseFailed + \result.rejected > 0)
  let observed = 0;
  let declared = 0;
  let derived = 0;
  let marked = 0;
  let certified = 0;
  let inferred = 0;
  let contested = 0;
  let defeated = 0;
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
    //@ invariant certified >= 0 && inferred >= 0 && contested >= 0 && defeated >= 0 && unverified >= 0 && premiseFailed >= 0 && rejected >= 0 && superseded >= 0 && retracted >= 0 && totalActive >= 0
    //@ invariant observed + declared + derived + marked === totalActive
    //@ invariant certified + inferred + contested + defeated + unverified + premiseFailed + rejected + retracted === totalActive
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
      else if (c.status === "contested") contested = contested + 1;
      else if (c.status === "defeated") defeated = defeated + 1;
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
    contested,
    defeated,
    unverified,
    premiseFailed,
    rejected,
    superseded,
    retracted,
    totalActive,
    hasFailures: unverified + premiseFailed + rejected > 0,
  };
}
