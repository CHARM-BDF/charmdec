// Multi-turn epistemic ledger protocol specification for CharmDec.
//
// Consumes contracts emitted from `core/src/ledger.ts` (`ledger_contracts`)
// and drives nondeterministic contract oracles for `resolveEffectiveKind`,
// `computeLocalStatus`, and `propagateClaimStatus` so `lemmascript-quint mutate`
// can challenge every `//@ ensures` clause against system-wide Safety invariants.

module protocol {
  import ledger_contracts.* from "./ledger.contracts"

  pure val ALL_TOOL_CLASSES: Set[ToolClass] =
    Set("observation", "literature", "compute", "unclassified")

  pure val ALL_EVIDENCE_STATUSES: Set[EvidenceStatus] =
    Set("valid", "empty", "error")

  pure val ALL_CLAIM_KINDS: Set[ClaimKind] =
    Set("observed", "declared", "derived", "marked")

  pure val ALL_CLAIM_STATUSES: Set[ClaimStatus] =
    Set("certified", "inferred", "contested", "defeated", "unverified", "premise_failed", "rejected", "superseded", "retracted")

  pure val ALL_ATTACK_KINDS: Set[AttackKind] =
    Set("rebuts", "undercuts")

  pure val MAX_EVIDENCE: int = 4
  pure val MAX_CLAIMS: int = 5
  pure val MAX_ATTACKS: int = 4
  pure val MAX_REPAIR_ROUNDS: int = 2

  type PendingCall = {
    callId: int,
    toolClass: ToolClass,
    derivedFrom: List[int],
  }

  // Pure bottom-up evidence recomputation using contract helpers
  pure def recomputeEvidenceList(evList: List[EvidenceRecord]): List[EvidenceRecord] =
    evList.foldl([], (acc, ev) =>
      val idx = acc.length()
      if (isEvidenceHealthy(ev) and not(allDerivedInputsHealthy(acc, ev.derivedFrom, idx)))
        acc.append({ ...ev, status: "retracted" })
      else
        acc.append(ev)
    )

  // Candidate sets governed strictly by the emitted LemmaScript contracts
  pure def allowedEffectiveKinds(claimedKind: ClaimKind, hasEv: bool, tc: ToolClass): Set[ClaimKind] =
    ALL_CLAIM_KINDS.filter(k => resolveEffectiveKind_ensures(claimedKind, hasEv, tc, k))

  pure def allowedLocalStatuses(
    effKind: ClaimKind,
    evList: List[EvidenceRecord],
    evId: OptId,
    anchorOk: bool,
    pLen: int,
    retracted: bool,
    isSup: bool
  ): Set[ClaimStatus] =
    ALL_CLAIM_STATUSES.filter(st =>
      computeLocalStatus_ensures(effKind, evList, evId, anchorOk, pLen, retracted, isSup, st)
    )

  pure def allowedFinalStatuses(
    localSt: ClaimStatus,
    ordered: bool,
    brokenP: bool,
    inferredP: bool
  ): Set[ClaimStatus] =
    ALL_CLAIM_STATUSES.filter(st =>
      propagateClaimStatus_ensures(localSt, ordered, brokenP, inferredP, st)
    )

  // Deterministic selector for non-mutated recomputation of existing claims
  // (picks any contract-permitted value; unique when contract is complete,
  // and widens during mutation testing when a clause is dropped)
  pure def recomputeSingleClaimCandidates(
    evList: List[EvidenceRecord],
    acc: List[ClaimRecord],
    c: ClaimRecord
  ): Set[ClaimRecord] = {
    val idx = acc.length()
    val hasEv = hasEvidenceId(evList, c.evidenceId)
    val tc = if (hasEv) evList[OptId_id(c.evidenceId)].toolClass else "unclassified"
    val isSup = OptId_is_present(c.supersededBy)
    val ordered = allPremiseGroupsWellFormed(c.premiseGroups, idx, acc.length())
    val brokenP = if (ordered and c.premiseGroups.length() > 0) not(hasHealthyPremiseGroup(acc, c.premiseGroups, idx)) else false
    val inferredP = if (ordered and c.premiseGroups.length() > 0 and not(brokenP)) not(hasCertifiedPremiseGroup(acc, c.premiseGroups, idx)) else false
    tuples(
      allowedEffectiveKinds(c.claimedKind, hasEv, tc),
      ALL_CLAIM_STATUSES
    ).filter(pair =>
      val effKind = pair._1
      val finalSt = pair._2
      allowedLocalStatuses(effKind, evList, c.evidenceId, c.anchorVerified, c.premiseGroups.length(), c.retracted, isSup)
        .exists(localSt =>
          propagateClaimStatus_ensures(localSt, ordered, brokenP, inferredP, finalSt)
        )
    ).map(pair => { ...c, effectiveKind: pair._1, status: pair._2 })
  }

