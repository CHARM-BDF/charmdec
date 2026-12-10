import test from "node:test";
import assert from "node:assert/strict";
import { assertClaim, emptyLedger, recordEvidence, supersedeClaim } from "../src/ledger.js";

// Deferred regression tests for two open Quint-verified invariant violations.
// Both tests currently FAIL against core/src/ledger.ts and require coordinated
// implementation + LemmaScript @ensures changes. They are kept as test.skip
// so the proof source is tracked in the repo; flip to test() once the fix lands.
//   - derived_without_compute_capped_at_inferred  -> open issue
//   - supersede_links_symmetric                   -> open issue

test.skip("derived claim backed by non-compute evidence must not be certified", () => {
  const l0 = emptyLedger();
  const l1 = recordEvidence(l0, "observation", "valid", []);
  const l2 = assertClaim(
    l1,
    "derived",
    { tag: "present", id: 0 },
    true,
    true,
    []
  );

  // Documented contract (core/src/ledger.ts):
  // "`derived` without compute evidence is capped at `inferred` (requires >=1 premise)."
  assert.notEqual(
    l2.claims[0].status,
    "certified",
    "derived claim backed by non-compute (observation) evidence should not be certified"
  );
});

test.skip("superseding an already-superseded claim must keep supersedes/supersededBy links symmetric", () => {
  const l0 = emptyLedger();
  const l1 = recordEvidence(l0, "observation", "valid", []);
  const l2 = assertClaim(l1, "derived", { tag: "present", id: 0 }, true, false, [[0]]);
  const l3 = supersedeClaim(l2, 0, "derived", { tag: "absent" }, false, true, [[0]]);
  const l4 = supersedeClaim(l3, 0, "derived", { tag: "absent" }, false, true, [[0]]);

  for (const c of l4.claims) {
    if (c.supersedes.tag === "present") {
      const old = l4.claims[c.supersedes.id];
      assert.deepEqual(
        old.supersededBy,
        { tag: "present", id: c.id },
        `claim ${c.id} claims supersedes=${c.supersedes.id}, but claim ${old.id}.supersededBy is ${JSON.stringify(old.supersededBy)}`
      );
    }
  }
});
