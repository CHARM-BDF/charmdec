// Compact finite protocol instance for fast exhaustive TLC verification.
//
// Explores all reachable states across evidence recording (observation/compute/literature),
// derivedFrom chaining, evidence retraction cascade, claim assertion (observed/derived/marked,
// verified/unverified anchor, premise chaining), and claim supersession.

module protocol_exhaustive {
  import ledger_contracts.* from "./ledger.contracts"

  pure val TOOL_CLASSES: Set[ToolClass] = Set("observation", "compute", "unclassified")
  pure val EV_STATUSES: Set[EvidenceStatus] = Set("valid", "empty")
  pure val CLAIM_KINDS: Set[ClaimKind] = Set("observed", "derived", "marked")
  pure val CLAIM_STATUSES: Set[ClaimStatus] =
    Set("certified", "inferred", "contested", "defeated", "unverified", "premise_failed", "rejected", "superseded", "retracted")

  pure def recomputeEvidenceList(evList: List[EvidenceRecord]): List[EvidenceRecord] =
    evList.foldl([], (acc, ev) =>
      val idx = acc.length()
      if (isEvidenceHealthy(ev) and not(allDerivedInputsHealthy(acc, ev.derivedFrom, idx)))
        acc.append({ ...ev, status: "retracted" })
      else
        acc.append(ev)
    )

  pure def allowedKinds(claimedKind: ClaimKind, hasEv: bool, tc: ToolClass): Set[ClaimKind] =
    Set("observed", "declared", "derived", "marked").filter(k =>
      resolveEffectiveKind_ensures(claimedKind, hasEv, tc, k)
    )

  pure def allowedLocal(
    effKind: ClaimKind,
    evList: List[EvidenceRecord],
    evId: OptId,
    anchorOk: bool,
    pLen: int,
    retracted: bool,
    isSup: bool
  ): Set[ClaimStatus] =
    CLAIM_STATUSES.filter(st =>
      computeLocalStatus_ensures(effKind, evList, evId, anchorOk, pLen, retracted, isSup, st)
    )

  pure def allowedFinal(
    localSt: ClaimStatus,
    ordered: bool,
    brokenP: bool,
    inferredP: bool
  ): Set[ClaimStatus] =
    CLAIM_STATUSES.filter(st =>
      propagateClaimStatus_ensures(localSt, ordered, brokenP, inferredP, st)
    )

  pure def recomputeClaim(evList: List[EvidenceRecord], acc: List[ClaimRecord], c: ClaimRecord): ClaimRecord = {
    val idx = acc.length()
    val hasEv = hasEvidenceId(evList, c.evidenceId)
    val tc = if (hasEv) evList[OptId_id(c.evidenceId)].toolClass else "unclassified"
    val isSup = OptId_is_present(c.supersededBy)
    val ordered = allPremiseGroupsWellFormed(c.premiseGroups, idx, acc.length())
    val brokenP = if (ordered and c.premiseGroups.length() > 0) not(hasHealthyPremiseGroup(acc, c.premiseGroups, idx)) else false
    val inferredP = if (ordered and c.premiseGroups.length() > 0 and not(brokenP)) not(hasCertifiedPremiseGroup(acc, c.premiseGroups, idx)) else false
    val effKind = allowedKinds(c.claimedKind, hasEv, tc).fold(c.effectiveKind, (_a, k) => k)
    val localSt = allowedLocal(effKind, evList, c.evidenceId, c.anchorVerified, c.premiseGroups.length(), c.retracted, isSup)
      .fold(c.status, (_a, s) => s)
    val finalSt = allowedFinal(localSt, ordered, brokenP, inferredP).fold(localSt, (_a, s) => s)
    { ...c, effectiveKind: effKind, status: finalSt }
  }

  pure def recomputeClaimsList(evList: List[EvidenceRecord], claims: List[ClaimRecord]): List[ClaimRecord] =
    claims.foldl([], (acc, c) => acc.append(recomputeClaim(evList, acc, c)))

  var ledger: Ledger

  action init = {
    ledger' = { evidence: [], claims: [], attacks: [] }
  }

  // Record up to 2 evidence items (E0 root, E1 optionally derivedFrom [0])
  action recordEv = all {
    ledger.evidence.length() < 2,
    ledger.claims.length() == 0,
    nondet tc = TOOL_CLASSES.oneOf()
    nondet st = EV_STATUSES.oneOf()
    val depChoices: Set[List[int]] =
      if (ledger.evidence.length() == 0) Set([]) else Set([], [0])
    nondet deps = depChoices.oneOf()
    val newEv: EvidenceRecord = {
      id: ledger.evidence.length(),
      toolClass: tc,
      status: st,
      derivedFrom: deps,
      supersededBy: Absent,
    }
    val nextEv = recomputeEvidenceList(ledger.evidence.append(newEv))
    ledger' = { evidence: nextEv, claims: recomputeClaimsList(nextEv, ledger.claims), attacks: ledger.attacks }
  }

  // Retract E0 (tests derivedFrom cascade E0 -> E1 -> claims)
  action retractEv = all {
    ledger.evidence.length() > 0,
    ledger.evidence[0].status == "valid",
    val rawEv = ledger.evidence.foldl([], (acc, ev) =>
      if (ev.id == 0) acc.append({ ...ev, status: "retracted" }) else acc.append(ev)
    )
    val nextEv = recomputeEvidenceList(rawEv)
    ledger' = { evidence: nextEv, claims: recomputeClaimsList(nextEv, ledger.claims), attacks: ledger.attacks }
  }