  // Exact bottom-up recomputation using contract-permitted transitions.
  // Because `recomputeSingleClaimCandidates` is a singleton under the full
  // contract and expands under mutation, picking from the candidate set
  // exposes any weakened contract clause in `resolveEffectiveKind`,
  // `computeLocalStatus`, or `propagateClaimStatus`.
  pure def pickClaimFromSet(s: Set[ClaimRecord], fallback: ClaimRecord): ClaimRecord =
    s.fold(fallback, (_acc, el) => el)

  pure def recomputeClaimsList(
    evList: List[EvidenceRecord],
    claims: List[ClaimRecord]
  ): List[ClaimRecord] =
    claims.foldl([], (acc, c) =>
      val cands = recomputeSingleClaimCandidates(evList, acc, c)
      acc.append(pickClaimFromSet(cands, c))
    )

  // Dung 3-valued grounded extension + rebuttals + epistemic ceiling
  pure def groundedAttackStep(
    baseClaims: List[ClaimRecord],
    attacks: List[AttackRecord],
    states: List[TriState]
  ): List[TriState] =
    baseClaims.foldl([], (acc, c) =>
      val i = acc.length()
      val cur = states[i]
      if (cur != "undecided")
        acc.append(cur)
      else {
        val nxt =
          if (c.premiseGroups.length() == 0)
            if (hasInUndercutter(attacks, states, i, Absent)) "out"
            else if (allUndercuttersOut(attacks, states, i, Absent)) "in"
            else "undecided"
          else
            if (c.premiseGroups.indices().exists(g =>
              c.premiseGroups[g].length() > 0 and
              allPremisesIn(states, c.premiseGroups[g], i) and
              allUndercuttersOut(attacks, states, i, Present({ id: g }))
            )) "in"
            else if (c.premiseGroups.indices().forall(g =>
              c.premiseGroups[g].length() == 0 or
              anyPremiseOut(states, c.premiseGroups[g], i) or
              hasInUndercutter(attacks, states, i, Present({ id: g }))
            )) "out"
            else "undecided"
        acc.append(nxt)
      }
    )

  pure def applyDefeasibleAttacksList(
    baseClaims: List[ClaimRecord],
    attacks: List[AttackRecord]
  ): List[ClaimRecord] =
    if (attacks.length() == 0)
      baseClaims
    else {
      val initStates: List[TriState] =
        baseClaims.foldl([], (acc, c) =>
          acc.append(if (c.status == "certified" or c.status == "inferred") "undecided" else "out")
        )
      val finalStates: List[TriState] =
        baseClaims.foldl(initStates, (st, _c) =>
          groundedAttackStep(baseClaims, attacks, st)
        )
      baseClaims.foldl([], (out, c) =>
        val k = out.length()
        val finalSt =
          if (c.status != "certified" and c.status != "inferred")
            c.status
          else {
            val tri = finalStates[k]
            if (tri == "out")
              if (c.premiseGroups.length() == 0 or
                  c.premiseGroups.indices().exists(g =>
                    c.premiseGroups[g].length() > 0 and allPremisesIn(finalStates, c.premiseGroups[g], k)
                  ))
                "defeated"
              else
                "premise_failed"
            else if (tri == "undecided")
              "contested"
            else if (hasInRebutter(attacks, finalStates, k))
              "contested"
            else if (c.premiseGroups.length() == 0)
              c.status
            else if (not(hasHealthyPremiseGroup(out, c.premiseGroups, k)))
              "premise_failed"
            else if (
              c.status == "certified" and
              hasCertifiedPremiseGroup(out, c.premiseGroups, k) and
              c.premiseGroups.indices().exists(g =>
                c.premiseGroups[g].length() > 0 and
                isGroupCertified(out, c.premiseGroups[g], k) and
                allUndercuttersOut(attacks, finalStates, k, Present({ id: g }))
              )
            )
              "certified"
            else
              "inferred"
          }
        out.append({ ...c, status: finalSt })
      )
    }

