import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildProbeDryRunBatch,
  canonicalTermKey,
  formatTerm,
  makeApp,
  makeConstRef,
  makeGroundsApp,
  makeGroundsDeclared,
  makeGroundsInstantiate,
  parseBaselineConclusion,
  parseUniversalRule,
  substTerm,
  type EigenTerm,
} from "./probe.js";

const NS = "urn:eigenius:charmdec:test:typed:";

function makeSampleRule(): EigenTerm {
  // ∀ p:Patient r:Route. RouteSafe(r) → Eligible(p, r)
  return {
    "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Term-Pi"],
    "urn:eigenius:eigentt:Term-Pi-name": "p",
    "urn:eigenius:eigentt:Term-Pi-dom": makeConstRef(`${NS}Patient`),
    "urn:eigenius:eigentt:Term-Pi-body": {
      "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Term-Pi"],
      "urn:eigenius:eigentt:Term-Pi-name": "r",
      "urn:eigenius:eigentt:Term-Pi-dom": makeConstRef(`${NS}Route`),
      "urn:eigenius:eigentt:Term-Pi-body": {
        "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Term-Pi"],
        "urn:eigenius:eigentt:Term-Pi-name": "",
        "urn:eigenius:eigentt:Term-Pi-dom": makeApp(
          makeConstRef(`${NS}RouteSafe`),
          {
            "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Term-Var"],
            "urn:eigenius:eigentt:Term-Var-name": "r",
          }
        ),
        "urn:eigenius:eigentt:Term-Pi-body": makeApp(
          makeApp(makeConstRef(`${NS}Eligible`), {
            "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Term-Var"],
            "urn:eigenius:eigentt:Term-Var-name": "p",
          }),
          {
            "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Term-Var"],
            "urn:eigenius:eigentt:Term-Var-name": "r",
          }
        ),
      },
    },
  };
}

describe("eigenius rule probe AST helpers", () => {
  it("parses universal rules, formats formulas, and substitutes arguments", () => {
    const rule = makeSampleRule();
    const parsed = parseUniversalRule(rule);
    assert.ok(parsed);
    assert.equal(parsed.params.length, 2);
    assert.equal(parsed.params[0].name, "p");
    assert.equal(parsed.params[0].domainLabel, "Patient");
    assert.equal(parsed.params[1].name, "r");
    assert.equal(parsed.params[1].domainLabel, "Route");
    assert.equal(parsed.premises.length, 1);
    assert.equal(parsed.formula, "∀ p r. RouteSafe(r) → Eligible(p, r)");

    const substituted = substTerm(parsed.conclusion, {
      p: `${NS}Alice`,
      r: `${NS}Transdermal`,
    });
    assert.equal(formatTerm(substituted), "Eligible(Alice, Transdermal)");
  });

  it("unwinds committed Grounds.app + Grounds.instantiate conclusions", () => {
    const rule = makeSampleRule();
    const ruleIri = `${NS}rule_elig`;
    const safeProp = makeApp(
      makeConstRef(`${NS}RouteSafe`),
      makeConstRef(`${NS}Transdermal`)
    );
    const term = makeGroundsApp(
      makeGroundsInstantiate(
        `${NS}Transdermal`,
        makeGroundsInstantiate(
          `${NS}Alice`,
          makeGroundsDeclared(ruleIri, rule)
        )
      ),
      makeGroundsDeclared(`${NS}fact_td_safe`, safeProp)
    );

    const conclResource = {
      "@id": `${NS}concl_alice`,
      "urn:eigenius:justification:grounds_judgement": {
        "urn:eigenius:core:is_a": ["urn:eigenius:eigentt:Judgement-holds"],
        "urn:eigenius:eigentt:Judgement-holds-term": term,
      },
    };

    const unwound = parseBaselineConclusion(conclResource);
    assert.ok(unwound);
    assert.equal(unwound.ruleIri, ruleIri);
    assert.deepEqual(unwound.instantiatedArgs, [
      `${NS}Alice`,
      `${NS}Transdermal`,
    ]);
    assert.equal(unwound.premiseWitnesses.length, 1);
    assert.equal(unwound.premiseWitnesses[0]?.declIri, `${NS}fact_td_safe`);
  });

  it("builds sentinel-guarded dry-run batch matching known facts and falling back to baseline witness", () => {
    const rule = makeSampleRule();
    const parsedRule = parseUniversalRule(rule)!;
    const tdSafeProp = makeApp(
      makeConstRef(`${NS}RouteSafe`),
      makeConstRef(`${NS}Transdermal`)
    );
    const decls = new Map([
      [canonicalTermKey(tdSafeProp), { iri: `${NS}fact_td_safe`, prop: tdSafeProp }],
    ]);

    // 1) Valid assignment matches committed declaration
    const valid = buildProbeDryRunBatch({
      probeIri: "urn:eigenius:charmdec:probe:p1",
      sentinelIri: "urn:eigenius:charmdec:probe:s1",
      ruleIri: `${NS}rule_elig`,
      ruleProp: rule,
      parsedRule,
      argsByParam: { p: `${NS}Alice`, r: `${NS}Transdermal` },
      declarationsByPropKey: decls,
      baselineWitnesses: [{ declIri: `${NS}fact_td_safe`, prop: tdSafeProp }],
    });
    assert.equal(valid.batch.length, 2);
    assert.equal(valid.attemptedClaim, "Eligible(Alice, Transdermal)");
    assert.equal(valid.premiseChecks[0].matched, true);

    // 2) Swapped route lacks committed declaration -> plugs baseline witness to surface exact mismatch
    const invalid = buildProbeDryRunBatch({
      probeIri: "urn:eigenius:charmdec:probe:p2",
      sentinelIri: "urn:eigenius:charmdec:probe:s2",
      ruleIri: `${NS}rule_elig`,
      ruleProp: rule,
      parsedRule,
      argsByParam: { p: `${NS}Alice`, r: `${NS}Oral` },
      declarationsByPropKey: decls,
      baselineWitnesses: [{ declIri: `${NS}fact_td_safe`, prop: tdSafeProp }],
    });
    assert.equal(invalid.attemptedClaim, "Eligible(Alice, Oral)");
    assert.equal(invalid.premiseChecks[0].matched, false);
    assert.equal(invalid.premiseChecks[0].expected, "RouteSafe(Oral)");
    assert.equal(invalid.premiseChecks[0].supplied, "RouteSafe(Transdermal)");
  });
});
