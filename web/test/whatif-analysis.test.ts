import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertClaim,
  emptyLedger,
  recordEvidence,
  type Ledger,
} from "../../core/src/ops.ts";
import {
  buildEpistemicLenses,
  scenariosEqual,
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

describe("whatif-analysis lenses", () => {
  it("builds dynamic leave-one-source-out and epistemic-class presets", () => {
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
