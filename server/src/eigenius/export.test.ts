import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { WorkspaceEventBus } from "../events/bus.js";
import { createCharmDecMcpServer } from "../mcp-server/create-server.js";
import { buildEigeniusPromotionBundle } from "./export.js";
import type { MCPManager } from "../mcp/manager.js";

test("buildEigeniusPromotionBundle emits valid Eigenius prov + reference Eigon-JSON and skips disputed/unverified claims", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("TMPRSS2 Regulators");

    // E1: valid observation
    const e1 = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query-with-predicate",
      args: { curie: "NCBIGene:7113" },
      contentText: "DHT increases expression of TMPRSS2 (PMID:20601956).",
      runtime: "mcp",
    });

    // E2: valid literature
    const e2 = store.recordEvidence(ws.id, {
      toolClass: "literature",
      status: "valid",
      derivedFrom: [],
      toolName: "pubmed__search",
      args: { query: "TMPRSS2 enzalutamide" },
      contentText: "Enzalutamide down-regulates TMPRSS2 (PMID:35328625).",
      runtime: "mcp",
    });

    // E3: failed tool (must NOT enter promotion bundle)
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "error",
      derivedFrom: [],
      toolName: "tooluniverse__CTD_get_chemical_gene_interactions",
      args: {},
      contentText: "**Error:** CTD API returned non-JSON response",
      runtime: "mcp",
    });

    // C1: certified observed
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: e1.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "DHT increases expression of TMPRSS2 (PMID:20601956).",
      witness: {
        verified: true,
        matchedText: "DHT increases expression of TMPRSS2",
      },
    });

    // C2: certified declared
    store.assertClaim(ws.id, {
      claimedKind: "declared",
      evidenceId: { tag: "present", id: e2.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Enzalutamide down-regulates TMPRSS2 in organoids.",
      sourceIds: ["PMID:35328625"],
    });

    // C3: certified observed BUT disputed by human reviewer
    const c3 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: e1.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Camostat increases TMPRSS2 activity.",
    });
    store.addAnnotation({
      workspaceId: ws.id,
      targetType: "claim",
      targetId: String(c3.claimId),
      stance: "disputed",
      body: "Known KG artifact — exclude from Eigenius.",
    });

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    const bundle = buildEigeniusPromotionBundle(snap, { ontologyMode: "prov" });
    const reflBundle = buildEigeniusPromotionBundle(snap, {
      ontologyMode: "reflection",
    });
    assert.ok(
      reflBundle.eigonJson.some(r =>
        (r["urn:eigenius:core:is_a"] as string[]).includes(
          "urn:eigenius:reflection:ObservedResource"
        )
      )
    );
    assert.ok(
      reflBundle.eigonJson.some(r =>
        (r["urn:eigenius:core:is_a"] as string[]).includes(
          "urn:eigenius:reflection:DeclaredResource"
        )
      )
    );

    assert.equal(bundle.summary.includedClaims, 2);
    assert.equal(bundle.summary.includedEvidence, 2);
    assert.equal(bundle.summary.includedReferences, 2);
    assert.equal(bundle.excluded.length, 1);
    assert.equal(bundle.excluded[0].label, "C3");
    assert.match(bundle.excluded[0].reason, /disputed/i);

    // Check required bootstrap ontology classes & properties
    const byId = new Map(bundle.eigonJson.map(r => [String(r["@id"]), r]));
    assert.ok(byId.has("urn:eigenius:reference:pmid:20601956"));
    assert.ok(byId.has("urn:eigenius:reference:pmid:35328625"));

    const obsTraces = bundle.eigonJson.filter(r =>
      (r["urn:eigenius:core:is_a"] as string[]).includes(
        "urn:eigenius:prov:ObservationTrace"
      )
    );
    assert.equal(obsTraces.length, 2);
    for (const tr of obsTraces) {
      assert.ok(tr["urn:eigenius:prov:resource"]);
      assert.ok(tr["urn:eigenius:prov:was_generated_by"]);
      assert.ok(tr["urn:eigenius:prov:timestamp"]);
    }

    const declTraces = bundle.eigonJson.filter(r =>
      (r["urn:eigenius:core:is_a"] as string[]).includes(
        "urn:eigenius:prov:DeclarationTrace"
      )
    );
    assert.equal(declTraces.length, 2);
    for (const tr of declTraces) {
      assert.ok(tr["urn:eigenius:prov:resource"]);
      assert.ok(tr["urn:eigenius:prov:was_attributed_to"]);
      assert.ok(tr["urn:eigenius:prov:timestamp"]);
    }

    // Must never falsely emit VerificationTrace from CharmDec
    const verTraces = bundle.eigonJson.filter(r =>
      (r["urn:eigenius:core:is_a"] as string[]).includes(
        "urn:eigenius:prov:VerificationTrace"
      )
    );
    assert.equal(verTraces.length, 0);

    // Prose document excludes disputed C3
    assert.match(bundle.formalizationDocument.sourceText, /DHT increases/);
    assert.match(bundle.formalizationDocument.sourceText, /Enzalutamide/);
    assert.doesNotMatch(bundle.formalizationDocument.sourceText, /Camostat/);
  } finally {
    store.close();
  }
});

