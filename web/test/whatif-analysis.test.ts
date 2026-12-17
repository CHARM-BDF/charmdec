import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertAttack,
  assertClaim,
  emptyLedger,
  recordEvidence,
  type Ledger,
} from "../../core/src/ops.ts";
import {
  analyzeWorkspaceSensitivity,
  buildEpistemicLenses,
  scenariosEqual,
  solveClaimCounterfactuals,
} from "../src/lib/whatif-analysis.ts";
import type { HydratedEvidence } from "../src/types.ts";

function makeHydratedEvidence(
  ledger: Ledger,
  toolNames: Record<number, string>
): HydratedEvidence[] {
  return ledger.evidence.map(ev => ({
    ...ev,
    label: `E${ev.id + 1}`,
    meta: {
      evidenceId: ev.id,
      toolName: toolNames[ev.id] ?? `tool_${ev.id}`,
      args: {},
      contentText: "payload",
      prettyText: "payload",
      contentHash: `hash_${ev.id}`,
      isJson: false,
      createdAt: "2026-01-01T00:00:00Z",
    },
  }));
}

describe("whatif-analysis", () => {
  it("detects single points of failure on a conjunctive chain", () => {
    let l = emptyLedger();
    l = recordEvidence(l, "observation", "valid", []); // E1 (id 0)
    l = recordEvidence(l, "literature", "valid", []); // E2 (id 1)
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C1 (id 0)
    l = assertClaim(l, "declared", { tag: "present", id: 1 }, true, true, []); // C2 (id 1)
    l = assertClaim(l, "marked", { tag: "absent" }, false, false, [[0, 1]]); // C3 = C1 ∧ C2

    const sens = analyzeWorkspaceSensitivity(l, []);
    assert.equal(sens.byEvidenceId.get(0)?.isKeystone, true);
    assert.deepEqual(sens.byEvidenceId.get(0)?.brokenClaimIds, [0, 2]);
    assert.equal(sens.byClaimId.get(0)?.isKeystone, true);
    assert.deepEqual(sens.byClaimId.get(0)?.brokenClaimIds, [2]);
    // Terminal claim C3 only breaks itself, so not a downstream keystone
    assert.equal(sens.byClaimId.get(2)?.isKeystone, false);

    const cf = solveClaimCounterfactuals(l, 2);
    assert.equal(cf.mode, "break");
    assert.equal(cf.evidenceResilience, 1);
    assert.equal(cf.claimResilience, 1);
    assert.equal(cf.hiddenSharedEvidenceTrap, false);
    assert.deepEqual(
      cf.evidenceCutSets.map(s => s.scenario.evidenceIds),
      [[0], [1]]
    );
    assert.deepEqual(
      cf.claimCutSets.map(s => s.scenario.claimIds),
      [[0], [1]]
    );
  });

  it("computes resilience = 2 and minimal cut-sets for disjunctive DNF premiseGroups", () => {
    let l = emptyLedger();
    l = recordEvidence(l, "observation", "valid", []); // E1
    l = recordEvidence(l, "literature", "valid", []); // E2
    l = recordEvidence(l, "observation", "valid", []); // E3 (unrelated)
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C1 <- E1
    l = assertClaim(l, "declared", { tag: "present", id: 1 }, true, true, []); // C2 <- E2
    l = assertClaim(l, "observed", { tag: "present", id: 2 }, true, true, []); // C3 <- E3
    // C4 = C1 ∨ C2
    l = assertClaim(l, "marked", { tag: "absent" }, false, false, [[0], [1]]);

    const cf = solveClaimCounterfactuals(l, 3);
    assert.equal(cf.evidenceResilience, 2);
    assert.equal(cf.claimResilience, 2);
    assert.equal(cf.hiddenSharedEvidenceTrap, false);
    assert.deepEqual(
      cf.evidenceCutSets.map(s => s.scenario.evidenceIds),
      [[0, 1]]
    );
    assert.deepEqual(
      cf.claimCutSets.map(s => s.scenario.claimIds),
      [[0, 1]]
    );
  });

  it("catches the hidden shared-evidence trap across disjunctive premiseGroups", () => {
    let l = emptyLedger();
    l = recordEvidence(l, "observation", "valid", []); // E1 (id 0)
    l = recordEvidence(l, "compute", "valid", [0]); // E2 derivedFrom E1 (id 1)
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C1 <- E1
    l = assertClaim(l, "derived", { tag: "present", id: 1 }, true, false, []); // C2 <- E2(E1)
    // C3 = C1 ∨ C2 — looks disjunctive at claim level, but both trace to E1!
    l = assertClaim(l, "marked", { tag: "absent" }, false, false, [[0], [1]]);

    const cf = solveClaimCounterfactuals(l, 2);
    assert.equal(cf.claimResilience, 2);
    assert.equal(cf.evidenceResilience, 1);
    assert.equal(cf.hiddenSharedEvidenceTrap, true);
    assert.deepEqual(
      cf.evidenceCutSets.map(s => s.scenario.evidenceIds),
      [[0]]
    );
  });

  it("solves minimal reinstatement sets for single and double undercut attacks", () => {
    let l = emptyLedger();
    l = recordEvidence(l, "observation", "valid", []); // E1
    l = recordEvidence(l, "literature", "valid", []); // E2
    l = recordEvidence(l, "literature", "valid", []); // E3
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C1 (target)
    l = assertClaim(l, "declared", { tag: "present", id: 1 }, true, true, []); // C2 (attacker 1)
    l = assertClaim(l, "declared", { tag: "present", id: 2 }, true, true, []); // C3 (attacker 2)
    l = assertClaim(l, "marked", { tag: "absent" }, false, false, [[0]]); // C4 depends on C1

    // Single undercut A1: C2 undercuts C1 -> C1 defeated, C4 premise_failed
    l = assertAttack(l, 1, 0, { tag: "absent" }, "undercuts");
    assert.equal(l.claims[0].status, "defeated");
    assert.equal(l.claims[3].status, "premise_failed");

    const sens1 = analyzeWorkspaceSensitivity(l, []);
    assert.equal(sens1.byAttackId.get(0)?.isReinstatementLever, true);
    assert.deepEqual(sens1.byAttackId.get(0)?.reinstatedClaimIds, [0, 3]);

    const cfC1 = solveClaimCounterfactuals(l, 0);
    assert.equal(cfC1.mode, "reinstate");
    assert.ok(cfC1.reinstatementSets.some(s => s.scenario.attackIds.includes(0)));
    assert.ok(
      cfC1.reinstatementSets.some(s =>
        s.scenario.undercuts.some(u => u.targetClaimId === 1)
      )
    );
    assert.ok(cfC1.reinstatementSets.some(s => s.scenario.evidenceIds.includes(1)));

    // Downstream premise_failed claim C4 also finds reinstatement through C1's attacker!
    const cfC4 = solveClaimCounterfactuals(l, 3);
    assert.equal(cfC4.mode, "reinstate");
    assert.ok(cfC4.reinstatementSets.some(s => s.scenario.attackIds.includes(0)));

    // Add second independent undercut A2: C3 undercuts C1 -> now needs size-2 reinstatement!
    l = assertAttack(l, 2, 0, { tag: "absent" }, "undercuts");
    const cfDouble = solveClaimCounterfactuals(l, 0);
    assert.equal(cfDouble.mode, "reinstate");
    assert.ok(
      cfDouble.reinstatementSets.some(
        s =>
          s.size === 2 &&
          s.scenario.attackIds.includes(0) &&
          s.scenario.attackIds.includes(1)
      )
    );
    assert.ok(
      cfDouble.reinstatementSets.some(
        s =>
          s.size === 2 &&
          s.scenario.undercuts.some(u => u.targetClaimId === 1) &&
          s.scenario.undercuts.some(u => u.targetClaimId === 2)
      )
    );
  });

  it("handles non-monotonic evidence shared between target and attacker faithfully", () => {
    let l = emptyLedger();
    l = recordEvidence(l, "observation", "valid", []); // E1 backs both target and attacker!
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C1 (target)
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C2 (attacker)
    l = assertAttack(l, 1, 0, { tag: "absent" }, "undercuts"); // A1: C2 undercuts C1

    const cf = solveClaimCounterfactuals(l, 0);
    // Dropping E1 breaks C1 too, so E1 must NOT appear as a reinstatement lever!
    assert.equal(
      cf.reinstatementSets.some(s => s.scenario.evidenceIds.includes(0)),
      false
    );
    // Retracting A1 or undercutting C2 DOES reinstate C1!
    assert.ok(cf.reinstatementSets.some(s => s.scenario.attackIds.includes(0)));
  });

  it("builds dynamic leave-one-source-out and epistemic-class lenses", () => {
    let l = emptyLedger();
    l = recordEvidence(l, "observation", "valid", []); // E1: chembl
    l = recordEvidence(l, "literature", "valid", []); // E2: pubmed
    l = assertClaim(l, "observed", { tag: "present", id: 0 }, true, true, []); // C1
    l = assertClaim(l, "declared", { tag: "present", id: 1 }, true, true, []); // C2
    // C3 = C1 ∨ C2 (survives dropping pubmed!)
    l = assertClaim(l, "marked", { tag: "absent" }, false, false, [[0], [1]]);

    const hydrated = makeHydratedEvidence(l, {
      0: "chembl__get_activity",
      1: "pubmed__search_articles",
    });
    const lenses = buildEpistemicLenses(l, hydrated, []);

    const noLit = lenses.find(x => x.id === "class:drop-literature");
    assert.ok(noLit);
    assert.equal(noLit.brokenClaims, 1); // only C2 breaks; C3 survives via C1!

    const dropChembl = lenses.find(x => x.id === "source:chembl");
    assert.ok(dropChembl);
    assert.equal(dropChembl.brokenClaims, 1);

    const strictCert = lenses.find(x => x.id === "class:drop-marked");
    assert.ok(strictCert);
    assert.equal(strictCert.brokenClaims, 1);

    assert.equal(
      scenariosEqual(
        { evidenceIds: [1, 0], claimIds: [], attackIds: [], undercuts: [] },
        { evidenceIds: [0, 1], claimIds: [], attackIds: [], undercuts: [] }
      ),
      true
    );
  });
});