  // State variables
  var ledger: Ledger
  var turn: int
  var nextCallId: int
  var pendingCalls: Set[PendingCall]
  var repairBudget: int
  var prevEvidenceLen: int
  var prevClaimsLen: int
  var prevAttacksLen: int
  var lastAction: str

  // For MBT driver replay: concrete arguments of the last ledger-mutating op
  var mbtOpTag: str
  var mbtToolClass: ToolClass
  var mbtEvStatus: EvidenceStatus
  var mbtDerivedFrom: List[int]
  var mbtTargetId: int
  var mbtClaimKind: ClaimKind
  var mbtEvId: OptId
  var mbtAnchorOk: bool
  var mbtHasLocator: bool
  var mbtPremiseGroups: List[List[int]]

  action init = all {
    ledger' = { evidence: [], claims: [], attacks: [] },
    turn' = 1,
    nextCallId' = 0,
    pendingCalls' = Set(),
    repairBudget' = MAX_REPAIR_ROUNDS,
    prevEvidenceLen' = 0,
    prevClaimsLen' = 0,
    prevAttacksLen' = 0,
    lastAction' = "init",
    mbtOpTag' = "none",
    mbtToolClass' = "observation",
    mbtEvStatus' = "valid",
    mbtDerivedFrom' = [],
    mbtTargetId' = -1,
    mbtClaimKind' = "observed",
    mbtEvId' = Absent,
    mbtAnchorOk' = false,
    mbtHasLocator' = false,
    mbtPremiseGroups' = [],
  }