test("MCP charmdec_prepare_promotion -> charmdec_record_promotion updates workspace snapshot and emits live event", async () => {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();
  const events: string[] = [];
  const unsub = bus.subscribeGlobal(e => events.push(e.reason));

  const mockMcp = {
    getStatus: () => [],
    getTools: () => [],
    getToolMetadata: () => ({ toolClass: "observation", effect: "read" }),
    callTool: async () => ({ text: "", isError: false, isEmpty: true }),
  } as unknown as MCPManager;

  const server = createCharmDecMcpServer({ store, mcp: mockMcp, bus });
  const client = new Client({ name: "promo-test", version: "1.0.0" });
  const [cT, sT] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(sT), client.connect(cT)]);

  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const txt = (res.content as Array<{ text: string }>)[0].text;
    return JSON.parse(txt);
  };

  try {
    const ws = store.createWorkspace("Promotion Loop");
    const ev = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "chembl__search",
      args: {},
      contentText: "IC50 = 25 nM",
      runtime: "mcp",
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Imatinib inhibits ABL1 at IC50 25 nM.",
    });

    const bundle = await call("charmdec_prepare_promotion", {
      workspaceId: ws.id,
    });
    assert.equal(bundle.summary.includedClaims, 1);
    assert.equal(bundle.manifest.length, 2);

    const recRes = await call("charmdec_record_promotion", {
      workspaceId: ws.id,
      branch: "main",
      layerId: "deadbeef12345678",
      entries: bundle.manifest.map(
        (m: { targetType: string; label: string; resourceIri: string }) => ({
          targetType: m.targetType,
          targetId: m.label, // test label normalization ('E1', 'C1')
          resourceIri: m.resourceIri,
          verdict: "loaded",
        })
      ),
    });
    assert.equal(recRes.recordedCount, 2);

    const state = await call("charmdec_get_workspace", { workspaceId: ws.id });
    assert.equal(state.promotions.length, 2);
    assert.equal(state.promotions[0].layerId, "deadbeef12345678");
    assert.ok(events.some(r => r.startsWith("eigenius_promoted:")));
  } finally {
    unsub();
    await client.close();
    await server.close();
    store.close();
  }
});

