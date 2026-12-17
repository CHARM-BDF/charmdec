import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { segmentHighlightedText } from "../src/lib/paper-ui.ts";

describe("PaperViewRenderer inline highlight segmentation", () => {
  it("highlights exact non-overlapping quotes case-insensitively and prioritizes longer quotes", () => {
    const para =
      "In WHI, oral CEE+MPA increased coronary heart disease (HR 1.29) and stroke (HR 1.41).";
    const segs = segmentHighlightedText(para, [
      { quote: "coronary heart disease", claimId: 99 }, // shorter, overlaps longer quote below
      { quote: "oral CEE+MPA increased coronary heart disease (HR 1.29)", claimId: 1, role: "measured" },
      { quote: "stroke (hr 1.41)", claimId: 2, role: "measured" },
    ]);

    const highlighted = segs.filter(s => s.highlight);
    assert.equal(highlighted.length, 2);
    assert.equal(highlighted[0].highlight?.claimId, 1);
    assert.equal(
      highlighted[0].text,
      "oral CEE+MPA increased coronary heart disease (HR 1.29)"
    );
    assert.equal(highlighted[1].highlight?.claimId, 2);
    assert.equal(highlighted[1].text, "stroke (HR 1.41)");
    // Exact round-trip preserves original paragraph text
    assert.equal(segs.map(s => s.text).join(""), para);
  });

  it("returns original paragraph untouched when no quotes match", () => {
    const para = "No matching spans here.";
    const segs = segmentHighlightedText(para, [
      { quote: "something else entirely", claimId: 0 },
    ]);
    assert.deepEqual(segs, [{ text: para }]);
  });
});