  // Action 1: Start an async MCP tool call or script step (can run concurrently)
  action startToolCall = all {
    pendingCalls.size() < 2,
    ledger.evidence.length() + pendingCalls.size() < MAX_EVIDENCE,
    nondet tc = ALL_TOOL_CLASSES.oneOf()
    val evIndices = ledger.evidence.indices()
    val depChoices: Set[List[int]] =
      Set([]).union(evIndices.map(i => [i]))
    nondet deps = depChoices.oneOf()
    all {
      pendingCalls' = pendingCalls.union(Set({ callId: nextCallId, toolClass: tc, derivedFrom: deps })),
      nextCallId' = nextCallId + 1,
      ledger' = ledger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "startToolCall",
      mbtOpTag' = "noop",
      mbtToolClass' = tc,
      mbtEvStatus' = "valid",
      mbtDerivedFrom' = deps,
      mbtTargetId' = -1,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 2: Complete any pending call (out-of-order allowed) -> record_evidence
  action completeToolCall = all {
    pendingCalls.size() > 0,
    ledger.evidence.length() < MAX_EVIDENCE,
    nondet call = pendingCalls.oneOf()
    nondet st = ALL_EVIDENCE_STATUSES.oneOf()
    val newEv: EvidenceRecord = {
      id: ledger.evidence.length(),
      toolClass: call.toolClass,
      status: st,
      derivedFrom: call.derivedFrom,
      supersededBy: Absent,
    }
    val nextEvList = recomputeEvidenceList(ledger.evidence.append(newEv))
    val baseClaims = recomputeClaimsList(nextEvList, ledger.claims)
    val nextClaims = applyDefeasibleAttacksList(baseClaims, ledger.attacks)
    val nextLedger = { evidence: nextEvList, claims: nextClaims, attacks: ledger.attacks }
    all {
      recordEvidence_requires(ledger, call.toolClass, st, call.derivedFrom),
      pendingCalls' = pendingCalls.exclude(Set(call)),
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "completeToolCall",
      mbtOpTag' = "record_evidence",
      mbtToolClass' = call.toolClass,
      mbtEvStatus' = st,
      mbtDerivedFrom' = call.derivedFrom,
      mbtTargetId' = -1,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 3: Cancel an in-flight tool call mid-turn
  action cancelToolCall = all {
    pendingCalls.size() > 0,
    nondet call = pendingCalls.oneOf()
    all {
      pendingCalls' = pendingCalls.exclude(Set(call)),
      nextCallId' = nextCallId,
      ledger' = ledger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "cancelToolCall",
      mbtOpTag' = "noop",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = -1,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 4: User retracts an existing evidence entry -> cascades to derived evidence & claims
  action retractEvidenceAction = all {
    ledger.evidence.length() > 0,
    nondet evIdx = ledger.evidence.indices().oneOf()
    val rawEv = ledger.evidence.foldl([], (acc, ev) =>
      if (ev.id == evIdx) acc.append({ ...ev, status: "retracted" }) else acc.append(ev)
    )
    val nextEvList = recomputeEvidenceList(rawEv)
    val baseClaims = recomputeClaimsList(nextEvList, ledger.claims)
    val nextClaims = applyDefeasibleAttacksList(baseClaims, ledger.attacks)
    val nextLedger = { evidence: nextEvList, claims: nextClaims, attacks: ledger.attacks }
    all {
      retractEvidence_requires(ledger, evIdx),
      pendingCalls' = pendingCalls,
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "retractEvidenceAction",
      mbtOpTag' = "retract_evidence",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = evIdx,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 5: Assert a new claim citing existing (or intentionally invalid) evidence & premises
  action assertClaimAction = all {
    ledger.claims.length() < MAX_CLAIMS,
    nondet kind = ALL_CLAIM_KINDS.oneOf()
    val evOpts: Set[OptId] =
      Set(Absent, Present({ id: 99 })).union(ledger.evidence.indices().map(i => Present({ id: i })))
    nondet evOpt = evOpts.oneOf()
    nondet anchorOk = Set(true, false).oneOf()
    nondet hasLoc = Set(true, false).oneOf()
    val claimIdxSet = ledger.claims.indices()
    val singlePremises = claimIdxSet.map(i => [[i]])
    val conjPairPremises = tuples(claimIdxSet, claimIdxSet).map(p => [[p._1, p._2]])
    val disjPairPremises = tuples(claimIdxSet, claimIdxSet).map(p => [[p._1], [p._2]])
    val badPremises = Set([[ledger.claims.length()]], [[]]) // self-reference & empty-group negative controls
    val premiseGroupChoices: Set[List[List[int]]] =
      Set([]).union(singlePremises).union(conjPairPremises).union(disjPairPremises).union(badPremises)
    nondet premiseGroups = premiseGroupChoices.oneOf()
    val newId = ledger.claims.length()
    val basePrior = recomputeClaimsList(ledger.evidence, ledger.claims)
    val hasEv = hasEvidenceId(ledger.evidence, evOpt)
    val tc = if (hasEv) ledger.evidence[OptId_id(evOpt)].toolClass else "unclassified"
    // Nondeterministically pick ANY kind/status permitted by the LemmaScript contracts!
    nondet effKind = allowedEffectiveKinds(kind, hasEv, tc).oneOf()
    nondet localSt = allowedLocalStatuses(effKind, ledger.evidence, evOpt, anchorOk, premiseGroups.length(), false, false).oneOf()
    val ordered = allPremiseGroupsWellFormed(premiseGroups, newId, basePrior.length())
    val brokenP = if (ordered and premiseGroups.length() > 0) not(hasHealthyPremiseGroup(basePrior, premiseGroups, newId)) else false
    val inferredP = if (ordered and premiseGroups.length() > 0 and not(brokenP)) not(hasCertifiedPremiseGroup(basePrior, premiseGroups, newId)) else false
    nondet finalSt = allowedFinalStatuses(localSt, ordered, brokenP, inferredP).oneOf()
    val newClaim: ClaimRecord = {
      id: newId,
      claimedKind: kind,
      effectiveKind: effKind,
      evidenceId: evOpt,
      anchorVerified: anchorOk,
      hasLocator: hasLoc,
      premiseGroups: premiseGroups,
      supersedes: Absent,
      supersededBy: Absent,
      retracted: false,
      status: finalSt,
    }
    val nextClaims = applyDefeasibleAttacksList(basePrior.append(newClaim), ledger.attacks)
    val nextLedger = { evidence: ledger.evidence, claims: nextClaims, attacks: ledger.attacks }
    all {
      assertClaim_requires(ledger, kind, evOpt, anchorOk, hasLoc, premiseGroups),
      pendingCalls' = pendingCalls,
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "assertClaimAction",
      mbtOpTag' = "assert_claim",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = -1,
      mbtClaimKind' = kind,
      mbtEvId' = evOpt,
      mbtAnchorOk' = anchorOk,
      mbtHasLocator' = hasLoc,
      mbtPremiseGroups' = premiseGroups,
    }
  }

  // Action 6: Supersede an existing claim (bounded repair / cross-turn revision)
  action supersedeClaimAction = all {
    ledger.claims.length() > 0,
    ledger.claims.length() < MAX_CLAIMS,
    repairBudget > 0,
    nondet oldId = ledger.claims.indices().oneOf()
    nondet kind = ALL_CLAIM_KINDS.oneOf()
    val evOpts: Set[OptId] =
      Set(Absent).union(ledger.evidence.indices().map(i => Present({ id: i })))
    nondet evOpt = evOpts.oneOf()
    nondet anchorOk = Set(true, false).oneOf()
    nondet hasLoc = Set(true, false).oneOf()
    val premiseGroupChoices: Set[List[List[int]]] =
      Set([]).union(ledger.claims.indices().filter(i => i != oldId).map(i => [[i]]))
    nondet premiseGroups = premiseGroupChoices.oneOf()
    val newId = ledger.claims.length()
    val canSupersede = OptId_is_absent(ledger.claims[oldId].supersededBy)
    val updatedPrior = ledger.claims.foldl([], (acc, c) =>
      if (c.id == oldId and canSupersede)
        acc.append({ ...c, supersededBy: Present({ id: newId }), status: "superseded" })
      else
        acc.append(c)
    )
    val recomputedPrior = recomputeClaimsList(ledger.evidence, updatedPrior)
    val hasEv = hasEvidenceId(ledger.evidence, evOpt)
    val tc = if (hasEv) ledger.evidence[OptId_id(evOpt)].toolClass else "unclassified"
    nondet effKind = allowedEffectiveKinds(kind, hasEv, tc).oneOf()
    nondet localSt = allowedLocalStatuses(effKind, ledger.evidence, evOpt, anchorOk, premiseGroups.length(), false, false).oneOf()
    val ordered = allPremiseGroupsWellFormed(premiseGroups, newId, recomputedPrior.length())
    val brokenP = if (ordered and premiseGroups.length() > 0) not(hasHealthyPremiseGroup(recomputedPrior, premiseGroups, newId)) else false
    val inferredP = if (ordered and premiseGroups.length() > 0 and not(brokenP)) not(hasCertifiedPremiseGroup(recomputedPrior, premiseGroups, newId)) else false
    nondet finalSt = allowedFinalStatuses(localSt, ordered, brokenP, inferredP).oneOf()
    val replacement: ClaimRecord = {
      id: newId,
      claimedKind: kind,
      effectiveKind: effKind,
      evidenceId: evOpt,
      anchorVerified: anchorOk,
      hasLocator: hasLoc,
      premiseGroups: premiseGroups,
      supersedes: if (canSupersede) Present({ id: oldId }) else Absent,
      supersededBy: Absent,
      retracted: false,
      status: finalSt,
    }
    val nextClaims = applyDefeasibleAttacksList(recomputedPrior.append(replacement), ledger.attacks)
    val nextLedger = { evidence: ledger.evidence, claims: nextClaims, attacks: ledger.attacks }
    all {
      supersedeClaim_requires(ledger, oldId, kind, evOpt, anchorOk, hasLoc, premiseGroups),
      pendingCalls' = pendingCalls,
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget - 1,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "supersedeClaimAction",
      mbtOpTag' = "supersede_claim",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = oldId,
      mbtClaimKind' = kind,
      mbtEvId' = evOpt,
      mbtAnchorOk' = anchorOk,
      mbtHasLocator' = hasLoc,
      mbtPremiseGroups' = premiseGroups,
    }
  }

  // Action 7: User retracts a claim -> cascades Rule 5 downstream
  action retractClaimAction = all {
    ledger.claims.length() > 0,
    nondet targetId = ledger.claims.indices().oneOf()
    val markedClaims = ledger.claims.foldl([], (acc, c) =>
      if (c.id == targetId) acc.append({ ...c, retracted: true, status: "retracted" })
      else acc.append(c)
    )
    val baseClaims = recomputeClaimsList(ledger.evidence, markedClaims)
    val nextClaims = applyDefeasibleAttacksList(baseClaims, ledger.attacks)
    val nextLedger = { evidence: ledger.evidence, claims: nextClaims, attacks: ledger.attacks }
    all {
      retractClaim_requires(ledger, targetId),
      pendingCalls' = pendingCalls,
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "retractClaimAction",
      mbtOpTag' = "retract_claim",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = targetId,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 8: Assert a defeasible rebuts or undercuts attack between claims
  action assertAttackAction = all {
    ledger.claims.length() >= 2,
    ledger.attacks.length() < MAX_ATTACKS,
    nondet attackerId = ledger.claims.indices().oneOf()
    nondet targetClaimId = ledger.claims.indices().oneOf()
    nondet attackKind = ALL_ATTACK_KINDS.oneOf()
    val grpChoices: Set[OptId] = Set(Absent, Present({ id: 0 }), Present({ id: 1 }))
    nondet targetGroupIdx = grpChoices.oneOf()
    val newAttack: AttackRecord = {
      id: ledger.attacks.length(),
      attackerId: attackerId,
      targetClaimId: targetClaimId,
      targetGroupIdx: targetGroupIdx,
      kind: attackKind,
      retracted: false,
    }
    val nextAttacks = ledger.attacks.append(newAttack)
    val baseClaims = recomputeClaimsList(ledger.evidence, ledger.claims)
    val nextClaims = applyDefeasibleAttacksList(baseClaims, nextAttacks)
    val nextLedger = { evidence: ledger.evidence, claims: nextClaims, attacks: nextAttacks }
    all {
      assertAttack_requires(ledger, attackerId, targetClaimId, targetGroupIdx, attackKind),
      pendingCalls' = pendingCalls,
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "assertAttackAction",
      mbtOpTag' = "assert_attack",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = targetClaimId,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 9: Retract an attack -> may reinstate previously defeated/contested claims
  action retractAttackAction = all {
    ledger.attacks.length() > 0,
    nondet attackIdx = ledger.attacks.indices().oneOf()
    val nextAttacks = ledger.attacks.foldl([], (acc, a) =>
      if (a.id == attackIdx) acc.append({ ...a, retracted: true })
      else acc.append(a)
    )
    val baseClaims = recomputeClaimsList(ledger.evidence, ledger.claims)
    val nextClaims = applyDefeasibleAttacksList(baseClaims, nextAttacks)
    val nextLedger = { evidence: ledger.evidence, claims: nextClaims, attacks: nextAttacks }
    all {
      retractAttack_requires(ledger, attackIdx),
      pendingCalls' = pendingCalls,
      nextCallId' = nextCallId,
      ledger' = nextLedger,
      turn' = turn,
      repairBudget' = repairBudget,
      prevEvidenceLen' = ledger.evidence.length(),
      prevClaimsLen' = ledger.claims.length(),
      prevAttacksLen' = ledger.attacks.length(),
      lastAction' = "retractAttackAction",
      mbtOpTag' = "retract_attack",
      mbtToolClass' = mbtToolClass,
      mbtEvStatus' = mbtEvStatus,
      mbtDerivedFrom' = mbtDerivedFrom,
      mbtTargetId' = attackIdx,
      mbtClaimKind' = mbtClaimKind,
      mbtEvId' = mbtEvId,
      mbtAnchorOk' = mbtAnchorOk,
      mbtHasLocator' = mbtHasLocator,
      mbtPremiseGroups' = mbtPremiseGroups,
    }
  }

  // Action 10: Advance to next conversation turn (evidence & claims persist!)
  action nextTurn = all {
    turn < 4,
    pendingCalls' = pendingCalls,
    nextCallId' = nextCallId,
    ledger' = ledger,
    turn' = turn + 1,
    repairBudget' = MAX_REPAIR_ROUNDS,
    prevEvidenceLen' = ledger.evidence.length(),
    prevClaimsLen' = ledger.claims.length(),
    prevAttacksLen' = ledger.attacks.length(),
    lastAction' = "nextTurn",
    mbtOpTag' = "noop",
    mbtToolClass' = mbtToolClass,
    mbtEvStatus' = mbtEvStatus,
    mbtDerivedFrom' = mbtDerivedFrom,
    mbtTargetId' = -1,
    mbtClaimKind' = mbtClaimKind,
    mbtEvId' = mbtEvId,
    mbtAnchorOk' = mbtAnchorOk,
    mbtHasLocator' = mbtHasLocator,
    mbtPremiseGroups' = mbtPremiseGroups,
  }

  action step = any {
    startToolCall,
    completeToolCall,
    cancelToolCall,
    retractEvidenceAction,
    assertClaimAction,
    supersedeClaimAction,
    retractClaimAction,
    assertAttackAction,
    retractAttackAction,
    nextTurn,
  }

  // -------------------------------------------------------------------------
  // System-Wide Epistemic Safety Invariants
  // -------------------------------------------------------------------------

  val AuditMonotonicity: bool = and {
    ledger.evidence.length() >= prevEvidenceLen,
    ledger.claims.length() >= prevClaimsLen,
    ledger.attacks.length() >= prevAttacksLen,
    evidenceIdsWellFormed(ledger.evidence),
    claimIdsWellFormed(ledger.claims),
    attackIdsWellFormed(ledger.attacks),
  }

  val EvidenceDerivationSoundness: bool =
    ledger.evidence.indices().forall(i =>
      val ev = ledger.evidence[i]
      isEvidenceHealthy(ev) implies allDerivedInputsHealthy(ledger.evidence, ev.derivedFrom, i)
    )

  val NoLaunderedCertification: bool =
    ledger.claims.indices().forall(i =>
      val c = ledger.claims[i]
      and {
        // Marked claims can never be certified
        (c.effectiveKind == "marked") implies (c.status != "certified"),
        // Compute outputs claimed as observed must be reclassified to derived
        (c.claimedKind == "observed" and hasEvidenceId(ledger.evidence, c.evidenceId) and
          ledger.evidence[OptId_id(c.evidenceId)].toolClass == "compute")
          implies (c.effectiveKind == "derived"),
        // Literature outputs claimed as observed must be reclassified to declared
        (c.claimedKind == "observed" and hasEvidenceId(ledger.evidence, c.evidenceId) and
          ledger.evidence[OptId_id(c.evidenceId)].toolClass == "literature")
          implies (c.effectiveKind == "declared"),
        // Non-reclassified claims preserve their claimed kind (no silent kind drift)
        not(c.claimedKind == "observed" and hasEvidenceId(ledger.evidence, c.evidenceId) and
          (ledger.evidence[OptId_id(c.evidenceId)].toolClass == "compute" or
           ledger.evidence[OptId_id(c.evidenceId)].toolClass == "literature"))
          implies (c.effectiveKind == c.claimedKind),
        // Unclassified / non-observation tools cannot certify observed
        (c.effectiveKind == "observed" and c.status == "certified")
          implies (evidenceUsable(ledger.evidence, c.evidenceId) and
                   ledger.evidence[OptId_id(c.evidenceId)].toolClass == "observation"),
        // Compute tools cannot certify declared
        (c.effectiveKind == "declared" and c.status == "certified")
          implies (evidenceUsable(ledger.evidence, c.evidenceId) and
                   ledger.evidence[OptId_id(c.evidenceId)].toolClass != "compute"),
        // Derived claims require usable compute evidence to certify
        (c.effectiveKind == "derived" and c.status == "certified")
          implies (evidenceUsable(ledger.evidence, c.evidenceId) and
                   ledger.evidence[OptId_id(c.evidenceId)].toolClass == "compute"),
      }
    )

  val GroundingSoundness: bool =
    ledger.claims.indices().forall(i =>
      val c = ledger.claims[i]
      and {
        // Superseded claims stay superseded
        OptId_is_present(c.supersededBy) implies (c.status == "superseded"),
        // Retracted (non-superseded) claims stay retracted
        (OptId_is_absent(c.supersededBy) and c.retracted) implies (c.status == "retracted"),
        // Any certified claim must have usable evidence & verified anchor
        (c.status == "certified") implies (
          evidenceUsable(ledger.evidence, c.evidenceId) and c.anchorVerified
        ),
        // Active observed/declared/derived with usable evidence & failed anchor must be unverified or rejected
        (OptId_is_absent(c.supersededBy) and not(c.retracted) and
          c.effectiveKind != "marked" and OptId_is_present(c.evidenceId) and
          evidenceUsable(ledger.evidence, c.evidenceId) and not(c.anchorVerified))
          implies (c.status == "unverified" or c.status == "rejected"),
        // Marked claims require at least one premise group
        (OptId_is_absent(c.supersededBy) and not(c.retracted) and
          c.effectiveKind == "marked" and c.premiseGroups.length() == 0)
          implies (c.status == "rejected"),
        // Derived claims without compute evidence require at least one premise group
        (OptId_is_absent(c.supersededBy) and not(c.retracted) and
          c.effectiveKind == "derived" and
          (OptId_is_absent(c.evidenceId) or
            not(evidenceUsable(ledger.evidence, c.evidenceId)) or
            ledger.evidence[OptId_id(c.evidenceId)].toolClass != "compute") and
          c.premiseGroups.length() == 0)
          implies (c.status == "rejected"),
      }
    )

  val Rule5AndCeiling: bool =
    ledger.claims.indices().forall(i =>
      val c = ledger.claims[i]
      and {
        // Active grounded claims must have well-formed non-empty earlier premise groups
        // and (if non-leaf) at least one healthy support group
        (c.status == "certified" or c.status == "inferred") implies (
          allPremiseGroupsWellFormed(c.premiseGroups, i, ledger.claims.length()) and
          (c.premiseGroups.length() == 0 or hasHealthyPremiseGroup(ledger.claims, c.premiseGroups, i))
        ),
        // Epistemic ceiling: certified claims with premises must have at least one all-certified support group
        (c.status == "certified" and c.premiseGroups.length() > 0) implies
          hasCertifiedPremiseGroup(ledger.claims, c.premiseGroups, i),
      }
    )

  val SummaryPartitionExact: bool = {
    val activeByKind =
      countActiveByKind(ledger.claims, "observed") +
      countActiveByKind(ledger.claims, "declared") +
      countActiveByKind(ledger.claims, "derived") +
      countActiveByKind(ledger.claims, "marked")
    val activeByStatus =
      countByStatus(ledger.claims, "certified") +
      countByStatus(ledger.claims, "inferred") +
      countByStatus(ledger.claims, "contested") +
      countByStatus(ledger.claims, "defeated") +
      countByStatus(ledger.claims, "unverified") +
      countByStatus(ledger.claims, "premise_failed") +
      countByStatus(ledger.claims, "rejected") +
      countByStatus(ledger.claims, "retracted")
    val supCount = countByStatus(ledger.claims, "superseded")
    activeByKind == activeByStatus and (activeByStatus + supCount == ledger.claims.length())
  }

  val SupersedeLinksSymmetric: bool =
    supersedeLinksSymmetric(ledger.claims)

  val Safety: bool = and {
    AuditMonotonicity,
    EvidenceDerivationSoundness,
    NoLaunderedCertification,
    GroundingSoundness,
    Rule5AndCeiling,
    SupersedeLinksSymmetric,
    SummaryPartitionExact,
  }
}