test("buildEigeniusPromotionBundle excludes claims whose only premise path is disputed, prevents dangling prov links, and preserves DNF fallback", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Provenance Integrity");
    const ev = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: "Gene A regulates Gene B.",
      runtime: "mcp",
    });

    // C1 (id 0): certified observed, then disputed
    const c1 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Disputed premise C1.",
    });
    store.addAnnotation({
      workspaceId: ws.id,
      targetType: "claim",
      targetId: "C1",
      stance: "disputed",
      body: "C1 is disputed.",
    });

    // C2 (id 1): marked claim resting solely on disputed C1 (no direct evidence)
    const c2 = store.assertClaim(ws.id, {
      claimedKind: "marked",
      evidenceId: { tag: "absent" },
      anchorVerified: false,
      hasLocator: false,
      premises: [c1.claimId],
      statement: "C2 depends only on disputed C1.",
    });

    // Explicitly selecting C2 in prov mode must exclude C2 (with a non-empty excluded entry)
    // and must NOT emit a dangling had_primary_source pointing to absent C1.
    const snap1 = store.getWorkspaceSnapshot(ws.id)!;
    const bundle1 = buildEigeniusPromotionBundle(snap1, {
      claimIds: [c2.claimId],
      ontologyMode: "prov",
    });
    assert.equal(bundle1.summary.includedClaims, 0);
    assert.equal(bundle1.excluded.length, 1);
    assert.equal(bundle1.excluded[0].label, "C2");
    assert.match(bundle1.excluded[0].reason, /C1.*disputed/i);
    assert.equal(
      bundle1.eigonJson.some(
        r => r["urn:eigenius:prov:had_primary_source"] !== undefined
      ),
      false
    );

    // Add C3 (id 2): undisputed certified observed, and C4 (id 3): disjunctive DNF [[C1], [C3]]
    const c3 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Undisputed alternative premise C3.",
    });
    const c4 = store.assertClaim(ws.id, {
      claimedKind: "marked",
      evidenceId: { tag: "absent" },
      anchorVerified: false,
      hasLocator: false,
      premises: [],
      premiseGroups: [[c1.claimId], [c3.claimId]],
      statement: "C4 supported by C1 OR C3.",
    });

    // Bogus "C0" disputed annotation must NOT accidentally dispute C1 (or any other claim)
    const c5 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Independent claim C5.",
    });
    store.addAnnotation({
      workspaceId: ws.id,
      targetType: "claim",
      targetId: "C0",
      stance: "disputed",
      body: "Invalid 0-based C-label should be ignored.",
    });

    const snap2 = store.getWorkspaceSnapshot(ws.id)!;
    const bundle2 = buildEigeniusPromotionBundle(snap2, {
      claimIds: [c4.claimId],
      ontologyMode: "prov",
    });

    const includedIds = new Set(
      bundle2.manifest
        .filter(m => m.targetType === "claim")
        .map(m => Number(m.targetId))
    );
    assert.equal(includedIds.has(c4.claimId), true);
    assert.equal(includedIds.has(c3.claimId), true);
    assert.equal(includedIds.has(c1.claimId), false);
    assert.ok(bundle2.excluded.some(e => e.label === "C1"));

    // C4's had_primary_source must reference included C3, never absent C1
    const c4Res = bundle2.eigonJson.find(
      r => r["urn:eigenius:core:short_name"] === "C4"
    );
    assert.ok(c4Res);
    const primarySource = String(c4Res["urn:eigenius:prov:had_primary_source"]);
    assert.match(primarySource, /:claim:c3$/);
    const emittedIris = new Set(bundle2.eigonJson.map(r => String(r["@id"])));
    assert.ok(emittedIris.has(primarySource));

    // Verify bogus "C0" annotation does not accidentally map to C1 (index 0)
    const wsC0 = store.createWorkspace("C0 Label Guard");
    const evC0 = store.recordEvidence(wsC0.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: "Fact 1.",
      runtime: "mcp",
    });
    store.assertClaim(wsC0.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: evC0.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Undisputed C1.",
    });
    store.addAnnotation({
      workspaceId: wsC0.id,
      targetType: "claim",
      targetId: "C0",
      stance: "disputed",
      body: "Invalid 0-based C-label should be ignored.",
    });
    const bundleC0 = buildEigeniusPromotionBundle(
      store.getWorkspaceSnapshot(wsC0.id)!
    );
    assert.equal(bundleC0.summary.includedClaims, 1);
    assert.equal(bundleC0.excluded.length, 0);

    const bundle3 = buildEigeniusPromotionBundle(snap2, {
      claimIds: [c5.claimId],
    });
    assert.equal(bundle3.summary.includedClaims, 1);

    // C4 = (C1 AND C2) OR C3 with C2 disputed and C1 independently included:
    // C4 must cite its eligible support C3, NOT C1 from the broken [C1, C2] group.
    const wsDnf = store.createWorkspace("DNF Eligible Primary Source");
    const evDnf = store.recordEvidence(wsDnf.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: "Evidence for DNF test.",
      runtime: "mcp",
    });
    const d1 = store.assertClaim(wsDnf.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: evDnf.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Undisputed C1.",
    });
    const d2 = store.assertClaim(wsDnf.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: evDnf.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Disputed C2.",
    });
    store.addAnnotation({
      workspaceId: wsDnf.id,
      targetType: "claim",
      targetId: "C2",
      stance: "disputed",
      body: "C2 is disputed.",
    });
    const d3 = store.assertClaim(wsDnf.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: evDnf.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Undisputed C3.",
    });
    const d4 = store.assertClaim(wsDnf.id, {
      claimedKind: "marked",
      evidenceId: { tag: "absent" },
      anchorVerified: false,
      hasLocator: false,
      premises: [],
      premiseGroups: [[d1.claimId, d2.claimId], [d3.claimId]],
      statement: "C4 = (C1 AND C2) OR C3.",
    });

    const bundleDnf = buildEigeniusPromotionBundle(
      store.getWorkspaceSnapshot(wsDnf.id)!,
      { includeInferred: true, ontologyMode: "prov" }
    );
    const dnfIncluded = new Set(
      bundleDnf.manifest
        .filter(m => m.targetType === "claim")
        .map(m => Number(m.targetId))
    );
    assert.equal(dnfIncluded.has(d1.claimId), true);
    assert.equal(dnfIncluded.has(d2.claimId), false);
    assert.equal(dnfIncluded.has(d3.claimId), true);
    assert.equal(dnfIncluded.has(d4.claimId), true);

    const d4Res = bundleDnf.eigonJson.find(
      r => r["urn:eigenius:core:short_name"] === "C4"
    );
    assert.ok(d4Res);
    assert.match(String(d4Res["urn:eigenius:prov:had_primary_source"]), /:claim:c3$/);
  } finally {
    store.close();
  }
});

