import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hasSourceLocator,
  prepareEvidenceDisplay,
  verifyAnchor,
} from "./verify.js";

test("span anchor verifies exact verbatim substring and computes exact highlight offsets", () => {
  const text = "Proband carries NM_000010.7:c.131T>C (p.Leu44Pro), hemizygous.";
  const { prettyText } = prepareEvidenceDisplay(text);

  const ok = verifyAnchor(text, prettyText, {
    type: "span",
    quote: "NM_000010.7:c.131T>C (p.Leu44Pro)",
  });
  assert.equal(ok.verified, true);
  assert.equal(
    prettyText.slice(ok.startOffset!, ok.endOffset!),
    "NM_000010.7:c.131T>C (p.Leu44Pro)"
  );

  // Negative control: swapped allele p.Leu44Phe fails deterministically
  const bad = verifyAnchor(text, prettyText, {
    type: "span",
    quote: "NM_000010.7:c.131T>C (p.Leu44Phe)",
  });
  assert.equal(bad.verified, false);
});

test("jsonpath anchor resolves nested arrays/objects and aligns exact span in prettyText", () => {
  const raw = JSON.stringify({
    gene: "AVPR2",
    results: [
      { variant: "p.Leu44Pro", residual_binding_pct: 3.8, pmid: "PMID:99887766" },
      { variant: "p.Arg137His", residual_binding_pct: 0.5, pmid: "PMID:11223344" },
    ],
  });
  const { isJson, prettyText } = prepareEvidenceDisplay(raw);
  assert.equal(isJson, true);

  const ok = verifyAnchor(raw, prettyText, {
    type: "jsonpath",
    path: "$.results[0].residual_binding_pct",
    expected: "3.8",
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.matchedText, "3.8");
  assert.equal(prettyText.slice(ok.startOffset!, ok.endOffset!), "3.8");

  // Value mismatch fails closed
  const wrongVal = verifyAnchor(raw, prettyText, {
    type: "jsonpath",
    path: "$.results[0].residual_binding_pct",
    expected: "4.0",
  });
  assert.equal(wrongVal.verified, false);

  // Missing path fails closed
  const missingPath = verifyAnchor(raw, prettyText, {
    type: "jsonpath",
    path: "$.results[5].variant",
  });
  assert.equal(missingPath.verified, false);
});

test("whole anchor and source locator checks", () => {
  const raw = '{"u": 12, "p_value": 0.003}';
  const { prettyText } = prepareEvidenceDisplay(raw);
  const ok = verifyAnchor(raw, prettyText, { type: "whole" });
  assert.equal(ok.verified, true);
  assert.equal(ok.startOffset, 0);
  assert.equal(ok.endOffset, prettyText.length);

  assert.equal(hasSourceLocator(["PMID:12345"], "", ""), true);
  assert.equal(hasSourceLocator(undefined, "See NCT04567890", ""), true);
  assert.equal(hasSourceLocator(undefined, "No ref here", "Just prose"), false);
});
