import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SHAREABLE_VIEW_STATE,
  buildShareUrl,
  buildWalkthroughRelativeLink,
  decodeHashToState,
  encodeStateToHash,
  isWalkthroughHashActive,
  reconcileStateWithSnapshot,
  resolveWalkthroughHref,
  type ShareableViewState,
} from "../src/lib/url-state.ts";
import type { WorkspaceSnapshot } from "../src/types.ts";

function makeState(
  patch: Partial<ShareableViewState> = {}
): ShareableViewState {
  return {
    activeWorkspaceId: "ws_123",
    ...DEFAULT_SHAREABLE_VIEW_STATE,
    ...patch,
  };
}

function makeMinimalSnapshot(): WorkspaceSnapshot {
  return {
    workspace: {
      id: "ws_123",
      name: "Test",
      repairMode: "assisted",
      maxRepairRounds: 3,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    ledger: { evidence: [], claims: [], attacks: [] },
    summary: {
      totalActive: 1,
      certified: 1,
      inferred: 0,
      contested: 0,
      defeated: 0,
      unverified: 0,
      premiseFailed: 0,
      rejected: 0,
      hasFailures: false,
    },
    evidence: [
      {
        id: 2,
        label: "E3",
        toolClass: "observation",
        status: "valid",
        derivedFrom: [],
        supersededBy: { tag: "absent" },
        meta: {
          evidenceId: 2,
          toolName: "pubmed__search",
          args: {},
          contentText: "hello world",
          prettyText: "hello world",
          contentHash: "abc",
          isJson: false,
          createdAt: "2026-01-01T00:00:00Z",
        },
      },
    ],
    claims: [
      {
        id: 4,
        label: "C5",
        claimedKind: "observed",
        effectiveKind: "observed",
        evidenceId: { tag: "present", id: 2 },
        anchorVerified: true,
        hasLocator: true,
        premiseGroups: [],
        premises: [],
        supersedes: { tag: "absent" },
        supersededBy: { tag: "absent" },
        retracted: false,
        status: "certified",
        meta: {
          claimId: 4,
          statement: "Test claim",
          witness: { verified: true, startOffset: 0, endOffset: 5 },
          createdAt: "2026-01-01T00:00:00Z",
        },
      },
    ],
    attacks: [
      {
        id: 1,
        label: "A2",
        attackerId: 4,
        attackerLabel: "C5",
        targetClaimId: 4,
        targetLabel: "C5",
        targetGroupIdx: { tag: "absent" },
        kind: "rebuts",
        retracted: false,
        active: true,
        meta: { attackId: 1, createdAt: "2026-01-01T00:00:00Z" },
      },
    ],
    messages: [],
    scripts: [],
    scriptRuns: [],
    views: [
      {
        id: "v_abc",
        workspaceId: "ws_123",
        slug: "summary",
        kind: "brief",
        title: "Summary",
        spec: { sections: [] },
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ],
    annotations: [],
    promotions: [
      {
        id: "p_1",
        workspaceId: "ws_123",
        targetType: "claim",
        targetId: "4",
        branch: "main",
        layerId: "sha256:deadbeef",
        resourceIri: "urn:test:1",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
  };
}

describe("url-state hash codec", () => {
  it("omits defaults and keeps workspace-only links minimal", () => {
    const hash = encodeStateToHash(makeState());
    assert.equal(hash, "#w=ws_123");

    const parsed = decodeHashToState(hash);
    assert.ok(parsed);
    assert.equal(parsed.workspaceId, "ws_123");
    assert.deepEqual(parsed.state, DEFAULT_SHAREABLE_VIEW_STATE);
  });

  it("returns empty hash when no workspace is selected", () => {
    assert.equal(encodeStateToHash(makeState({ activeWorkspaceId: null })), "");
  });

  it("round-trips inspector targets including evidence spans and colons in eigenius layerIds", () => {
    const targets: ShareableViewState["inspectorTarget"][] = [
      { kind: "claim", id: 4 },
      { kind: "inference", claimId: 4 },
      { kind: "evidence", id: 2, span: null },
      { kind: "evidence", id: 2, span: { startOffset: 40, endOffset: 112 } },
      { kind: "view", id: "v_abc" },
      { kind: "eigenius", layerId: "sha256:deadbeef:1" },
    ];

    for (const inspectorTarget of targets) {
      const hash = encodeStateToHash(makeState({ inspectorTarget }));
      const parsed = decodeHashToState(hash);
      assert.ok(parsed);
      assert.deepEqual(parsed.state.inspectorTarget, inspectorTarget);
    }
  });

  it("round-trips What-If counterfactual state cleanly", () => {
    const state = makeState({
      whatIfEvidenceIds: [3, 1, 1],
      whatIfClaimIds: [5, 2],
      whatIfAttackIds: [0],
      whatIfUndercuts: [
        { targetClaimId: 6, targetGroupIdx: 0 },
        { targetClaimId: 4, targetGroupIdx: null },
      ],
      whatIfMode: true,
      chatDrawerOpen: true,
      showSuperseded: true,
    });
    const hash = encodeStateToHash(state);
    assert.equal(
      hash,
      "#w=ws_123&wi_e=1,3&wi_c=2,5&wi_a=0&wi_u=4,6:0&wi=1&chat=1&sup=1"
    );

    const parsed = decodeHashToState(hash);
    assert.ok(parsed);
    assert.deepEqual(parsed.state.whatIfEvidenceIds, [1, 3]);
    assert.deepEqual(parsed.state.whatIfClaimIds, [2, 5]);
    assert.deepEqual(parsed.state.whatIfAttackIds, [0]);
    assert.deepEqual(parsed.state.whatIfUndercuts, [
      { targetClaimId: 4, targetGroupIdx: null },
      { targetClaimId: 6, targetGroupIdx: 0 },
    ]);
    assert.equal(parsed.state.whatIfMode, true);
    assert.equal(parsed.state.chatDrawerOpen, true);
    assert.equal(parsed.state.showSuperseded, true);
  });

  it("only serializes tab-specific filters for the active tab", () => {
    const hash = encodeStateToHash(
      makeState({
        workbenchTab: "proofs",
        proofsView: "disputes",
        proofsShowUnlinked: true,
        // Inactive tab filters should be omitted
        canvasActiveViewId: "v_abc",
        claimsKindFilter: "derived",
        graphFocusAttacksOnly: true,
      })
    );
    assert.equal(hash, "#w=ws_123&tab=proofs&pv=disputes&unlinked=1");
  });

  it("round-trips all per-tab filters", () => {
    const cases: Array<Partial<ShareableViewState>> = [
      { workbenchTab: "canvas", canvasActiveViewId: "v_abc" },
      { workbenchTab: "proofs", proofsView: "derivations", proofsShowUnlinked: true },
      { workbenchTab: "claims", claimsKindFilter: "derived", claimsStatusFilter: "contested" },
      { workbenchTab: "evidence", evidenceShowNonValid: true },
      {
        workbenchTab: "graph",
        graphShowFailedEv: true,
        graphShowViewsCol: false,
        graphShowEigeniusCol: false,
        graphShowAttacks: true,
        graphFocusAttacksOnly: true,
      },
      {
        workbenchTab: "graph",
        graphShowAttacks: false,
        graphFocusAttacksOnly: true, // cleared when attacks are hidden
      },
    ];

    for (const c of cases) {
      const hash = encodeStateToHash(makeState(c));
      const parsed = decodeHashToState(hash);
      assert.ok(parsed);
      assert.equal(parsed.state.workbenchTab, c.workbenchTab);
      if (c.workbenchTab === "graph" && c.graphShowAttacks === false) {
        assert.equal(parsed.state.graphShowAttacks, false);
        assert.equal(parsed.state.graphFocusAttacksOnly, false);
      }
    }
  });

  it("ignores empty, unknown, or malformed hashes safely", () => {
    assert.equal(decodeHashToState(""), null);
    assert.equal(decodeHashToState("#"), null);
    assert.equal(decodeHashToState("#unrelated-anchor"), null);

    const malformed = decodeHashToState(
      "#w=ws_123&tab=bogus&inspect=claim:abc&wi_e=nope,-1,2&wi_u=bad,4:x,5:1&kind=nope&pv=nope"
    );
    assert.ok(malformed);
    assert.equal(malformed.workspaceId, "ws_123");
    assert.equal(malformed.state.workbenchTab, "graph");
    assert.equal(malformed.state.inspectorTarget, null);
    assert.deepEqual(malformed.state.whatIfEvidenceIds, [2]);
    assert.deepEqual(malformed.state.whatIfUndercuts, [
      { targetClaimId: 5, targetGroupIdx: 1 },
    ]);
    assert.equal(malformed.state.claimsKindFilter, "all");
    assert.equal(malformed.state.proofsView, "all");
  });

  it("reconciles valid and missing references against a workspace snapshot", () => {
    const snap = makeMinimalSnapshot();

    // Valid claim inspector populates witness evidence & span
    const validParsed = decodeHashToState(
      "#w=ws_123&tab=canvas&view=v_abc&inspect=claim:4&wi_e=2,99&wi_c=4,88&wi_a=1,77&wi_u=4,99:0"
    )!;
    const valid = reconcileStateWithSnapshot(validParsed.state, snap);
    assert.equal(valid.warnings.length, 0);
    assert.deepEqual(valid.state.inspectorTarget, { kind: "claim", id: 4 });
    assert.equal(valid.selectedClaimId, 4);
    assert.equal(valid.selectedEvidenceId, 2);
    assert.deepEqual(valid.highlightSpan, { startOffset: 0, endOffset: 5 });
    assert.equal(valid.state.canvasActiveViewId, "v_abc");
    assert.deepEqual(valid.state.whatIfEvidenceIds, [2]);
    assert.deepEqual(valid.state.whatIfClaimIds, [4]);
    assert.deepEqual(valid.state.whatIfAttackIds, [1]);
    assert.deepEqual(valid.state.whatIfUndercuts, [
      { targetClaimId: 4, targetGroupIdx: null },
    ]);

    // Missing view & claim inspector produce graceful warnings
    const missingParsed = decodeHashToState(
      "#w=ws_123&tab=canvas&view=v_deleted&inspect=claim:99"
    )!;
    const missing = reconcileStateWithSnapshot(missingParsed.state, snap);
    assert.equal(missing.state.inspectorTarget, null);
    assert.equal(missing.state.canvasActiveViewId, "all");
    assert.equal(missing.warnings.length, 2);
  });

  it("builds full share URLs preserving origin, pathname, and search", () => {
    const url = buildShareUrl(
      makeState({
        workbenchTab: "proofs",
        inspectorTarget: { kind: "claim", id: 4 },
      }),
      {
        origin: "https://charmdec.example.com",
        pathname: "/app/",
        search: "",
      }
    );
    assert.equal(
      url,
      "https://charmdec.example.com/app/#w=ws_123&tab=proofs&inspect=claim:4"
    );
  });

  it("round-trips guide=1 and resolves human-readable C#/E#/A# labels and view slugs", () => {
    const snap = makeMinimalSnapshot();
    const withGuide = encodeStateToHash(makeState({ walkthroughOpen: true }));
    assert.equal(withGuide, "#w=ws_123&guide=1");
    assert.equal(decodeHashToState(withGuide)?.state.walkthroughOpen, true);

    const parsed = decodeHashToState(
      "#tab=canvas&view=summary&inspect=claim:C5&wi=1&wi_e=E3&wi_c=C5&wi_a=A2&wi_u=C5:0"
    )!;
    assert.equal(parsed.workspaceId, null);
    assert.deepEqual(parsed.state.inspectorTarget, { kind: "claim", id: 4 });
    assert.deepEqual(parsed.state.whatIfEvidenceIds, [2]);
    assert.deepEqual(parsed.state.whatIfClaimIds, [4]);
    assert.deepEqual(parsed.state.whatIfAttackIds, [1]);
    assert.deepEqual(parsed.state.whatIfUndercuts, [
      { targetClaimId: 4, targetGroupIdx: 0 },
    ]);

    const reconciled = reconcileStateWithSnapshot(parsed.state, snap);
    assert.equal(reconciled.warnings.length, 0);
    assert.equal(reconciled.state.canvasActiveViewId, "v_abc");
    assert.equal(reconciled.selectedClaimId, 4);

    // Evidence label + span also parses cleanly
    const evParsed = decodeHashToState("#inspect=evidence:E3@1-4")!;
    assert.deepEqual(evParsed.state.inspectorTarget, {
      kind: "evidence",
      id: 2,
      span: { startOffset: 1, endOffset: 4 },
    });
  });

  it("resolves walkthrough links in-app for relative hashes and same-workspace URLs, and builds portable links", () => {
    const snap = makeMinimalSnapshot();

    assert.deepEqual(
      resolveWalkthroughHref("#tab=proofs&pv=disputes&inspect=claim:C5", "ws_123"),
      {
        inApp: true,
        hash: "#tab=proofs&pv=disputes&inspect=claim:C5",
        targetWorkspaceId: null,
      }
    );

    // Same-workspace full URL (even on a different host) navigates in-app
    assert.deepEqual(
      resolveWalkthroughHref(
        "https://charmdec.metareflective.systems/#w=ws_123&tab=canvas&view=summary",
        "ws_123"
      ),
      {
        inApp: true,
        hash: "#w=ws_123&tab=canvas&view=summary",
        targetWorkspaceId: "ws_123",
      }
    );

    // Different-workspace external URL or normal web link opens externally
    assert.deepEqual(
      resolveWalkthroughHref(
        "https://charmdec.metareflective.systems/#w=other_ws&tab=canvas",
        "ws_123"
      ),
      { inApp: false }
    );
    assert.deepEqual(
      resolveWalkthroughHref("https://pubmed.ncbi.nlm.nih.gov/41468431/", "ws_123"),
      { inApp: false }
    );

    // Relative link builder uses readable slugs and C#/E# labels
    const current = makeState({
      workbenchTab: "canvas",
      canvasActiveViewId: "v_abc",
      inspectorTarget: { kind: "claim", id: 4 },
      whatIfMode: true,
      whatIfEvidenceIds: [2],
      walkthroughOpen: true,
    });
    const built = buildWalkthroughRelativeLink(current, snap);
    assert.equal(
      built.hash,
      "#tab=canvas&view=summary&inspect=claim:C5&wi_e=E3&wi=1"
    );
    assert.ok(built.label.includes("Notebook"));
    assert.ok(built.label.includes("Summary"));
    assert.ok(built.label.includes("C5"));

    // Active link detection matches regardless of guide=1 drawer state
    assert.equal(isWalkthroughHashActive(built.hash, current, snap), true);
    assert.equal(
      isWalkthroughHashActive("#tab=proofs&pv=disputes", current, snap),
      false
    );
  });
});