  // Assert up to 2 claims (C0 root, C1 optionally depending on [0])
  action assertCl = all {
    ledger.evidence.length() > 0,
    ledger.claims.length() < 2,
    nondet kind = CLAIM_KINDS.oneOf()
    val evOpts: Set[OptId] =
      Set(Absent).union(ledger.evidence.indices().map(i => Present({ id: i })))
    nondet evOpt = evOpts.oneOf()
    nondet anchorOk = Set(true, false).oneOf()
    val premiseGroupChoices: Set[List[List[int]]] =
      if (ledger.claims.length() == 0) Set([]) else Set([], [[0]])
    nondet premiseGroups = premiseGroupChoices.oneOf()
    val newId = ledger.claims.length()
    val hasEv = hasEvidenceId(ledger.evidence, evOpt)
    val tc = if (hasEv) ledger.evidence[OptId_id(evOpt)].toolClass else "unclassified"
    nondet effKind = allowedKinds(kind, hasEv, tc).oneOf()
    nondet localSt = allowedLocal(effKind, ledger.evidence, evOpt, anchorOk, premiseGroups.length(), false, false).oneOf()
    val ordered = allPremiseGroupsWellFormed(premiseGroups, newId, ledger.claims.length())
    val brokenP = if (ordered and premiseGroups.length() > 0) not(hasHealthyPremiseGroup(ledger.claims, premiseGroups, newId)) else false
    val inferredP = if (ordered and premiseGroups.length() > 0 and not(brokenP)) not(hasCertifiedPremiseGroup(ledger.claims, premiseGroups, newId)) else false
    nondet finalSt = allowedFinal(localSt, ordered, brokenP, inferredP).oneOf()
    val c: ClaimRecord = {
      id: newId,
      claimedKind: kind,
      effectiveKind: effKind,
      evidenceId: evOpt,
      anchorVerified: anchorOk,
      hasLocator: true,
      premiseGroups: premiseGroups,
      supersedes: Absent,
      supersededBy: Absent,
      retracted: false,
      status: finalSt,
    }
    ledger' = { evidence: ledger.evidence, claims: ledger.claims.append(c), attacks: ledger.attacks }
  }

  // Supersede C0 with C2 (tests repair + stale-premise invalidation of C1)
  action supersedeC0 = all {
    ledger.claims.length() == 2,
    ledger.claims[0].status != "superseded",
    val newId = 2
    val updatedPrior = ledger.claims.foldl([], (acc, c) =>
      if (c.id == 0 and OptId_is_absent(c.supersededBy))
        acc.append({ ...c, supersededBy: Present({ id: newId }), status: "superseded" })
      else
        acc.append(c)
    )
    val recomputedPrior = recomputeClaimsList(ledger.evidence, updatedPrior)
    val evOpt = Present({ id: 0 })
    val hasEv = hasEvidenceId(ledger.evidence, evOpt)
    val tc = if (hasEv) ledger.evidence[0].toolClass else "unclassified"
    nondet effKind = allowedKinds("observed", hasEv, tc).oneOf()
    nondet localSt = allowedLocal(effKind, ledger.evidence, evOpt, true, 0, false, false).oneOf()
    nondet finalSt = allowedFinal(localSt, true, false, false).oneOf()
    val replacement: ClaimRecord = {
      id: newId,
      claimedKind: "observed",
      effectiveKind: effKind,
      evidenceId: evOpt,
      anchorVerified: true,
      hasLocator: true,
      premiseGroups: [],
      supersedes: Present({ id: 0 }),
      supersededBy: Absent,
      retracted: false,
      status: finalSt,
    }
    ledger' = { evidence: ledger.evidence, claims: recomputedPrior.append(replacement), attacks: ledger.attacks }
  }

  action step = any {
    recordEv,
    retractEv,
    assertCl,
    supersedeC0,
  }

  val Safety: bool = and {
    evidenceIdsWellFormed(ledger.evidence),
    claimIdsWellFormed(ledger.claims),
    supersedeLinksSymmetric(ledger.claims),
    ledger.evidence.indices().forall(i =>
      isEvidenceHealthy(ledger.evidence[i]) implies
        allDerivedInputsHealthy(ledger.evidence, ledger.evidence[i].derivedFrom, i)
    ),
    ledger.claims.indices().forall(i =>
      val c = ledger.claims[i]
      and {
        (c.effectiveKind == "marked") implies (c.status != "certified"),
        (c.claimedKind == "observed" and hasEvidenceId(ledger.evidence, c.evidenceId) and
          ledger.evidence[OptId_id(c.evidenceId)].toolClass == "compute")
          implies (c.effectiveKind == "derived"),
        (c.effectiveKind == "observed" and c.status == "certified")
          implies (evidenceUsable(ledger.evidence, c.evidenceId) and
                   ledger.evidence[OptId_id(c.evidenceId)].toolClass == "observation" and c.anchorVerified),
        (c.effectiveKind == "declared" and c.status == "certified")
          implies (evidenceUsable(ledger.evidence, c.evidenceId) and
                   ledger.evidence[OptId_id(c.evidenceId)].toolClass != "compute" and c.anchorVerified),
        (c.effectiveKind == "derived" and c.status == "certified")
          implies (evidenceUsable(ledger.evidence, c.evidenceId) and
                   ledger.evidence[OptId_id(c.evidenceId)].toolClass == "compute" and c.anchorVerified),
        (c.status == "certified" or c.status == "inferred") implies (
          allPremiseGroupsWellFormed(c.premiseGroups, i, ledger.claims.length()) and
          (c.premiseGroups.length() == 0 or hasHealthyPremiseGroup(ledger.claims, c.premiseGroups, i))
        ),
        (c.status == "certified" and c.premiseGroups.length() > 0) implies
          hasCertifiedPremiseGroup(ledger.claims, c.premiseGroups, i),
      }
    ),
  }
}