test("buildEigeniusPromotionBundle excludes defeated claims always and contested claims unless includeDisputed is set", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Defeasible Promotion Guard");
    const ev = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "trial__lookup",
      args: {},
      contentText: '{"a":1,"b":2,"c":3}',
    });

    const c1 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "C1 standing fact",
    });
    const c2 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "C2 rebutted fact",
    });
    const c3 = store.assertClaim(ws.id, {
      claimedKind: "marked",
      evidenceId: { tag: "absent" },
      anchorVerified: false,
      hasLocator: false,
      premises: [c1.claimId],
      statement: "C3 defeated bridge",
    });

    // C1 rebuts C2 -> C2 contested; C1 undercuts C3 -> C3 defeated
    store.assertAttack(ws.id, {
      attackerId: c1.claimId,
      targetClaimId: c2.claimId,
      targetGroupIdx: null,
      kind: "rebuts",
    });
    store.assertAttack(ws.id, {
      attackerId: c1.claimId,
      targetClaimId: c3.claimId,
      targetGroupIdx: 0,
      kind: "undercuts",
    });

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap.claims[c2.claimId].status, "contested");
    assert.equal(snap.claims[c3.claimId].status, "defeated");

    // Default bundle excludes both contested C2 and defeated C3
    const defaultBundle = buildEigeniusPromotionBundle(snap, {
      includeInferred: true,
      ontologyMode: "prov",
    });
    const defaultIds = new Set(
      defaultBundle.manifest
        .filter(m => m.targetType === "claim")
        .map(m => Number(m.targetId))
    );
    assert.equal(defaultIds.has(c1.claimId), true);
    assert.equal(defaultIds.has(c2.claimId), false);
    assert.equal(defaultIds.has(c3.claimId), false);

    // Even with includeDisputed: true, defeated C3 stays excluded while contested C2 is allowed
    const withDisputed = buildEigeniusPromotionBundle(snap, {
      includeInferred: true,
      includeDisputed: true,
      ontologyMode: "prov",
    });
    const disputedIds = new Set(
      withDisputed.manifest
        .filter(m => m.targetType === "claim")
        .map(m => Number(m.targetId))
    );
    assert.equal(disputedIds.has(c1.claimId), true);
    assert.equal(disputedIds.has(c2.claimId), true);
    assert.equal(disputedIds.has(c3.claimId), false);
  } finally {
    store.close();
  }
});
